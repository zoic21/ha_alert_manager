"""Static Home Assistant references in executable YAML and dashboard actions."""

from __future__ import annotations

import logging
import re
from collections.abc import Callable, Iterable, Iterator

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import label_registry as lr
from yaml.nodes import MappingNode, Node, ScalarNode, SequenceNode

from ..registry_metadata import device_entries

_LOGGER = logging.getLogger(__name__)
_TARGETS = ("area_id", "device_id", "floor_id", "label_id")
Snapshot = tuple[frozenset[str] | None, str]


def _device_ids(hass: HomeAssistant) -> Iterator[str]:
    """Include child devices and old IDs that still resolve after a split."""
    registry = dr.async_get(hass)
    for device in device_entries(registry):
        yield device.id
        if original := getattr(device, "composite_device_id", None):
            yield original
    for child in getattr(registry, "child_devices", ()):
        yield child.id


def snapshots(hass: HomeAssistant) -> tuple[dict[str, Snapshot], frozenset[str]]:
    """Copy identifiers on the event loop, isolating each registry failure."""
    readers: dict[str, Callable[[], Iterable[str]]] = {
        "device_id": lambda: _device_ids(hass),
        "area_id": lambda: (area.id for area in ar.async_get(hass).async_list_areas()),
        "label_id": lambda: (
            label.label_id for label in lr.async_get(hass).async_list_labels()
        ),
        "floor_id": lambda: (
            floor.floor_id for floor in fr.async_get(hass).async_list_floors()
        ),
    }
    checks: dict[str, Snapshot] = {}
    for kind, read in readers.items():
        try:
            checks[kind] = frozenset(read()), "executed"
        except Exception:
            _LOGGER.exception("Unable to read %s registry for coherence", kind)
            checks[kind] = None, "metadata_error"

    try:
        entries = hass.config_entries.async_entries()
        checks["config_entry_id"] = frozenset(e.entry_id for e in entries), "executed"
        # An action may be absent temporarily while its integration is reloading.
        domains = {e.domain for e in entries}
        loaded = {e.domain for e in entries if e.state is ConfigEntryState.LOADED}
        unavailable = frozenset(domains - loaded)
    except Exception:
        _LOGGER.exception("Unable to read configuration entries for coherence")
        checks["config_entry_id"] = checks["service"] = None, "metadata_error"
        unavailable = frozenset()
    return checks, unavailable


def _items(node: Node | None) -> Iterable[Node]:
    if isinstance(node, SequenceNode) and node.tag == "tag:yaml.org,2002:seq":
        return node.value
    return (node,) if node is not None else ()


def literal(node: Node | None) -> str | None:
    """Only plain YAML strings with no unresolved templates or custom tags."""
    if (
        isinstance(node, ScalarNode)
        and node.tag == "tag:yaml.org,2002:str"
        and not any(marker in node.value for marker in ("{{", "{%", "{#", "[[["))
    ):
        return node.value
    return None


def mapping(node: MappingNode) -> dict[str, Node]:
    """Return string-keyed children without resolving tags or expressions."""
    return {k.value: v for k, v in node.value if isinstance(k, ScalarNode)}


def _fields(node: Node | None) -> dict[str, Node]:
    if not isinstance(node, MappingNode) or node.tag != "tag:yaml.org,2002:map":
        return {}
    return mapping(node)


def trigger_ids(values: dict[str, Node]) -> frozenset[str] | None:
    """Resolve IDs within one automation, including implicit zero-based positions."""
    if "use_blueprint" in values or "trigger" in _fields(values.get("variables")):
        return None
    ids: set[str] = set()
    position = 0
    for item in _items(values.get("triggers", values.get("trigger"))):
        fields = _fields(item)
        # HA flattens one group level before numbering, including disabled steps.
        group = _items(fields["triggers"]) if fields.keys() == {"triggers"} else (item,)
        for trigger in group:
            data = _fields(trigger) if trigger is not item else fields
            if not ("platform" in data or "trigger" in data) or (
                "id" in _fields(data.get("options")) or "<<" in data
            ):
                return None
            name = literal(data["id"]) if "id" in data else str(position)
            if name is None:
                return None
            ids.add(name)
            position += 1
    return frozenset(ids) if ids else None


def field_references(kind: str, node: Node | None) -> Iterator[tuple[str, ScalarNode]]:
    """Preserve the exact source position of each static identifier in a field."""
    for item in _items(node):
        if not isinstance(item, ScalarNode):
            continue
        if kind == "trigger_id":
            if literal(item) or (
                item.tag == "tag:yaml.org,2002:int" and item.value.isdecimal()
            ):
                yield kind, item
        elif (
            (value := literal(item))
            and value not in {"all", "none"}
            and re.fullmatch(r"[a-zA-Z0-9_-]+", value)
        ):
            yield kind, item


def references(
    values: dict[str, Node], scope: str, action: ScalarNode | None
) -> Iterator[tuple[str, ScalarNode]]:
    """Inspect explicit HA fields, never arbitrary event payloads or variables."""
    if scope == "dashboard" and literal(values.get("action")) not in {
        "call-service",
        "perform-action",
    }:
        return
    if (
        scope in {"conditions", "actions"}
        and literal(values.get("condition")) == "trigger"
    ):
        yield from field_references("trigger_id", values.get("id"))
        return
    if (
        scope == "triggers"
        or "domain" in values
        or literal(values.get("condition")) == "device"
    ):
        yield from field_references("device_id", values.get("device_id"))
        yield from field_references("config_entry_id", values.get("config_entry_id"))
    if scope in {"actions", "dashboard"}:
        if action is None or not re.fullmatch(
            r"[a-zA-Z0-9_]+\.[a-zA-Z0-9_]+", action.value
        ):
            return
        yield "service", action
        name = action.value.lower()
        if not name.startswith("script."):
            # Only inspect immediate action arguments. A legacy data_template wins.
            data = _fields(values.get("data", values.get("service_data")))
            if "data_template" in values:
                if not isinstance(values["data_template"], MappingNode):
                    data = {}
                data.update(_fields(values["data_template"]))
            yield from field_references("config_entry_id", data.get("config_entry_id"))
            if name == "homeassistant.reload_config_entry":
                yield from field_references("config_entry_id", data.get("entry_id"))
            # Some integrations also use device_id for their own protocol addresses.
            for kind, item in field_references("device_id", data.get("device_id")):
                if re.fullmatch(r"[0-9a-f]{32}", item.value):
                    yield kind, item
    if target := _fields(values.get("target")):
        for kind in _TARGETS:
            if kind in target:
                yield from field_references(kind, target[kind])
