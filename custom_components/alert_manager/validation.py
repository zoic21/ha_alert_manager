"""Strict backend validation for Alert Manager configuration."""

from __future__ import annotations

import re
from copy import deepcopy
from typing import Any

from homeassistant.core import valid_entity_id

from .config_defaults import CATEGORIES, DEFAULT_CONFIG
from .const import (
    ALERT_MANAGER_ENTITY_IDS,
    COHERENCE_SCHEDULES,
    CUSTOM_RULE_ALLOWED_ENTITY_IDS,
    HISTORY_SOURCES,
    MAX_DELAY,
    MAX_HISTORY_LIMIT,
    MAX_RULE_ENTITY_IDS,
    MAX_RULES,
    MIN_DELAY,
    MIN_HISTORY_LIMIT,
    TRANSITION_SOURCES,
)
from .models import Rule, normalize_rule_source, safe_float, validate_label_list
from .notifications import (
    _EXCEPTION_KEYS,
    _POLICY_KEYS,
    _PROFILE_KEYS,
    validate_notification_profiles,
)
from .packs import PACKS, PACKS_BY_ID, PackConfigField

_DEVICE_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_CONFIG_UPDATE_KEYS = {
    "pending_display_delay",
    "coherence_schedule",
    "coherence_scan_esphome",
    "coherence_report_disabled_entities",
    "coherence_alert_enabled",
    "coherence_ignored_entity_references",
    "excluded_labels",
    "automatic",
    "rules",
    "notification_profiles",
    "notification_batch_delay",
}
_AUTOMATIC_KEYS = {
    pack.id: {
        "enabled",
        "label_ids",
        *(("delay",) if pack.uses_delay else ()),
        *(field.id for field in pack.config_fields),
    }
    for pack in PACKS
}
_RULE_CLIENT_KEYS = {
    "steps",
    "sequence_timeout",
    "from_value",
    "to_value",
    "auto_resolve",
    "resolve_mode",
    "resolve_condition",
    "name",
    "family",
    "entity_ids",
    "label_ids",
    "enabled",
    "source",
    "attribute",
    "operator",
    "value",
    "analysis",
    "evaluation_interval",
    "duration",
    "message",
    "update_message_when_active",
    "condition_template",
    "flapping_enabled",
    "flapping_occurrences",
    "flapping_window",
    "flapping_recovery",
}
_REQUIRED_RULE_KEYS = {"name", "entity_ids", "duration"}


def remove_unknown_stored_config_fields(config: dict[str, Any]) -> list[str]:
    """Prune obsolete stored fields after migrations, leaving values for validation.

    Only storage calls this: new API/YAML input must still reject unknown fields.
    Dynamic identifiers and opaque values are never interpreted as schema fields.
    """
    removed: list[str] = []

    def prune(value: Any, allowed: set[str], path: str) -> None:
        if not isinstance(value, dict):
            return
        for key in _unknown_keys(value, allowed):
            removed.append(f"{path}.{key}")
            del value[key]

    def pack_fields(value: Any, fields: tuple[PackConfigField, ...], path: str) -> None:
        if not isinstance(value, dict):
            return
        for field in fields:
            settings = value.get(field.id)
            if not field.fields or not isinstance(settings, dict):
                continue
            for target_id, target in settings.items():
                target_path = f"{path}.{field.id}.{target_id}"
                prune(target, {item.id for item in field.fields}, target_path)
                pack_fields(target, field.fields, target_path)

    # Exclusions still need their dedicated migration, including type validation.
    prune(
        config,
        set(DEFAULT_CONFIG) | {"excluded_entities", "excluded_devices"},
        "config",
    )
    automatic = config.get("automatic")
    prune(automatic, set(_AUTOMATIC_KEYS), "automatic")
    if isinstance(automatic, dict):
        for pack_id, settings in automatic.items():
            prune(settings, _AUTOMATIC_KEYS[pack_id], f"automatic.{pack_id}")
            pack_fields(
                settings, PACKS_BY_ID[pack_id].config_fields, f"automatic.{pack_id}"
            )
    rules = config.get("rules")
    if isinstance(rules, list):
        for index, rule in enumerate(rules):
            prune(rule, _RULE_CLIENT_KEYS | {"id", "version"}, f"rules[{index}]")
    profiles = config.get("notification_profiles")
    if isinstance(profiles, list):
        for profile_index, profile in enumerate(profiles):
            path = f"notification_profiles[{profile_index}]"
            prune(profile, _PROFILE_KEYS, path)
            if not isinstance(profile, dict):
                continue
            prune(profile.get("default_policy"), _POLICY_KEYS, f"{path}.default_policy")
            exceptions = profile.get("exceptions")
            if isinstance(exceptions, list):
                for exception_index, exception in enumerate(exceptions):
                    prune(
                        exception,
                        _EXCEPTION_KEYS,
                        f"{path}.exceptions[{exception_index}]",
                    )
    return sorted(removed)


def validate_config_update(changes: Any) -> None:
    """Reject unknown fields in a partial WebSocket configuration update."""
    if not isinstance(changes, dict):
        raise ValueError("config must be an object")
    unknown = _unknown_keys(changes, _CONFIG_UPDATE_KEYS)
    if unknown:
        raise ValueError(f"Unknown configuration field: {sorted(unknown)[0]}")
    if "automatic" not in changes:
        return
    automatic = changes["automatic"]
    if not isinstance(automatic, dict):
        raise ValueError("automatic must be an object")
    unknown_categories = _unknown_keys(automatic, set(_AUTOMATIC_KEYS))
    if unknown_categories:
        raise ValueError(f"Unknown automatic category: {sorted(unknown_categories)[0]}")
    for category, category_changes in automatic.items():
        if not isinstance(category_changes, dict):
            raise ValueError(f"automatic.{category} must be an object")
        unknown_fields = _unknown_keys(category_changes, _AUTOMATIC_KEYS[category])
        if unknown_fields:
            field = sorted(unknown_fields)[0]
            raise ValueError(f"Unknown automatic.{category} field: {field}")


def validate_history_limit(history_limit: Any) -> int:
    """Validate local retention independently of importable configuration."""
    if isinstance(history_limit, bool) or not isinstance(history_limit, int):
        raise ValueError("history_limit must be an integer")
    if not MIN_HISTORY_LIMIT <= history_limit <= MAX_HISTORY_LIMIT:
        raise ValueError(
            f"history_limit must be between {MIN_HISTORY_LIMIT} and {MAX_HISTORY_LIMIT}"
        )
    return history_limit


def validate_config(config: Any) -> dict[str, Any]:
    """Validate and normalize a complete configuration snapshot."""
    if not isinstance(config, dict):
        raise ValueError("Configuration must be an object")

    if config.get("excluded_entities") or config.get("excluded_devices"):
        raise ValueError(
            "Legacy exclusions require registry migration before validation"
        )
    unknown = _unknown_keys(config, set(DEFAULT_CONFIG))
    if unknown:
        raise ValueError(f"Unknown configuration field: {sorted(unknown)[0]}")
    if config.get("pack_config_version", 2) != 2:
        raise ValueError("Unsupported pack configuration version")
    validate_config_update(
        {key: value for key, value in config.items() if key in _CONFIG_UPDATE_KEYS}
    )
    result = deepcopy(DEFAULT_CONFIG)
    monitoring_enabled = config.get("monitoring_enabled", result["monitoring_enabled"])
    if not isinstance(monitoring_enabled, bool):
        raise ValueError("monitoring_enabled must be a boolean")
    result["monitoring_enabled"] = monitoring_enabled
    history_limit = config.get("history_limit", result["history_limit"])
    result["history_limit"] = validate_history_limit(history_limit)
    coherence_schedule = config.get("coherence_schedule", result["coherence_schedule"])
    if coherence_schedule not in COHERENCE_SCHEDULES:
        raise ValueError(
            "coherence_schedule must be one of: " + ", ".join(COHERENCE_SCHEDULES)
        )
    result["coherence_schedule"] = coherence_schedule
    coherence_scan_esphome = config.get(
        "coherence_scan_esphome",
        result["coherence_scan_esphome"],
    )
    if not isinstance(coherence_scan_esphome, bool):
        raise ValueError("coherence_scan_esphome must be a boolean")
    result["coherence_scan_esphome"] = coherence_scan_esphome
    coherence_report_disabled_entities = config.get(
        "coherence_report_disabled_entities",
        result["coherence_report_disabled_entities"],
    )
    if not isinstance(coherence_report_disabled_entities, bool):
        raise ValueError("coherence_report_disabled_entities must be a boolean")
    result["coherence_report_disabled_entities"] = coherence_report_disabled_entities
    coherence_alert_enabled = config.get("coherence_alert_enabled", False)
    if not isinstance(coherence_alert_enabled, bool):
        raise ValueError("coherence_alert_enabled must be a boolean")
    result["coherence_alert_enabled"] = coherence_alert_enabled
    result["coherence_ignored_entity_references"] = (
        validate_coherence_ignored_entity_references(
            config.get("coherence_ignored_entity_references", [])
        )
    )
    result["pending_display_delay"] = validate_delay(
        config.get("pending_display_delay", result["pending_display_delay"]),
        "pending_display_delay",
    )

    result["excluded_labels"] = validate_label_list(config.get("excluded_labels", []))

    automatic = config.get("automatic", {})
    if not isinstance(automatic, dict):
        raise ValueError("automatic must be an object")
    for category in CATEGORIES:
        incoming = automatic.get(category, {})
        if not isinstance(incoming, dict):
            raise ValueError(f"automatic.{category} must be an object")
        category_config = result["automatic"][category]
        enabled = incoming.get("enabled", category_config["enabled"])
        if not isinstance(enabled, bool):
            raise ValueError(f"automatic.{category}.enabled must be a boolean")
        category_config["enabled"] = enabled
        category_config["label_ids"] = validate_label_list(
            incoming.get("label_ids", []), path=f"automatic.{category}.label_ids"
        )
        pack = PACKS_BY_ID[category]
        if pack.uses_delay:
            pack_delay = incoming.get("delay", category_config["delay"])
            category_config["delay"] = validate_delay(
                pack_delay, f"automatic.{category}.delay"
            )

        for field in pack.config_fields:
            raw_value = incoming.get(
                field.id,
                category_config.get(field.id, deepcopy(field.default)),
            )
            category_config[field.id] = _normalize_pack_field(
                category,
                field,
                raw_value,
            )

    rules = config.get("rules", [])
    if not isinstance(rules, list):
        raise ValueError("rules must be a list")
    validate_rule_count(len(rules))
    seen: set[str] = set()
    normalized_rules: list[dict[str, Any]] = []
    for raw_rule in rules:
        if not isinstance(raw_rule, dict):
            raise ValueError("Each rule must be an object")
        rule = Rule.from_dict(raw_rule)
        rule.entity_ids = validate_rule_entity_ids(rule.entity_ids)
        if rule.id in seen:
            raise ValueError(f"Duplicate rule id: {rule.id}")
        seen.add(rule.id)
        normalized_rules.append(rule.as_dict())
    result["rules"] = normalized_rules
    batch_delay = config.get(
        "notification_batch_delay", result["notification_batch_delay"]
    )
    if (
        isinstance(batch_delay, bool)
        or not isinstance(batch_delay, int)
        or not 10 <= batch_delay <= 300
    ):
        raise ValueError(
            "notification_batch_delay must be an integer between 10 and 300 seconds"
        )
    result["notification_batch_delay"] = batch_delay
    result["notification_profiles"] = validate_notification_profiles(
        config.get("notification_profiles", [])
    )
    return result


def _normalize_pack_field(
    pack_id: str,
    field: PackConfigField,
    value: Any,
) -> Any:
    """Normalize one backend-declared pack field."""
    path = f"automatic.{pack_id}.{field.id}"
    if field.type == "number":
        if field.id == "delay":
            return validate_delay(value, path)
        return _validate_pack_number(
            value, path, field.minimum, field.maximum, field.step
        )
    if field.type == "config_entries":
        if (
            not isinstance(value, list)
            or len(value) > 1000
            or any(
                not isinstance(item, str)
                or not re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", item)
                for item in value
            )
        ):
            raise ValueError(f"{path} must be a list of configuration entry IDs")
        return list(dict.fromkeys(value))
    if field.type == "boolean":
        if not isinstance(value, bool):
            raise ValueError(f"{path} must be a boolean")
        if field.options and value not in field.options:
            raise ValueError(f"{path} must be one of {field.options}")
        return value
    if field.type in ("text", "select"):
        if not isinstance(value, str):
            raise ValueError(f"{path} must be a string")
        if field.type == "select" and value not in field.options:
            raise ValueError(f"{path} must be one of {field.options}")
        return value
    if field.type in ("device_number_map", "entity_number_map"):
        if not isinstance(value, dict):
            raise ValueError(f"{path} must be an object")
        normalized: dict[str, float | int] = {}
        for target_id, threshold in value.items():
            if field.type == "device_number_map":
                if not isinstance(target_id, str) or not _DEVICE_ID_RE.fullmatch(
                    target_id
                ):
                    raise ValueError(f"{path} contains an invalid device id")
            else:
                try:
                    validate_entity_id(target_id)
                except ValueError as err:
                    raise ValueError(f"{path} contains an invalid entity id") from err
                if (
                    field.entity_domains is not None
                    and target_id.partition(".")[0] not in field.entity_domains
                ):
                    raise ValueError(
                        f"{path} contains an entity outside the "
                        f"{', '.join(field.entity_domains)} domains"
                    )
            normalized[target_id] = _validate_pack_number(
                threshold,
                f"{path}.{target_id}",
                field.minimum,
                field.maximum,
                field.step,
            )
        return normalized
    if field.type in ("device_settings_map", "entity_settings_map"):
        if not isinstance(value, dict):
            raise ValueError(f"{path} must be an object")
        normalized_settings: dict[str, dict[str, Any]] = {}
        allowed = {item.id: item for item in field.fields}
        for target_id, raw_settings in value.items():
            if field.type == "device_settings_map":
                if not isinstance(target_id, str) or not _DEVICE_ID_RE.fullmatch(
                    target_id
                ):
                    raise ValueError(f"{path} contains an invalid device id")
            else:
                try:
                    validate_entity_id(target_id)
                except ValueError as err:
                    raise ValueError(f"{path} contains an invalid entity id") from err
            if (
                field.type == "entity_settings_map"
                and field.entity_domains is not None
                and target_id.partition(".")[0] not in field.entity_domains
            ):
                raise ValueError(
                    f"{path} contains an entity outside the "
                    f"{', '.join(field.entity_domains)} domains"
                )
            if not isinstance(raw_settings, dict):
                raise ValueError(f"{path}.{target_id} must be an object")
            unknown = _unknown_keys(raw_settings, set(allowed))
            if unknown:
                raise ValueError(
                    f"Unknown {path}.{target_id} field: {sorted(unknown)[0]}"
                )
            missing = set(allowed) - raw_settings.keys()
            if missing and not field.sparse:
                raise ValueError(
                    f"Missing {path}.{target_id} field: {sorted(missing)[0]}"
                )
            if (
                field.type == "entity_settings_map"
                and target_id in ALERT_MANAGER_ENTITY_IDS
            ):
                raise ValueError("Alert Manager entities cannot be configured")
            settings = {
                setting_id: _normalize_pack_field(
                    pack_id,
                    setting,
                    raw_settings[setting_id],
                )
                for setting_id, setting in allowed.items()
                if setting_id in raw_settings
            }
            kind = "entity" if field.type == "entity_settings_map" else "device"
            if PACKS_BY_ID[pack_id].supports_exception_target(kind, target_id):
                normalized_settings[target_id] = settings
        return normalized_settings
    if field.type == "pack_settings_map":
        if not isinstance(value, dict):
            raise ValueError(f"{path} must be an object")
        allowed_settings = {item.id: item for item in field.fields}
        allowed_packs = {
            pack.id for pack in PACKS if pack.state_based and pack.id != pack_id
        }
        normalized_packs: dict[str, dict[str, Any]] = {}
        for source_pack_id, raw_settings in value.items():
            if source_pack_id not in allowed_packs:
                raise ValueError(f"{path} contains an invalid source pack")
            if not isinstance(raw_settings, dict):
                raise ValueError(f"{path}.{source_pack_id} must be an object")
            unknown = _unknown_keys(raw_settings, set(allowed_settings))
            if unknown:
                raise ValueError(
                    f"Unknown {path}.{source_pack_id} field: {sorted(unknown)[0]}"
                )
            normalized_packs[source_pack_id] = {
                setting_id: None
                if raw_settings.get(setting_id) is None
                and not setting.type.endswith("_map")
                else _normalize_pack_field(
                    source_pack_id,
                    setting,
                    raw_settings.get(setting_id, {}),
                )
                for setting_id, setting in allowed_settings.items()
                if setting_id in raw_settings
            }
        return normalized_packs
    raise ValueError(f"Unsupported pack configuration field type: {field.type}")


def _validate_pack_number(
    value: Any,
    path: str,
    minimum: float | None,
    maximum: float | None,
    step: str | float = "any",
) -> float | int:
    """Return a finite pack number inside its declared bounds."""
    number = safe_float(value)
    if (
        number is None
        or (minimum is not None and number < minimum)
        or (maximum is not None and number > maximum)
    ):
        if minimum is not None and maximum is not None:
            raise ValueError(
                f"{path} must be a finite number between {minimum:g} and {maximum:g}"
            )
        raise ValueError(f"{path} must be a finite number")
    if step == 1:
        if not number.is_integer():
            raise ValueError(f"{path} must be an integer")
        return int(number)
    return number


def merge_rule_update(
    existing: dict[str, Any], changes: dict[str, Any]
) -> dict[str, Any]:
    """Retain partial updates and drop incompatible settings on source changes."""
    merged = {**existing, **changes}
    # A full anomaly draft without a threshold clears any previous comparison.
    if changes.get("source") == "anomaly" and (
        "analysis" in changes or existing.get("source") != "anomaly"
    ):
        for key in ("operator", "value"):
            if key not in changes:
                merged.pop(key, None)
    if (
        "source" in changes
        and "analysis" not in changes
        and changes["source"] not in HISTORY_SOURCES
    ):
        merged.pop("analysis", None)
    if (
        "source" in changes
        and "evaluation_interval" not in changes
        and (
            existing.get("source") in HISTORY_SOURCES
            or normalize_rule_source(merged)["source"] in TRANSITION_SOURCES
        )
    ):
        merged.pop("evaluation_interval", None)
    if (
        existing.get("source") == "value_sequence"
        and changes.get("source", "value_sequence") != "value_sequence"
    ):
        for key in ("steps", "sequence_timeout"):
            if key not in changes:
                merged.pop(key, None)
    return merged


def validate_rule_payload(data: Any, *, rule_id: str | None = None) -> Rule:
    """Validate a rule create/update payload and enforce immutable ids."""
    if not isinstance(data, dict):
        raise ValueError("Rule must be an object")
    data = normalize_rule_source(data)
    if data["source"] in HISTORY_SOURCES:
        data.setdefault("duration", 0)
    if data.get("source") in TRANSITION_SOURCES:
        data = {
            "duration": 0,
            **data,
            "operator": "equals",
            "value": data.get("to_value", ""),
        }
    missing = _REQUIRED_RULE_KEYS - data.keys()
    if data.get("source", "state") not in ("none", "jinja", "unchanged", "anomaly"):
        missing |= {"operator"} - data.keys()
        if data.get("operator") != "unchanged":
            missing |= {"value"} - data.keys()
    if missing:
        raise ValueError(f"Missing rule field: {sorted(missing)[0]}")
    if rule_id is None:
        if "id" in data:
            raise ValueError("Rule id is generated by the backend")
        _reject_unknown_rule_fields(data)
        rule = Rule.create(data)
    else:
        supplied_id = data.get("id", rule_id)
        if supplied_id != rule_id:
            raise ValueError("Rule id is immutable")
        rule = Rule.from_dict({**data, "id": rule_id})
    rule.entity_ids = validate_rule_entity_ids(rule.entity_ids)
    return rule


def validate_rule_update_fields(data: Any) -> None:
    """Validate fields supplied by a partial rule update."""
    if not isinstance(data, dict):
        raise ValueError("Rule must be an object")
    _reject_unknown_rule_fields(data, allow_id=True)


def validate_rule_count(count: int) -> None:
    """Bound the complete custom-rule collection."""
    if count > MAX_RULES:
        raise ValueError(f"rules must contain at most {MAX_RULES} items")


def _reject_unknown_rule_fields(
    data: dict[str, Any], *, allow_id: bool = False
) -> None:
    """Keep future storage fields while rejecting arbitrary client payload keys."""
    allowed = _RULE_CLIENT_KEYS | ({"id"} if allow_id else set())
    unknown = _unknown_keys(data, allowed)
    if unknown:
        raise ValueError(f"Unknown rule field: {sorted(unknown)[0]}")


def _unknown_keys(data: dict[Any, Any], allowed: set[str]) -> set[str]:
    """Return unknown keys after rejecting non-string mapping keys safely."""
    invalid = [key for key in data if not isinstance(key, str)]
    if invalid:
        raise ValueError(f"Field names must be strings: {invalid[0]!r}")
    return set(data) - allowed


def validate_delay(value: Any, field: str = "delay") -> int:
    """Validate a duration expressed as integer seconds."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{field} must be an integer number of seconds")
    if value < MIN_DELAY or value > MAX_DELAY:
        raise ValueError(f"{field} must be between {MIN_DELAY} and {MAX_DELAY} seconds")
    return value


def validate_entity_id(entity_id: Any) -> str:
    """Validate a Home Assistant entity id."""
    if not isinstance(entity_id, str) or not valid_entity_id(entity_id):
        raise ValueError(f"Invalid entity id: {entity_id}")
    return entity_id


def validate_entity_list(value: Any) -> list[str]:
    """Validate and deduplicate entity ids."""
    if not isinstance(value, list):
        raise ValueError("excluded_entities must be a list")
    return list(dict.fromkeys(validate_entity_id(item) for item in value))


def validate_coherence_ignored_entity_references(value: Any) -> list[str]:
    """Validate exact entity references or ZHA IEEE addresses ignored by scans."""
    if not isinstance(value, list):
        raise ValueError("coherence_ignored_entity_references must be a list")
    result: list[str] = []
    for item in value:
        reference = item.strip().casefold() if isinstance(item, str) else item
        try:
            if not isinstance(reference, str) or not re.fullmatch(
                r"(?:[0-9a-f]{2}:){7}[0-9a-f]{2}", reference
            ):
                reference = validate_entity_id(reference)
        except ValueError as err:
            raise ValueError(
                "coherence_ignored_entity_references contains an invalid reference"
            ) from err
        if reference not in result:
            result.append(reference)
    return result


def validate_device_list(value: Any) -> list[str]:
    """Validate and deduplicate registry device ids."""
    if not isinstance(value, list):
        raise ValueError("excluded_devices must be a list")
    result: list[str] = []
    for item in value:
        if not isinstance(item, str) or not _DEVICE_ID_RE.fullmatch(item):
            raise ValueError(f"Invalid device id: {item}")
        if item not in result:
            result.append(item)
    return result


def validate_rule_entity_ids(value: Any) -> list[str]:
    """Validate rule sources without silently accepting duplicates."""
    if not isinstance(value, list) or not value:
        raise ValueError("entity_ids must be a non-empty list")
    if len(value) > MAX_RULE_ENTITY_IDS:
        raise ValueError(
            f"Rule entity_ids must contain at most {MAX_RULE_ENTITY_IDS} items"
        )
    result = [validate_entity_id(item) for item in value]
    if any(
        entity_id in ALERT_MANAGER_ENTITY_IDS
        and entity_id not in CUSTOM_RULE_ALLOWED_ENTITY_IDS
        for entity_id in result
    ):
        raise ValueError("Alert Manager entities cannot be monitored")
    if len(set(result)) != len(result):
        raise ValueError("An entity cannot be repeated in the same rule")
    return result
