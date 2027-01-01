"""On-demand Home Assistant configuration coherence scanner.

The scanner deliberately has no continuous listeners or polling. It reads the
configuration only on an explicit request or the configured low-frequency schedule,
runs filesystem work in Home Assistant's executor and persists only the latest report.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Final
from urllib.parse import quote

import yaml
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_time_change
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from yaml.nodes import MappingNode, Node, ScalarNode, SequenceNode

from . import reference_providers
from .coherence_alert import prepare_alert_report
from .coherence_checks import CHECKS, actions, native
from .coherence_rules import RuleSnapshot, reference_nodes, snapshot_rules
from .const import (
    COHERENCE_SCHEDULE_HOUR,
    COHERENCE_SCHEDULE_MINUTE,
    COHERENCE_SCHEDULES,
    COHERENCE_STORAGE_KEY,
    COHERENCE_STORAGE_VERSION,
    DATA_COHERENCE_RESULT,
    DATA_COHERENCE_SCAN_TASK,
    DATA_MANAGER,
    DEFAULT_COHERENCE_SCAN_ESPHOME,
    DOMAIN,
    JINJA_BLOCK_PATTERN,
    SIGNAL_COHERENCE_UPDATED,
)

_LOGGER = logging.getLogger(__name__)

_YAML_LOADER: Final = getattr(yaml, "CSafeLoader", yaml.SafeLoader)

_IGNORED_DIRECTORIES: Final = frozenset(
    {
        ".esphome",
        ".git",
        ".storage",
        ".venv",
        "__pycache__",
        "backups",
        "blueprints",
        "bubble_card",
        "custom_components",
        "deps",
        "media",
        "node_modules",
        "share",
        "tmp",
        "trash",
        "venv",
        "www",
        "archive",
    }
)
_IGNORED_BRANCH_KEYS: Final = frozenset(
    {"description", "documentation", "example", "event_type", "logger", "url"}
)
_INTENT_KEYS: Final = frozenset({"condition", "trigger"})
_IGNORED_ENTITY_REFERENCES: Final = frozenset(
    {
        "date.tm_hour",
        "date.tm_min",
        "date.tm_yday",
        "date.tm_year",
        "script.execute",
        "script.run",
        "script.start",
        "script.stop",
        "select.set",
        "script.is_running",
        "calendar.state",
        "event.description",
        "event.end",
        "event.start",
        "event.manual",
        "event.seconds",
        "event.station",
        "event.summary",
        "event.target",
    }
)
_ENTITY_DOMAINS: Final = frozenset(
    {
        "ai_task",
        "air_quality",
        "alarm_control_panel",
        "alert",
        "assist_satellite",
        "automation",
        "binary_sensor",
        "button",
        "calendar",
        "camera",
        "climate",
        "conversation",
        "counter",
        "cover",
        "date",
        "datetime",
        "device_tracker",
        "event",
        "fan",
        "geo_location",
        "group",
        "humidifier",
        "image",
        "image_processing",
        "input_boolean",
        "input_button",
        "input_datetime",
        "input_number",
        "input_select",
        "input_text",
        "lawn_mower",
        "light",
        "lock",
        "media_player",
        "notify",
        "number",
        "person",
        "plant",
        "proximity",
        "remote",
        "scene",
        "schedule",
        "select",
        "sensor",
        "siren",
        "script",
        "stt",
        "sun",
        "switch",
        "text",
        "time",
        "timer",
        "todo",
        "tts",
        "update",
        "vacuum",
        "valve",
        "wake_word",
        "water_heater",
        "weather",
        "zone",
    }
)


@dataclass(frozen=True, slots=True)
class _Context:
    """Configuration object containing an entity reference."""

    kind: str
    name: str
    link_type: str | None = None
    link_target: str | None = None
    trigger_ids: frozenset[str] | None = None


@dataclass(frozen=True, slots=True)
class _Source:
    """One file to scan and its optional dashboard metadata."""

    path: Path
    relative_path: str
    kind: str = "file"
    name: str = ""
    dashboard_path: str | None = None


@dataclass(slots=True)
class _ScanState:
    """Mutable state local to one executor scan."""

    pattern: re.Pattern[str]
    existing_entities: frozenset[str]
    service_ids: frozenset[str]
    ignored_entity_references: frozenset[str]
    template_by_unique_id: dict[str, str]
    template_by_name: dict[str, str]
    template_by_config_entry: dict[str, str]
    results: list[dict[str, Any]]
    seen: set[tuple[str, str, int]]
    check_snapshots: dict[str, native.Snapshot]
    unavailable_domains: frozenset[str] = frozenset()
    references_checked: int = 0
    created_scenes: set[str] = field(default_factory=set)
    scalar_visitor: Callable[[ScalarNode, _Context, bool], None] | None = None
    visited_nodes: set[int] | None = None
    live_options: dict[str, frozenset[str]] = field(default_factory=dict)


def _entity_pattern(existing_entities: frozenset[str]) -> re.Pattern[str]:
    """Build a strict entity pattern using known and standard HA domains."""
    domains = _ENTITY_DOMAINS | {
        entity_id.partition(".")[0]
        for entity_id in existing_entities
        if "." in entity_id
    }
    domain_pattern = "|".join(re.escape(domain) for domain in sorted(domains))
    return re.compile(
        rf"(?<![a-zA-Z0-9_./\\@$%&|-])(?:states\.)?"
        rf"((?:{domain_pattern})\.[a-z0-9_]+)"
        rf"(?!\()"
        rf"(?=(?:\.(?:state\b|attributes(?:\.|\[|\b)))|[^a-zA-Z0-9_.-]|$)",
        re.IGNORECASE,
    )


def _is_part_of_concatenation(value: str, match: re.Match[str]) -> bool:
    """Return whether a matched entity literal participates in string building."""
    start, end = match.span(1)
    before = value[:start].rstrip()
    after = value[end:].lstrip()

    if not before.endswith(("'", '"')):
        return False
    quote_char = before[-1]
    if not after.startswith(quote_char):
        return False

    left = before[:-1].rstrip()
    right = after[1:].lstrip()
    return left.endswith(("+", "~", "%")) or right.startswith(
        ("+", "~", "%", ".format")
    )


def _is_dynamic_reference(value: str, match: re.Match[str]) -> bool:
    """Return whether a candidate entity ID is dynamically constructed."""
    entity_id = match.group(1)
    if entity_id.endswith("_"):
        return True

    remaining = value[match.end(1) :].lstrip()
    if remaining.startswith(("(", "{", "[", "*")):
        return True

    return _is_part_of_concatenation(value, match)


def _entity_matches(
    pattern: re.Pattern[str], value: str, *, template_only: bool
) -> Iterator[re.Match[str]]:
    """Match in the original text so previews keep their physical offsets."""
    if "{{" not in value and "{%" not in value:
        if not template_only:
            yield from pattern.finditer(value)
        return

    blocks = JINJA_BLOCK_PATTERN.finditer(value)
    block = next(blocks, None)
    for match in pattern.finditer(value):
        start = match.start(1)
        while block is not None and block.end() <= start:
            block = next(blocks, None)
        if block is None or start < block.start():
            if not template_only:
                yield match
            continue
        # A bare event.address is a variable lookup. Quoted IDs and
        # states.event.address are references, even in the same expression.
        if match.start() < start or value[start - 1] in ("'", '"'):
            yield match


def _scalar(node: Node | None) -> str | None:
    """Return the textual value of a scalar YAML node."""
    return node.value if isinstance(node, ScalarNode) else None


def _template_entity(values: dict[str, Node], state: _ScanState) -> str | None:
    """Resolve a YAML template definition to its registered entity when possible."""
    unique_id = _scalar(values.get("unique_id"))
    if unique_id and unique_id in state.template_by_unique_id:
        return state.template_by_unique_id[unique_id]
    name = _scalar(values.get("name"))
    if name:
        return state.template_by_name.get(name.casefold())
    return None


def _derive_context(
    values: dict[str, Node],
    parent: _Context,
    source: _Source,
    state: _ScanState,
    *,
    parent_key: str | None,
    sequence_index: int | None,
    in_template: bool,
) -> tuple[_Context, bool]:
    """Identify the closest editable Home Assistant object."""
    platform = _scalar(values.get("platform"))
    template_scope = in_template or platform == "template"

    if source.kind == "dashboard" and parent_key == "views":
        view_name = _scalar(values.get("title")) or _scalar(values.get("path"))
        view_name = view_name or f"View {sequence_index or 0}"
        view_path = _scalar(values.get("path")) or str(sequence_index or 0)
        target = (
            f"{source.dashboard_path.rstrip('/')}/{quote(view_path, safe='/-_')}"
            if source.dashboard_path
            else None
        )
        dashboard_name = source.name or source.relative_path
        return (
            _Context(
                "dashboard",
                f"{dashboard_name} · {view_name}",
                "navigate" if target else None,
                target,
            ),
            template_scope,
        )

    if source.kind == "config_entries":
        entry_id = _scalar(values.get("entry_id"))
        domain = _scalar(values.get("domain"))
        if entry_id and domain:
            title = _scalar(values.get("title")) or domain
            template_entity = state.template_by_config_entry.get(entry_id)
            if template_entity:
                return (
                    _Context("template", title, "more_info", template_entity),
                    domain == "template",
                )
            return (
                _Context(
                    "integration",
                    title,
                    "navigate",
                    f"/config/integrations/integration/{quote(domain, safe='_-')}",
                ),
                domain == "template",
            )

    # Once an editable object is identified, nested choose/repeat/sequence blocks
    # belong to it and must not be mistaken for a new script or automation.
    if parent.kind != "file":
        return parent, template_scope

    if template_scope and ("state" in values or "availability" in values):
        entity_id = _template_entity(values, state)
        if entity_id is None and parent.kind == "template":
            return parent, True
        name = _scalar(values.get("name")) or entity_id or parent.name
        return (
            _Context(
                "template",
                name,
                "more_info" if entity_id else None,
                entity_id,
            ),
            True,
        )

    has_trigger = "trigger" in values or "triggers" in values
    has_action = "action" in values or "actions" in values
    automation_id = _scalar(values.get("id"))
    uses_blueprint = "use_blueprint" in values
    if (has_trigger and has_action) or (
        uses_blueprint and (automation_id or sequence_index is not None)
    ):
        name = _scalar(values.get("alias")) or automation_id or parent.name
        return (
            _Context(
                "automation",
                name,
                "navigate" if automation_id else None,
                (
                    f"/config/automation/edit/{quote(automation_id, safe='_-')}"
                    if automation_id
                    else None
                ),
                native.trigger_ids(values) if state.scalar_visitor is None else None,
            ),
            template_scope,
        )

    if "sequence" in values or (uses_blueprint and parent_key):
        script_id = _scalar(values.get("id")) or parent_key
        name = _scalar(values.get("alias")) or script_id or parent.name
        return (
            _Context(
                "script",
                name,
                "navigate" if script_id else None,
                (
                    f"/config/script/edit/{quote(script_id, safe='_-')}"
                    if script_id
                    else None
                ),
            ),
            template_scope,
        )

    if source.path.name.startswith("scene") and "entities" in values:
        scene_id = _scalar(values.get("id"))
        name = _scalar(values.get("name")) or scene_id or parent.name
        return (
            _Context(
                "scene",
                name,
                "navigate" if scene_id else None,
                (
                    f"/config/scene/edit/{quote(scene_id, safe='_-')}"
                    if scene_id
                    else None
                ),
            ),
            template_scope,
        )

    return parent, template_scope


def _record_scalar(
    node: ScalarNode,
    context: _Context,
    source: _Source,
    state: _ScanState,
    *,
    skip_plain_value: bool = False,
    template_only: bool = False,
) -> None:
    """Record missing entity IDs found in one scalar node."""
    value = node.value
    if node.tag.startswith("!") or "." not in value:
        return
    if state.scalar_visitor is not None:
        state.scalar_visitor(node, context, template_only)
        return
    if skip_plain_value and "{{" not in value and "{%" not in value:
        return
    for match in _entity_matches(state.pattern, value, template_only=template_only):
        if _is_dynamic_reference(value, match):
            continue
        entity_id = match.group(1).lower()
        _record_entity(
            entity_id,
            node.start_mark.line + 1,
            context,
            source,
            state,
            value,
            match.start(1),
        )


def _record_entity(
    entity_id: str,
    line: int,
    context: _Context,
    source: _Source,
    state: _ScanState,
    value: str = "",
    offset: int = 0,
) -> None:
    if entity_id in state.ignored_entity_references or entity_id in state.service_ids:
        return
    state.references_checked += 1
    if entity_id in state.existing_entities:
        return
    if offset:
        line += value.count("\n", 0, offset)
    signature = (entity_id, source.relative_path, line)
    if signature in state.seen:
        return
    state.seen.add(signature)
    result: dict[str, Any] = {
        "entity_id": entity_id,
        "file": source.relative_path,
        "line": line,
        "source_type": context.kind,
        "source_name": context.name,
    }
    if context.link_type and context.link_target:
        result["link"] = {
            "type": context.link_type,
            (
                "entity_id" if context.link_type == "more_info" else "path"
            ): context.link_target,
        }
    state.results.append(result)


def provider_matches(
    provider: reference_providers.ReferenceSource, pattern: re.Pattern[str]
) -> Iterator[tuple[int, str, re.Match[str]]]:
    """Use field numbers as virtual lines, even in multiline templates."""
    for line, (_, label, value) in enumerate(provider.fields, 1):
        template = "{{" in value or "{%" in value
        for match in _entity_matches(pattern, value, template_only=template):
            if match.group(1).lower() in provider.ignored or _is_dynamic_reference(
                value, match
            ):
                continue
            yield line, f"{provider.name} · {label}", match


def _reference_key(kind: str, value: str) -> str:
    """Keep local IDs and registry keys case sensitive."""
    return value.lower() if kind in {"zha_device_ieee", "service"} else value


def _record_reference(
    kind: str,
    node: ScalarNode,
    context: _Context,
    source: _Source,
    state: _ScanState,
) -> None:
    """Compare a typed reference with its own registry or automation."""
    existing = (
        context.trigger_ids
        if kind == "trigger_id"
        else state.check_snapshots.get(kind, (None, "not_applicable"))[0]
    )
    if existing is None:
        if kind == "trigger_id" and context.kind == "automation":
            state.check_snapshots[kind] = None, "partial"
        return
    value = _reference_key(kind, node.value)
    if kind == "zha_device_ieee" and value in state.ignored_entity_references:
        return
    if kind == "service" and value not in existing:
        domain = value.partition(".")[0]
        if domain in state.unavailable_domains or (
            value.startswith("notify.mobile_app_")
            and "mobile_app" in state.unavailable_domains
        ):
            state.check_snapshots["service"] = existing, "partial"
            return
    state.references_checked += 1
    if value in existing:
        return
    line = node.start_mark.line + 1
    column = node.start_mark.column + 1
    signature = (f"{kind}:{value}:{column}", source.relative_path, line)
    if signature in state.seen:
        return
    state.seen.add(signature)
    result = {
        "reference_type": kind,
        "reference": node.value,
        "file": source.relative_path,
        "line": line,
        "column": column,
        "source_type": context.kind,
        "source_name": context.name,
    }
    if context.link_type in {"navigate", "custom_rule"} and context.link_target:
        result["link"] = {"type": context.link_type, "path": context.link_target}
    state.results.append(result)


def _walk(
    node: Node,
    context: _Context,
    source: _Source,
    state: _ScanState,
    *,
    parent_key: str | None = None,
    sequence_index: int | None = None,
    in_template: bool = False,
    scope: str | None = None,
    data_action: str | None = None,
) -> None:
    """Walk YAML/JSON nodes while retaining source locations and object context."""
    if state.visited_nodes is not None:
        if id(node) in state.visited_nodes:
            return
        state.visited_nodes.add(id(node))
    if isinstance(node, MappingNode):
        values = native.mapping(node)
        current, template_scope = _derive_context(
            values,
            context,
            source,
            state,
            parent_key=parent_key,
            sequence_index=sequence_index,
            in_template=in_template,
        )
        object_root = (
            current is not context
            and source.kind != "config_entries"
            and not source.relative_path.casefold().startswith("esphome/")
        )
        enabled = _scalar(values.get("enabled"))
        if scope and enabled and enabled.lower() in {"false", "off", "no", "0"}:
            scope = None
        action_node = (
            actions.action_node(values)
            if scope in {"actions", "dashboard"}
            or "data" in values
            or "data_template" in values
            else None
        )
        action = action_node.value.lower() if action_node else None
        if (
            scope == "actions"
            and action == "scene.create"
            and (scene := actions.created_scene(values))
        ):
            state.created_scenes.add(scene)
        if (
            scope
            and state.scalar_visitor is None
            and node.tag == "tag:yaml.org,2002:map"
        ):
            for check in CHECKS:
                if (
                    state.check_snapshots.get(check.REFERENCE_TYPE, (None, ""))[0]
                    is not None
                ):
                    for ref in check.references(node, scope):
                        _record_reference(
                            check.REFERENCE_TYPE, ref, current, source, state
                        )
            for kind, ref in native.references(values, scope, action_node):
                _record_reference(kind, ref, current, source, state)
        live_options = (
            state.live_options.get(_scalar(values.get("domain")) or "")
            if source.kind == "config_entries" and "entry_id" in values
            else None
        )
        for key_node, value_node in node.value:
            key = _scalar(key_node)
            # A live provider owns only declared options. Keep the fallback scan
            # for unloaded integrations and all unrelated config entry fields.
            if (
                live_options
                and key == "options"
                and isinstance(value_node, MappingNode)
            ):
                value_node = MappingNode(
                    value_node.tag,
                    [
                        (k, v)
                        for k, v in value_node.value
                        if _scalar(k) not in live_options
                    ],
                )
            if isinstance(key_node, ScalarNode):
                _record_scalar(key_node, current, source, state)
            normalized_key = key.casefold() if key else None
            if normalized_key in _IGNORED_BRANCH_KEYS:
                continue
            if normalized_key == "id" and (
                scope == "triggers"
                or (
                    scope in {"actions", "conditions"}
                    and _scalar(values.get("condition")) == "trigger"
                )
            ):
                # A trigger named like an entity is still a local automation ID.
                continue
            if (
                state.scalar_visitor is not None
                and normalized_key in {"id", "unique_id", "alias", "name"}
                and isinstance(value_node, ScalarNode)
                and "{{" not in value_node.value
                and "{%" not in value_node.value
            ):
                continue
            child_template_scope = template_scope or normalized_key == "template"
            if isinstance(value_node, ScalarNode):
                _record_scalar(
                    value_node,
                    current,
                    source,
                    state,
                    template_only=actions.is_text_field(data_action, normalized_key),
                    skip_plain_value=(
                        normalized_key in actions.ACTION_KEYS
                        or normalized_key in _INTENT_KEYS
                    ),
                )
            else:
                _walk(
                    value_node,
                    current,
                    source,
                    state,
                    parent_key=key,
                    in_template=child_template_scope,
                    scope=actions.child_scope(
                        scope,
                        key,
                        current.kind,
                        object_root=object_root,
                    ),
                    data_action=(
                        action or data_action
                        if key in {"data", "data_template"}
                        else None
                    ),
                )
        return

    if isinstance(node, SequenceNode):
        for index, child in enumerate(node.value):
            _walk(
                child,
                context,
                source,
                state,
                parent_key=parent_key,
                sequence_index=index,
                in_template=in_template,
                scope=scope,
                data_action=data_action,
            )
        return

    if isinstance(node, ScalarNode):
        _record_scalar(node, context, source, state)


def _dashboard_sources(config_dir: Path) -> dict[str, tuple[str, str]]:
    """Map Lovelace storage filenames to their title and frontend path."""
    dashboards: dict[str, tuple[str, str]] = {"lovelace": ("Lovelace", "/lovelace")}
    metadata_path = config_dir / ".storage" / "lovelace_dashboards"
    try:
        payload = json.loads(metadata_path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return dashboards
    data = payload.get("data", {})
    items = data if isinstance(data, list) else data.get("items", [])
    if not isinstance(items, list):
        raise ValueError("Invalid Lovelace dashboard index")
    for item in items:
        if not isinstance(item, dict):
            continue
        dashboard_id = item.get("id")
        url_path = item.get("url_path")
        if not isinstance(dashboard_id, str) or not isinstance(url_path, str):
            continue
        dashboards[f"lovelace.{dashboard_id}"] = (
            str(item.get("title") or url_path),
            f"/{url_path.strip('/')}",
        )
    return dashboards


def _compose_yaml_documents(content: str) -> tuple[list[Node | None], int]:
    """Compose without resolving HA tags; return the original-text BOM offset."""
    # LibYAML omits a leading BOM from mark indexes, unlike the Python parser.
    # Strip it for both loaders so physical replacements use one offset rule.
    offset = int(content.startswith("\ufeff"))
    return list(yaml.compose_all(content[offset:], Loader=_YAML_LOADER)), offset


def _discover_sources(
    config_dir: Path,
    yaml_dashboards: dict[str, tuple[str, str]] | None = None,
    *,
    scan_esphome: bool = DEFAULT_COHERENCE_SCAN_ESPHOME,
) -> list[_Source]:
    """Discover supported configuration files without entering unrelated trees."""
    sources: list[_Source] = []
    dashboard_files = yaml_dashboards or {}

    def discovery_failed(error: OSError) -> None:
        raise error

    for directory, child_directories, filenames in os.walk(
        config_dir, onerror=discovery_failed
    ):
        child_directories[:] = [
            child
            for child in child_directories
            if child not in _IGNORED_DIRECTORIES
            and not (
                not scan_esphome
                and Path(directory) == config_dir
                and child.casefold() == "esphome"
            )
        ]
        directory_path = Path(directory)
        for filename in filenames:
            path = directory_path / filename
            if path.suffix.casefold() not in {".yaml", ".yml"}:
                continue
            relative_path = path.relative_to(config_dir).as_posix()
            dashboard = dashboard_files.get(relative_path)
            sources.append(
                _Source(
                    path,
                    relative_path,
                    "dashboard" if dashboard else "file",
                    dashboard[0] if dashboard else "",
                    dashboard[1] if dashboard else None,
                )
            )

    storage_dir = config_dir / ".storage"
    for filename, (name, dashboard_path) in _dashboard_sources(config_dir).items():
        path = storage_dir / filename
        if path.is_file():
            sources.append(
                _Source(
                    path,
                    f".storage/{filename}",
                    "dashboard",
                    name,
                    dashboard_path,
                )
            )
    config_entries = storage_dir / "core.config_entries"
    if config_entries.is_file():
        sources.append(
            _Source(
                config_entries,
                ".storage/core.config_entries",
                "config_entries",
                "Home Assistant",
            )
        )
    return sorted(sources, key=lambda source: source.relative_path)


def scan_configuration(
    config_dir: Path,
    existing_entities: frozenset[str],
    service_ids: frozenset[str] = frozenset(),
    template_by_unique_id: dict[str, str] | None = None,
    template_by_name: dict[str, str] | None = None,
    template_by_config_entry: dict[str, str] | None = None,
    yaml_dashboards: dict[str, tuple[str, str]] | None = None,
    scan_esphome: bool = DEFAULT_COHERENCE_SCAN_ESPHOME,
    ignored_entity_references: frozenset[str] = frozenset(),
    check_snapshots: dict[str, native.Snapshot] | None = None,
    custom_rules: tuple[RuleSnapshot, ...] = (),
    unavailable_domains: frozenset[str] = frozenset(),
    providers: tuple[reference_providers.ReferenceSource, ...] = (),
    skipped_providers: int = 0,
) -> dict[str, Any]:
    """Synchronously scan configuration files; intended for an executor thread."""
    started = time.monotonic()
    state = _ScanState(
        _entity_pattern(existing_entities),
        existing_entities,
        service_ids,
        _IGNORED_ENTITY_REFERENCES | ignored_entity_references,
        template_by_unique_id or {},
        template_by_name or {},
        template_by_config_entry or {},
        [],
        set(),
        dict(check_snapshots or {}),
        unavailable_domains,
        live_options={p.domain: p.option_keys for p in providers if p.option_keys},
    )
    if service_ids:
        state.check_snapshots.setdefault("service", (service_ids, "executed"))
    sources = _discover_sources(config_dir, yaml_dashboards, scan_esphome=scan_esphome)
    skipped_files = 0
    for source in sources:
        try:
            content = source.path.read_text(encoding="utf-8")
            documents, _ = _compose_yaml_documents(content)
            root_context = _Context(
                source.kind if source.kind != "config_entries" else "file",
                source.name or source.relative_path,
            )
            for document in documents:
                if document is not None:
                    _walk(document, root_context, source, state)
        except OSError, UnicodeError, yaml.YAMLError:
            skipped_files += 1

    for provider in providers:
        source = _Source(config_dir, provider.filename)
        for line, name, match in provider_matches(provider, state.pattern):
            context = _Context("integration", name, "navigate", f"/{provider.panel}")
            _record_entity(match.group(1).lower(), line, context, source, state)

    for rule in custom_rules:
        context = _Context("custom_rule", rule.name, "custom_rule", rule.id)
        for field_name, node in reference_nodes(rule):
            source = _Source(config_dir, f"alert_manager/rules/{rule.id}/{field_name}")
            if field_name == "label_ids":
                for kind, ref in native.field_references("label_id", node):
                    _record_reference(kind, ref, context, source, state)
            elif field_name == "message" and isinstance(node, ScalarNode):
                _record_scalar(node, context, source, state, template_only=True)
            else:
                _walk(node, context, source, state)

    # A scene may be created by an action in a later file.
    if state.created_scenes:
        state.results = [
            row
            for row in state.results
            if row.get("entity_id") not in state.created_scenes
        ]
    state.results.sort(
        key=lambda result: (
            result.get("entity_id", result.get("reference", "")).lower(),
            result["file"],
            result["line"],
        )
    )
    return {
        "results": state.results,
        "missing_count": len(state.results),
        "missing_reference_count": len(
            {
                (
                    result.get("reference_type", "entity_id"),
                    _reference_key(
                        result.get("reference_type", "entity_id"),
                        result.get("entity_id", result.get("reference", "")),
                    ),
                )
                for result in state.results
            }
        ),
        "missing_entity_count": len(
            {result["entity_id"] for result in state.results if "entity_id" in result}
        ),
        "checks": {
            **{check.REFERENCE_TYPE: "not_applicable" for check in CHECKS},
            "trigger_id": "executed",
            **{kind: status for kind, (_, status) in state.check_snapshots.items()},
        },
        "files_scanned": len(sources) - skipped_files,
        "files_skipped": skipped_files + skipped_providers,
        "references_checked": state.references_checked,
        "duration_ms": round((time.monotonic() - started) * 1000),
    }


def _registry_entries(registry: Any) -> Iterable[Any]:
    """Return entity registry entries across supported HA registry containers."""
    entries = getattr(registry, "entities", None)
    if entries is None:
        entries = getattr(registry, "entries", {})
    return entries.values()


def configuration_scan_metadata(
    hass: HomeAssistant, *, report_disabled_entities: bool = False
) -> dict[str, Any]:
    """Snapshot native metadata shared by coherence and entity replacement."""
    registry_entries = _registry_entries(er.async_get(hass))
    existing_entities = set(hass.states.async_entity_ids())
    template_by_unique_id: dict[str, str] = {}
    template_by_name: dict[str, str] = {}
    template_by_config_entry: dict[str, str] = {}
    for entry in registry_entries:
        # A registered entity may have no state while its integration reloads.
        if report_disabled_entities and getattr(entry, "disabled_by", None) is not None:
            existing_entities.discard(entry.entity_id.lower())
        else:
            existing_entities.add(entry.entity_id.lower())
        if getattr(entry, "platform", None) != "template":
            continue
        entity_id = entry.entity_id
        if unique_id := getattr(entry, "unique_id", None):
            template_by_unique_id[str(unique_id)] = entity_id
        name = getattr(entry, "original_name", None) or getattr(entry, "name", None)
        if name:
            template_by_name[str(name).casefold()] = entity_id
        if config_entry_id := getattr(entry, "config_entry_id", None):
            template_by_config_entry.setdefault(str(config_entry_id), entity_id)

    service_ids: set[str] = set()
    try:
        services = hass.services.async_services()
    except Exception:
        _LOGGER.exception("Unable to read actions for coherence")
        services = {}
    for domain, domain_services in services.items():
        service_ids.update(f"{domain}.{service}".lower() for service in domain_services)

    yaml_dashboards: dict[str, tuple[str, str]] = {}
    lovelace_data = hass.data.get("lovelace")
    for url_path, dashboard in getattr(lovelace_data, "dashboards", {}).items():
        dashboard_path = getattr(dashboard, "path", None)
        if not dashboard_path:
            continue
        try:
            relative_path = (
                Path(dashboard_path).relative_to(Path(hass.config.path())).as_posix()
            )
        except ValueError:
            continue
        config = getattr(dashboard, "config", None) or {}
        title = str(config.get("title") or relative_path)
        yaml_dashboards[relative_path] = (
            title,
            f"/{str(url_path or 'lovelace').strip('/')}",
        )

    return {
        "existing_entities": frozenset(existing_entities),
        "service_ids": frozenset(service_ids),
        "template_by_unique_id": template_by_unique_id,
        "template_by_name": template_by_name,
        "template_by_config_entry": template_by_config_entry,
        "yaml_dashboards": yaml_dashboards,
    }


async def async_scan_configuration(
    hass: HomeAssistant,
    *,
    scan_esphome: bool = DEFAULT_COHERENCE_SCAN_ESPHOME,
    report_disabled_entities: bool = False,
    ignored_entity_references: frozenset[str] = frozenset(),
) -> dict[str, Any]:
    """Collect live HA metadata and run one configuration scan in the executor."""
    metadata = configuration_scan_metadata(
        hass, report_disabled_entities=report_disabled_entities
    )
    check_snapshots, unavailable = native.snapshots(hass)
    if not metadata["service_ids"]:
        check_snapshots["service"] = None, "metadata_error"
    for check in CHECKS:
        check_snapshots[check.REFERENCE_TYPE] = check.snapshot(hass)
    manager = hass.data.get(DATA_MANAGER)
    custom_rules = snapshot_rules(manager.rules if manager is not None else ())
    return await hass.async_add_executor_job(
        scan_configuration,
        Path(hass.config.path()),
        metadata["existing_entities"],
        metadata["service_ids"],
        metadata["template_by_unique_id"],
        metadata["template_by_name"],
        metadata["template_by_config_entry"],
        metadata["yaml_dashboards"],
        scan_esphome,
        ignored_entity_references,
        check_snapshots,
        custom_rules,
        unavailable,
        *reference_providers.snapshots(hass),
    )


def recent_corrections(hass: HomeAssistant) -> list[dict[str, Any]]:
    """Carry the four most recent corrections across scans and reloads."""
    replacement = getattr(hass.data.get(DATA_MANAGER), "entity_replacement", None)
    recent = getattr(replacement, "recent_corrections", None)
    if not recent:
        report = hass.data.get(DATA_COHERENCE_RESULT) or {}
        recent = report.get("recent_corrections")
    return recent[:4] if isinstance(recent, list) else []


async def _async_run_coherence_scan(hass: HomeAssistant) -> dict[str, Any]:
    """Run and persist one coherence scan."""
    manager = hass.data.get(DATA_MANAGER)
    config = getattr(manager, "config", {})
    result = await async_scan_configuration(
        hass,
        scan_esphome=config.get(
            "coherence_scan_esphome", DEFAULT_COHERENCE_SCAN_ESPHOME
        ),
        report_disabled_entities=config.get(
            "coherence_report_disabled_entities", False
        ),
        ignored_entity_references=frozenset(
            config.get("coherence_ignored_entity_references", [])
        ),
    )
    await hass.async_add_executor_job(
        prepare_alert_report,
        result,
        hass.data.get(DATA_COHERENCE_RESULT),
        config.get("coherence_scan_esphome", DEFAULT_COHERENCE_SCAN_ESPHOME),
    )
    if recent := recent_corrections(hass):
        result["recent_corrections"] = recent
    result["scanned_at"] = dt_util.now().isoformat()
    # Each scan owns its report; consumers must treat it as read-only once published.
    await Store[dict[str, Any]](
        hass,
        COHERENCE_STORAGE_VERSION,
        COHERENCE_STORAGE_KEY,
        serialize_in_event_loop=False,
    ).async_save(result)
    hass.data[DATA_COHERENCE_RESULT] = result
    async_dispatcher_send(hass, SIGNAL_COHERENCE_UPDATED, result)
    # A scan outlives callers and can finish after the integration was reloaded.
    while (manager := hass.data.get(DATA_MANAGER)) is not None:
        try:
            await manager.async_reconcile_coherence_alert()
        except RuntimeError:
            # The old manager may also stop while reconciliation waits for its lock.
            if hass.data.get(DATA_MANAGER) is manager:
                raise
        else:
            break
    return result


async def async_run_coherence_scan(
    hass: HomeAssistant, *, after_current: bool = False
) -> dict[str, Any]:
    """Share one in-flight scan across every manual and scheduled caller."""
    task: asyncio.Task[dict[str, Any]] | None = hass.data.get(DATA_COHERENCE_SCAN_TASK)
    if after_current and task is not None and not task.done():
        # A scan already running may have captured the previous configuration.
        await asyncio.wait((task,))
        task = hass.data.get(DATA_COHERENCE_SCAN_TASK)
    if task is None or task.done():
        task = hass.async_create_task(
            _async_run_coherence_scan(hass),
            f"{DOMAIN} coherence scan",
        )
        hass.data[DATA_COHERENCE_SCAN_TASK] = task
    try:
        return await asyncio.shield(task)
    finally:
        if task.done() and hass.data.get(DATA_COHERENCE_SCAN_TASK) is task:
            hass.data.pop(DATA_COHERENCE_SCAN_TASK, None)


async def async_load_coherence_result(
    hass: HomeAssistant,
) -> dict[str, Any] | None:
    """Restore the latest valid coherence report from Home Assistant storage."""
    result = await Store[dict[str, Any]](
        hass,
        COHERENCE_STORAGE_VERSION,
        COHERENCE_STORAGE_KEY,
        serialize_in_event_loop=False,
    ).async_load()
    if (
        not isinstance(result, dict)
        or not isinstance(result.get("results"), list)
        or not isinstance(result.get("scanned_at"), str)
        or not isinstance(result.get("missing_entity_count"), int)
    ):
        return None
    hass.data[DATA_COHERENCE_RESULT] = result
    return result


def schedule_coherence_scans(
    hass: HomeAssistant, frequency: str
) -> Callable[[], None] | None:
    """Schedule scans at 03:05 local time and return the cancellation callback."""
    if frequency == "none":
        return None
    if frequency not in COHERENCE_SCHEDULES:
        raise ValueError(f"Unsupported coherence schedule: {frequency}")

    async def run_scheduled_scan(now: datetime) -> None:
        if frequency == "weekly" and now.weekday() != 0:
            return
        if frequency == "monthly" and now.day != 1:
            return
        try:
            await async_run_coherence_scan(hass)
        except Exception:  # pragma: no cover - Home Assistant reports runtime failures
            _LOGGER.exception("Scheduled coherence scan failed")

    return async_track_time_change(
        hass,
        run_scheduled_scan,
        hour=COHERENCE_SCHEDULE_HOUR,
        minute=COHERENCE_SCHEDULE_MINUTE,
        second=0,
    )
