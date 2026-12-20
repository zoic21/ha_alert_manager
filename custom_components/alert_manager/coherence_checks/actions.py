"""Recognize HA action branches, their text fields and runtime scenes."""

from __future__ import annotations

import re

from yaml.nodes import MappingNode, Node, ScalarNode

ACTION_KEYS = ("perform_action", "service", "action", "service_template")
_TEXT_FIELDS = {
    "notify": {"title", "message", "tag"},
    "persistent_notification": {"title", "message"},
    "tts": {"message"},
    "assist_satellite": {"message"},
    "system_log": {"logger", "message"},
}


def child_scope(
    scope: str | None,
    key: str | None,
    source_kind: str,
    *,
    object_root: bool,
) -> str | None:
    """Follow executable branches only. Sequences inherit their parent's scope."""
    if source_kind == "dashboard":
        return (
            "dashboard"
            if key
            in {
                "tap_action",
                "hold_action",
                "double_tap_action",
                "icon_tap_action",
                "icon_hold_action",
                "icon_double_tap_action",
            }
            else None
        )
    if object_root and source_kind == "automation":
        if key in {"trigger", "triggers"}:
            return "triggers"
        if key in {"condition", "conditions"}:
            return "conditions"
        if key in {"action", "actions"}:
            return "actions"
    if object_root and source_kind == "script" and key == "sequence":
        return "actions"
    if scope == "triggers" and key == "triggers":
        return "triggers"
    if scope == "actions":
        if key == "wait_for_trigger":
            return "triggers"
        if key in {
            "sequence",
            "choose",
            "default",
            "repeat",
            "then",
            "else",
            "parallel",
        }:
            return "actions"
        if key in {"if", "while", "until"}:
            return "conditions"
    if scope in {"conditions", "actions"} and key in {
        "conditions",
        "and",
        "or",
        "not",
    }:
        return "conditions"
    return None


def action_node(values: dict[str, Node]) -> ScalarNode | None:
    """Find a literal action, including dashboard actions under perform_action."""
    for key in ACTION_KEYS:
        node = values.get(key)
        if (
            isinstance(node, ScalarNode)
            and node.tag == "tag:yaml.org,2002:str"
            and "." in node.value
            and "{{" not in node.value
            and "{%" not in node.value
        ):
            return node
    return None


def is_text_field(action: str | None, key: str | None) -> bool:
    """Only templates in these action fields can refer to an entity."""
    if not action:
        return False
    domain = action.partition(".")[0]
    # Script parameters are user-defined and may carry actual entity IDs.
    if key == "filename":
        return domain != "script"
    return key in _TEXT_FIELDS.get(domain, ())


def created_scene(values: dict[str, Node]) -> str | None:
    """Read a literal scene.create ID, respecting legacy data_template overrides."""
    scene_id = None
    for key in ("data", "data_template"):
        data = values.get(key)
        if isinstance(data, MappingNode):
            for name, value in data.value:
                if isinstance(name, ScalarNode) and name.value == "scene_id":
                    scene_id = value
    if (
        isinstance(scene_id, ScalarNode)
        and scene_id.tag == "tag:yaml.org,2002:str"
        and re.fullmatch(r"[a-z0-9_]+", scene_id.value)
    ):
        return f"scene.{scene_id.value}"
    return None
