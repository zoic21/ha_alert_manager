"""Data models and the pure state machine for Alert Manager."""

from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Mapping, Sequence
from copy import deepcopy
from dataclasses import asdict, dataclass, field, replace
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import Any
from uuid import uuid4

from .const import (
    ATTRIBUTE_SOURCES,
    LEGACY_ATTRIBUTE_SOURCES,
    LEGACY_RULE_SOURCES,
    MAX_DELAY,
    MAX_RULE_CONDITION_TEMPLATE_LENGTH,
    MAX_RULE_ENTITY_IDS,
    MAX_RULE_MESSAGE_LENGTH,
    MAX_RULE_NAME_LENGTH,
    MAX_SEQUENCE_STEPS,
    MIN_DELAY,
    OPERATORS,
    TRANSITION_SOURCES,
    VALUE_SOURCES,
    VARIATION_SOURCES,
)
from .history_analysis import HISTORY_SOURCES, validate_analysis


def validate_label_list(value: Any, *, path: str = "excluded_labels") -> list[str]:
    """Validate and deduplicate Home Assistant label registry ids."""
    if not isinstance(value, list):
        raise ValueError(f"{path} must be a list")
    result: list[str] = []
    for item in value:
        if not isinstance(item, str) or not item.strip() or len(item) > 255:
            raise ValueError(f"Invalid label id: {item}")
        label_id = item.strip()
        if label_id not in result:
            result.append(label_id)
    return result


class AlertStatus(StrEnum):
    """Internal alert status."""

    NORMAL = "normal"
    PENDING = "pending"
    ACTIVE = "active"


@dataclass(slots=True)
class AlertDetails:
    """Stable and display information for an alert."""

    id: str
    type: str
    entity_id: str
    name: str
    value: Any
    condition: str
    condition_key: str | None = None
    condition_params: dict[str, Any] | None = None
    rule_id: str | None = None
    rule_name: str | None = None
    device_id: str | None = None
    device_name: str | None = None
    area: str | None = None
    integration: str | None = None
    unit: str | None = None
    message: str | None = None
    source: str | None = None
    operator: str | None = None
    comparison_value: Any = None
    attribute: str | None = None
    labels: list[str] = field(default_factory=list)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AlertDetails:
        """Deserialize alert details, rejecting malformed storage data."""
        if not isinstance(data, dict):
            raise ValueError("Alert details must be an object")
        data = dict(data)
        if data.get("source") == "none":
            data["source"] = "jinja"
        required_strings = ("id", "type", "entity_id", "name", "condition")
        for key in required_strings:
            if not isinstance(data.get(key), str) or not data[key]:
                raise ValueError(f"Alert detail {key} must be a non-empty string")
        if "value" not in data:
            raise ValueError("Alert detail value is required")
        for key in (
            "rule_id",
            "rule_name",
            "device_id",
            "device_name",
            "area",
            "integration",
            "unit",
            "message",
            "source",
            "operator",
            "attribute",
        ):
            if data.get(key) is not None and not isinstance(data[key], str):
                raise ValueError(f"Alert detail {key} must be a string or null")
        if data.get("condition_key") is not None and not isinstance(
            data["condition_key"], str
        ):
            raise ValueError("Alert detail condition_key must be a string or null")
        if data.get("condition_params") is not None and not isinstance(
            data["condition_params"], dict
        ):
            raise ValueError("Alert detail condition_params must be an object or null")
        data["labels"] = validate_label_list(data.get("labels", []), path="labels")
        allowed = cls.__dataclass_fields__
        values = {key: data[key] for key in allowed if key in data}
        return cls(**values)

    def as_dict(self) -> dict[str, Any]:
        """Return JSON-safe details without empty optional fields."""
        return {key: value for key, value in asdict(self).items() if value is not None}


@dataclass(slots=True)
class AlertHistoryEntry:
    """Immutable JSON-safe snapshot of one completed alert occurrence."""

    event_id: str
    id: str
    type: str
    rule_id: str
    rule_name: str
    entity_id: str
    entity_name: str
    device_id: str | None
    device_name: str | None
    area: str | None
    integration: str | None
    message: str | None
    trigger_value: Any
    source: str | None
    operator: str | None
    comparison_value: Any
    attribute: str | None
    condition: str
    condition_key: str | None
    condition_params: dict[str, Any] | None
    unit: str | None
    detected_at: datetime
    active_at: datetime
    resolved_at: datetime
    pending_duration_seconds: float
    active_duration_seconds: float
    total_duration_seconds: float
    final_status: str
    acknowledged: bool
    acknowledged_at: datetime | None
    acknowledged_by: str | None
    acknowledgement_history: list[dict[str, Any]] = field(default_factory=list)
    notifications: dict[str, Any] | None = None
    labels: list[str] = field(default_factory=list)
    label_metadata: list[dict[str, str]] | None = None

    @classmethod
    def resolved(cls, record: AlertRecord, resolved_at: datetime) -> AlertHistoryEntry:
        """Freeze a currently active record at its real resolution time."""
        if record.status is not AlertStatus.ACTIVE or record.active_since is None:
            raise ValueError("Only active alerts can be archived as resolved")
        detected = record.detected_at.astimezone(UTC)
        active = record.active_since.astimezone(UTC)
        # A controller clock can move backwards after an acknowledgement (for
        # example after an NTP correction).  Keep the archived timeline valid
        # instead of creating an entry that will be rejected on the next load.
        resolved = max(
            resolved_at.astimezone(UTC),
            active,
            record.acknowledged_at.astimezone(UTC)
            if record.acknowledged_at is not None
            else active,
        )
        pending_seconds = max(
            0.0, (active - detected).total_seconds() - record.paused_seconds
        )
        active_seconds = max(0.0, (resolved - active).total_seconds())
        identity = "\n".join(
            (
                record.details.id,
                detected.isoformat(),
                active.isoformat(),
                resolved.isoformat(),
            )
        )
        return cls(
            event_id=hashlib.sha256(identity.encode()).hexdigest()[:32],
            id=record.details.id,
            type=record.details.type,
            rule_id=record.details.rule_id or record.details.type,
            rule_name=record.details.rule_name or record.details.type,
            entity_id=record.details.entity_id,
            entity_name=record.details.name,
            device_id=record.details.device_id,
            device_name=record.details.device_name,
            area=record.details.area,
            integration=record.details.integration,
            message=record.details.message,
            trigger_value=_json_safe(record.details.value),
            source=record.details.source,
            operator=record.details.operator,
            comparison_value=_json_safe(record.details.comparison_value),
            attribute=record.details.attribute,
            condition=record.details.condition,
            condition_key=record.details.condition_key,
            condition_params=_json_safe(record.details.condition_params),
            unit=record.details.unit,
            detected_at=detected,
            active_at=active,
            resolved_at=resolved,
            pending_duration_seconds=pending_seconds,
            active_duration_seconds=active_seconds,
            total_duration_seconds=pending_seconds + active_seconds,
            final_status="resolved",
            acknowledged=record.acknowledged,
            acknowledged_at=record.acknowledged_at,
            acknowledged_by=record.acknowledged_by,
            acknowledgement_history=_acknowledgement_history(
                record.acknowledgement_history
            ),
            notifications=_json_safe(record.notifications),
            labels=list(record.details.labels),
        )

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AlertHistoryEntry:
        """Deserialize one strictly shaped persisted history entry."""
        if not isinstance(data, dict):
            raise ValueError("History entry must be an object")
        data = dict(data)
        if data.get("source") == "none":
            data["source"] = "jinja"
        required_strings = (
            "event_id",
            "id",
            "type",
            "rule_id",
            "rule_name",
            "entity_id",
            "entity_name",
            "condition",
        )
        for key in required_strings:
            if not isinstance(data.get(key), str) or not data[key]:
                raise ValueError(f"History field {key} must be a non-empty string")
        for key in (
            "device_id",
            "device_name",
            "area",
            "integration",
            "message",
            "source",
            "operator",
            "attribute",
            "condition_key",
            "unit",
            "acknowledged_by",
        ):
            if data.get(key) is not None and (
                not isinstance(data[key], str) or not data[key]
            ):
                raise ValueError(f"History field {key} must be a string or null")
        if "trigger_value" not in data:
            raise ValueError("History trigger_value is required")
        condition_params = data.get("condition_params")
        if condition_params is not None and not isinstance(condition_params, dict):
            raise ValueError("History condition_params must be an object or null")
        if data.get("final_status") != "resolved":
            raise ValueError("Unsupported history final status")
        detected_at = _parse_aware_datetime(data["detected_at"], "detected_at")
        active_at = _parse_aware_datetime(data["active_at"], "active_at")
        resolved_at = _parse_aware_datetime(data["resolved_at"], "resolved_at")
        if not detected_at <= active_at <= resolved_at:
            raise ValueError("History timestamps are inconsistent")
        durations = {}
        for key in (
            "pending_duration_seconds",
            "active_duration_seconds",
            "total_duration_seconds",
        ):
            value = data.get(key)
            if (
                isinstance(value, bool)
                or not isinstance(value, int | float)
                or not math.isfinite(value)
                or value < 0
            ):
                raise ValueError(f"History field {key} must be non-negative")
            durations[key] = float(value)
        acknowledged = data.get("acknowledged")
        if not isinstance(acknowledged, bool):
            raise ValueError("History acknowledged must be a boolean")
        acknowledged_at = data.get("acknowledged_at")
        parsed_acknowledged_at = (
            _parse_aware_datetime(acknowledged_at, "acknowledged_at")
            if acknowledged_at is not None
            else None
        )
        if acknowledged and parsed_acknowledged_at is None:
            raise ValueError("Acknowledged history requires acknowledged_at")
        if not acknowledged and (
            parsed_acknowledged_at is not None
            or data.get("acknowledged_by") is not None
        ):
            raise ValueError("Unacknowledged history cannot retain metadata")
        if parsed_acknowledged_at is not None and not (
            active_at <= parsed_acknowledged_at <= resolved_at
        ):
            raise ValueError("History acknowledgement timestamp is inconsistent")
        if not math.isclose(
            durations["total_duration_seconds"],
            durations["pending_duration_seconds"]
            + durations["active_duration_seconds"],
            abs_tol=0.001,
        ):
            raise ValueError("History total duration is inconsistent")
        values = {
            key: data.get(key)
            for key in cls.__dataclass_fields__
            if key
            not in {
                "detected_at",
                "active_at",
                "resolved_at",
                "pending_duration_seconds",
                "active_duration_seconds",
                "total_duration_seconds",
                "acknowledged_at",
            }
        }
        values.update(
            detected_at=detected_at,
            active_at=active_at,
            resolved_at=resolved_at,
            acknowledged_at=parsed_acknowledged_at,
            **durations,
        )
        values["labels"] = validate_label_list(data.get("labels", []), path="labels")
        metadata = data.get("label_metadata")
        values["label_metadata"] = (
            [
                {
                    key: item.get(key, "")
                    for key in ("id", "name", "color", "icon", "description")
                }
                for item in metadata
                if isinstance(item, dict)
                and item.get("id") in values["labels"]
                and all(
                    isinstance(item.get(key, ""), str)
                    for key in ("id", "name", "color", "icon", "description")
                )
            ]
            if isinstance(metadata, list)
            else None
        )
        values["acknowledgement_history"] = _acknowledgement_history(
            data.get("acknowledgement_history")
        )
        values["notifications"] = _notification_summary(data.get("notifications"))
        return cls(**values)

    def as_dict(self) -> dict[str, Any]:
        """Return the exact public and persistent JSON-safe representation."""
        # Only JSON containers need detaching. Convert timestamps directly instead
        # of deep-copying each datetime and its time zone before formatting it.
        result = {}
        for key in self.__dataclass_fields__:
            value = getattr(self, key)
            if isinstance(value, datetime):
                value = value.isoformat()
            elif isinstance(value, (list, dict)):
                value = deepcopy(value)
            result[key] = value
        return result


MAX_ACKNOWLEDGEMENT_HISTORY = 10


def _acknowledgement_history(value: Any) -> list[dict[str, Any]]:
    """Keep bounded valid optional events without rejecting an existing alert."""
    if not isinstance(value, list):
        return []
    result = []
    for item in value[-MAX_ACKNOWLEDGEMENT_HISTORY:]:
        if not isinstance(item, dict) or item.get("action") not in (
            "acknowledged",
            "unacknowledged",
        ):
            continue
        try:
            at = _parse_aware_datetime(item.get("at"), "acknowledgement_history.at")
        except TypeError, ValueError:
            continue
        event = {"action": item["action"], "at": at.isoformat()}
        if isinstance(item.get("by"), str):
            event["by"] = item["by"]
        if item.get("actor_type") in ("automation", "script"):
            event["actor_type"] = item["actor_type"]
        user_id = item.get("actor_user_id")
        if (
            isinstance(user_id, str)
            and 0 < len(user_id) <= 255
            and not item.get("expired")
        ):
            event["actor_user_id"] = user_id
        if item.get("expired") is True and item["action"] == "unacknowledged":
            event["expired"] = True
        result.append(event)
    return result


def _notification_summary(value: Any) -> dict[str, Any] | None:
    """Ignore malformed optional statistics without losing an existing alert."""
    if not isinstance(value, dict):
        return None
    result = {}
    for kind in ("alert", "reminder", "resolved"):
        data = value.get(kind)
        if not isinstance(data, dict):
            continue
        count = data.get("count")
        profiles = data.get("profiles")
        last_sent = data.get("last_sent")
        if (
            type(count) is not int
            or count < 0
            or not isinstance(profiles, dict)
            or not all(
                isinstance(k, str) and isinstance(v, str) for k, v in profiles.items()
            )
        ):
            continue
        if last_sent is not None:
            try:
                parsed = datetime.fromisoformat(last_sent)
                if parsed.tzinfo is None:
                    continue
            except TypeError, ValueError:
                continue
        result[kind] = {
            "count": count,
            "profiles": dict(profiles),
            "last_sent": last_sent,
        }
        if kind != "reminder" and isinstance(data.get("events"), list):
            events = []
            for event in data["events"][-100:]:
                if not isinstance(event, dict) or not all(
                    isinstance(event.get(key), str)
                    for key in ("sent_at", "profile_id", "profile_name")
                ):
                    continue
                try:
                    if datetime.fromisoformat(event["sent_at"]).tzinfo is None:
                        continue
                except ValueError:
                    continue
                events.append(
                    {
                        key: event[key]
                        for key in ("sent_at", "profile_id", "profile_name")
                    }
                )
                if event.get("kind") == "started_resolved":
                    events[-1]["kind"] = "started_resolved"
            result[kind]["events"] = events
    return result or None


def _json_safe(value: Any) -> Any:
    """Copy arbitrary state values into deterministic JSON-compatible data."""
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if value is None or isinstance(value, str | int | float | bool):
        return value
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [_json_safe(item) for item in value]
    if isinstance(value, set):
        return sorted(
            (_json_safe(item) for item in value),
            key=lambda item: json.dumps(item, sort_keys=True),
        )
    return str(value)


@dataclass(slots=True)
class AlertRecord:
    """Persisted alert state."""

    details: AlertDetails
    status: AlertStatus
    detected_at: datetime
    due_at: datetime
    delay: int
    active_since: datetime | None = None
    expires_at: datetime | None = None
    visible_at: datetime | None = None
    paused_at: datetime | None = None
    paused_seconds: float = 0.0
    acknowledged: bool = False
    acknowledged_at: datetime | None = None
    acknowledged_by: str | None = None
    acknowledged_until: datetime | None = None
    acknowledgement_history: list[dict[str, Any]] = field(default_factory=list)
    notifications: dict[str, Any] | None = None

    @classmethod
    def pending(cls, details: AlertDetails, delay: int, now: datetime) -> AlertRecord:
        """Create a pending alert."""
        return cls(
            details=details,
            status=AlertStatus.PENDING,
            detected_at=now,
            due_at=calculate_due_at(now, delay),
            delay=delay,
        )

    @classmethod
    def active_until(
        cls, details: AlertDetails, now: datetime, expires_at: datetime
    ) -> AlertRecord:
        """Create an immediately active alert with a real resolution deadline."""
        return cls(
            details=details,
            status=AlertStatus.ACTIVE,
            detected_at=now,
            due_at=now,
            delay=0,
            active_since=now,
            expires_at=expires_at,
        )

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AlertRecord:
        """Deserialize a persisted record with strict temporal invariants."""
        if not isinstance(data, dict):
            raise ValueError("Alert record must be an object")
        active_since = data.get("active_since")
        visible_at = data.get("visible_at")
        expires_at = data.get("expires_at")
        status = AlertStatus(data["status"])
        if status is AlertStatus.NORMAL:
            raise ValueError("Normal alerts must not be persisted")
        delay = data["delay"]
        if isinstance(delay, bool) or not isinstance(delay, int):
            raise ValueError("Alert delay must be an integer")
        if not MIN_DELAY <= delay <= MAX_DELAY:
            raise ValueError("Alert delay is out of range")
        detected_at = _parse_aware_datetime(data["detected_at"], "detected_at")
        due_at = _parse_aware_datetime(data["due_at"], "due_at")
        if due_at.astimezone(UTC) < detected_at.astimezone(UTC):
            raise ValueError("Alert due_at must not precede detected_at")
        parsed_active_since = (
            _parse_aware_datetime(active_since, "active_since")
            if active_since is not None
            else None
        )
        parsed_visible_at = (
            _parse_aware_datetime(visible_at, "visible_at")
            if visible_at is not None and status is AlertStatus.PENDING
            else None
        )
        parsed_expires_at = (
            _parse_aware_datetime(expires_at, "expires_at")
            if expires_at is not None
            else None
        )
        paused_at = data.get("paused_at")
        parsed_paused_at = (
            _parse_aware_datetime(paused_at, "paused_at")
            if paused_at is not None
            else None
        )
        paused_seconds = data.get("paused_seconds", 0.0)
        if (
            isinstance(paused_seconds, bool)
            or not isinstance(paused_seconds, int | float)
            or not math.isfinite(paused_seconds)
            or paused_seconds < 0
        ):
            raise ValueError(
                "Alert paused_seconds must be a non-negative finite number"
            )
        if status is AlertStatus.ACTIVE and parsed_active_since is None:
            raise ValueError("Active alerts require active_since")
        if status is AlertStatus.PENDING and parsed_active_since is not None:
            raise ValueError("Pending alerts must not have active_since")
        if status is AlertStatus.ACTIVE and parsed_visible_at is not None:
            raise ValueError("Active alerts must not have visible_at")
        if status is AlertStatus.ACTIVE and parsed_paused_at is not None:
            raise ValueError("Active alerts cannot retain a monitoring pause")
        if status is AlertStatus.PENDING and parsed_expires_at is not None:
            raise ValueError("Pending alerts cannot have a resolution deadline")
        if parsed_active_since is not None and parsed_active_since.astimezone(
            UTC
        ) < detected_at.astimezone(UTC):
            raise ValueError("Alert active_since must not precede detected_at")
        if parsed_visible_at is not None:
            visible_utc = parsed_visible_at.astimezone(UTC)
            if visible_utc < detected_at.astimezone(UTC):
                raise ValueError("Alert visible_at must not precede detected_at")
            if visible_utc > due_at.astimezone(UTC):
                raise ValueError("Alert visible_at must not follow due_at")
        if parsed_expires_at is not None and parsed_expires_at.astimezone(
            UTC
        ) < parsed_active_since.astimezone(UTC):
            raise ValueError("Alert expires_at must not precede active_since")
        acknowledged = data.get("acknowledged", False)
        if not isinstance(acknowledged, bool):
            raise ValueError("Alert acknowledged must be a boolean")
        acknowledged_at = data.get("acknowledged_at")
        parsed_acknowledged_at = (
            _parse_aware_datetime(acknowledged_at, "acknowledged_at")
            if acknowledged_at is not None
            else None
        )
        acknowledged_until = data.get("acknowledged_until")
        parsed_acknowledged_until = (
            _parse_aware_datetime(acknowledged_until, "acknowledged_until")
            if acknowledged_until is not None
            else None
        )
        if parsed_acknowledged_until is not None and (
            not acknowledged
            or parsed_acknowledged_at is None
            or parsed_acknowledged_until <= parsed_acknowledged_at
        ):
            raise ValueError("Alert acknowledgement deadline is inconsistent")
        acknowledged_by = data.get("acknowledged_by")
        if acknowledged_by is not None and (
            not isinstance(acknowledged_by, str) or not acknowledged_by
        ):
            raise ValueError("Alert acknowledged_by must be a non-empty string")
        if acknowledged:
            if status is not AlertStatus.ACTIVE:
                raise ValueError("Only active alerts can be acknowledged")
            if parsed_acknowledged_at is None:
                raise ValueError("Acknowledged alerts require acknowledged_at")
            if parsed_acknowledged_at.astimezone(UTC) < parsed_active_since.astimezone(
                UTC
            ):
                raise ValueError("Alert acknowledged_at must not precede active_since")
        elif parsed_acknowledged_at is not None or acknowledged_by is not None:
            raise ValueError("Unacknowledged alerts cannot retain acknowledgement data")
        return cls(
            details=AlertDetails.from_dict(data["details"]),
            status=status,
            detected_at=detected_at,
            due_at=due_at,
            delay=delay,
            active_since=parsed_active_since,
            expires_at=parsed_expires_at,
            visible_at=parsed_visible_at,
            paused_at=parsed_paused_at,
            paused_seconds=float(paused_seconds),
            acknowledged=acknowledged,
            acknowledged_at=parsed_acknowledged_at,
            acknowledged_by=acknowledged_by,
            acknowledged_until=parsed_acknowledged_until,
            acknowledgement_history=_acknowledgement_history(
                data.get("acknowledgement_history")
            ),
            notifications=_notification_summary(data.get("notifications")),
        )

    def as_storage_dict(self) -> dict[str, Any]:
        """Serialize for Home Assistant Store."""
        result = {
            "details": self.details.as_dict(),
            "status": self.status.value,
            "detected_at": self.detected_at.isoformat(),
            "due_at": self.due_at.isoformat(),
            "delay": self.delay,
            "active_since": (
                self.active_since.isoformat() if self.active_since else None
            ),
            "acknowledged": self.acknowledged,
        }
        if self.acknowledgement_history:
            result["acknowledgement_history"] = _acknowledgement_history(
                self.acknowledgement_history
            )
        if self.notifications is not None:
            result["notifications"] = _json_safe(self.notifications)
        if self.visible_at is not None:
            result["visible_at"] = self.visible_at.isoformat()
        if self.expires_at is not None:
            result["expires_at"] = self.expires_at.isoformat()
        if self.paused_at is not None:
            result["paused_at"] = self.paused_at.isoformat()
        if self.paused_seconds:
            result["paused_seconds"] = self.paused_seconds
        if self.acknowledged:
            result["acknowledged_at"] = self.acknowledged_at.isoformat()
            if self.acknowledged_until is not None:
                result["acknowledged_until"] = self.acknowledged_until.isoformat()
            if self.acknowledged_by is not None:
                result["acknowledged_by"] = self.acknowledged_by
        return result

    def as_public_dict(self) -> dict[str, Any]:
        """Serialize for the sensor, events and WebSocket API."""
        result = self.details.as_dict()
        result.update(
            {
                "detected_at": self.detected_at.isoformat(),
                "due_at": self.due_at.isoformat(),
                "delay": self.delay,
            }
        )
        if self.acknowledgement_history:
            result["acknowledgement_history"] = _acknowledgement_history(
                self.acknowledgement_history
            )
        if self.notifications is not None:
            result["notifications"] = _json_safe(self.notifications)
        if self.visible_at is not None:
            result["visible_at"] = self.visible_at.isoformat()
        if self.active_since is not None:
            result["active_since"] = self.active_since.isoformat()
            if self.expires_at is not None:
                result["expires_at"] = self.expires_at.isoformat()
            result["acknowledged"] = self.acknowledged
            if self.acknowledged:
                result["acknowledged_at"] = self.acknowledged_at.isoformat()
                if self.acknowledged_until is not None:
                    result["acknowledged_until"] = self.acknowledged_until.isoformat()
                if self.acknowledged_by is not None:
                    result["acknowledged_by"] = self.acknowledged_by
        return result

    def record_acknowledgement(
        self,
        acknowledged: bool,
        now: datetime,
        actor: str | None,
        *,
        expired: bool = False,
        actor_type: str | None = None,
        actor_user_id: str | None = None,
    ) -> None:
        """Append an action, preserving a known legacy acknowledgement first."""
        events = list(self.acknowledgement_history)
        if not events and self.acknowledged and self.acknowledged_at is not None:
            events.append(
                {
                    "action": "acknowledged",
                    "at": self.acknowledged_at.isoformat(),
                    "by": self.acknowledged_by,
                }
            )
        events.append(
            {
                "action": "acknowledged" if acknowledged else "unacknowledged",
                "at": now.isoformat(),
                "by": actor,
                "expired": expired,
                "actor_type": actor_type,
                "actor_user_id": actor_user_id,
            }
        )
        self.acknowledgement_history = _acknowledgement_history(events)

    def clear_acknowledgement(self) -> None:
        """Reset acknowledgement metadata without changing the alert lifecycle."""
        self.acknowledged = False
        self.acknowledged_at = None
        self.acknowledged_by = None
        self.acknowledged_until = None


def normalize_rule_source(data: dict[str, Any]) -> dict[str, Any]:
    """Normalize legacy targets without reinterpreting unused attributes."""
    normalized = dict(data)
    source = normalized.get("source", "state")
    if not isinstance(source, str):
        raise ValueError("Unsupported value source")
    if source in LEGACY_ATTRIBUTE_SOURCES:
        attribute = normalized.get("attribute")
        if not isinstance(attribute, str) or not attribute.strip():
            raise ValueError("Attribute is required for attribute rules")
    elif source in LEGACY_RULE_SOURCES:
        normalized["attribute"] = None
    normalized["source"] = LEGACY_RULE_SOURCES.get(source, source)
    if isinstance(normalized.get("attribute"), str):
        normalized["attribute"] = normalized["attribute"].strip() or None
    return normalized


@dataclass(slots=True)
class Rule:
    """A comparison rule evaluated independently for every source entity."""

    id: str
    name: str
    entity_ids: list[str]
    operator: str
    value: str | int | float | bool | list[str | int | float | bool]
    duration: int
    enabled: bool = True
    evaluation_interval: int = field(default=0, kw_only=True)
    analysis: dict[str, Any] | None = field(default=None, kw_only=True)
    source: str = "state"
    attribute: str | None = None
    message: str | None = None
    update_message_when_active: bool = False
    condition_template: str | None = None
    flapping_enabled: bool = False
    flapping_occurrences: int | None = None
    flapping_window: int | None = None
    flapping_recovery: int | None = None
    # Presentation edits must not invalidate pending/confirmed observations.
    family: str | None = field(default=None, compare=False, kw_only=True)
    label_ids: list[str] = field(default_factory=list, compare=False)
    from_value: str | int | float | bool | None = None
    to_value: str | int | float | bool | None = None
    auto_resolve: int = 600
    resolve_mode: str = "duration"
    resolve_condition: dict[str, Any] | None = None
    steps: list[dict[str, Any]] = field(default_factory=list)
    sequence_timeout: int = 0
    version: int = 2
    extra: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        """Also normalize rules constructed directly by internal callers."""
        target = normalize_rule_source(
            {"source": self.source, "attribute": self.attribute}
        )
        self.source = target["source"]
        self.attribute = target.get("attribute")

    @classmethod
    def create(cls, data: dict[str, Any]) -> Rule:
        """Create a rule with an immutable random identifier."""
        return cls.from_dict({**data, "id": uuid4().hex})

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> Rule:
        """Deserialize a rule using the supported multi-entity schema."""
        if not isinstance(data, dict):
            raise ValueError("Rule must be an object")
        normalized = normalize_rule_source(data)
        if normalized["source"] in HISTORY_SOURCES:
            normalized.setdefault("duration", 0)
        if normalized.get("source") in TRANSITION_SOURCES:
            normalized.setdefault("duration", 0)
            normalized["operator"] = "equals"
            normalized["value"] = normalized.get("to_value", "")
        required = {"id", "name", "entity_ids", "duration"}
        comparison_free = normalized["source"] in ("jinja", "unchanged")
        if normalized["source"] == "anomaly":
            # A fixed threshold is optional, but never accept a partial comparison.
            comparison_free = "operator" not in normalized and "value" not in normalized
            if normalized.get("operator") == "equals":
                raise ValueError("Invalid history comparison")
        if not comparison_free:
            required.add("operator")
            if normalized.get("operator") != "unchanged":
                required.add("value")
        if missing := required - normalized.keys():
            raise ValueError(f"Missing rule field: {sorted(missing)[0]}")
        if comparison_free:
            normalized["operator"] = "equals"
            normalized["value"] = ""
            if normalized["source"] != "anomaly":
                normalized["attribute"] = None
        elif normalized.get("operator") == "unchanged":
            normalized["value"] = ""
        known = cls.__dataclass_fields__
        values = {
            key: normalized[key]
            for key in known
            if key in normalized and key != "extra"
        }
        values["extra"] = {
            key: value
            for key, value in normalized.items()
            if key not in known and key != "severity"
        }
        rule = cls(**values)
        rule.validate()
        return rule

    @property
    def has_comparison(self) -> bool:
        """Whether to apply a comparison, including an optional anomaly threshold."""
        return self.source not in ("jinja", "unchanged") and not (
            self.source == "anomaly" and self.operator == "equals"
        )

    def validate(self) -> None:
        """Validate invariants shared by storage and the WebSocket API."""
        if not isinstance(self.id, str) or not self.id.strip():
            raise ValueError("Rule id is required")
        if not isinstance(self.name, str) or not self.name.strip():
            raise ValueError("Rule name is required")
        if len(self.name) > MAX_RULE_NAME_LENGTH:
            raise ValueError("Rule name is too long")
        if self.family is not None:
            if not isinstance(self.family, str):
                raise ValueError("Invalid rule family")
            self.family = self.family.strip() or None
            if self.family and len(self.family) > MAX_RULE_NAME_LENGTH:
                raise ValueError("Invalid rule family")
        self.label_ids = validate_label_list(self.label_ids, path="label_ids")
        if not isinstance(self.entity_ids, list) or not self.entity_ids:
            raise ValueError("Rule entity_ids must be a non-empty list")
        if any(not isinstance(entity_id, str) for entity_id in self.entity_ids):
            raise ValueError("Rule entity_ids must contain strings")
        if len(self.entity_ids) > MAX_RULE_ENTITY_IDS:
            raise ValueError(
                f"Rule entity_ids must contain at most {MAX_RULE_ENTITY_IDS} items"
            )
        if len(set(self.entity_ids)) != len(self.entity_ids):
            raise ValueError("An entity cannot be repeated in the same rule")
        if self.source not in VALUE_SOURCES:
            raise ValueError(f"Unsupported value source: {self.source}")
        if self.attribute is not None and (
            not isinstance(self.attribute, str)
            or not self.attribute.strip()
            or len(self.attribute) > 255
        ):
            raise ValueError("Attribute is required for attribute rules")
        if self.source == "value" and self.attribute and "*" in self.attribute:
            segments = self.attribute.split(".")
            if (
                any(not segment for segment in segments)
                or any("*" in segment and segment != "*" for segment in segments)
                or segments[0] == "*"
            ):
                raise ValueError(
                    "Attribute wildcard paths must use complete .* segments"
                )
        if (
            self.source in ("value_variation", "value_transition", "value_sequence")
            and self.attribute
            and "*" in self.attribute
        ):
            raise ValueError("Attribute variation does not support wildcard paths")
        if self.source not in ATTRIBUTE_SOURCES and self.attribute is not None:
            raise ValueError("Attribute must be empty for non-attribute rules")
        if self.message is not None and (
            not isinstance(self.message, str)
            or len(self.message) > MAX_RULE_MESSAGE_LENGTH
        ):
            raise ValueError(
                f"Rule message must not exceed {MAX_RULE_MESSAGE_LENGTH} characters"
            )
        if not isinstance(self.update_message_when_active, bool):
            raise ValueError("Rule update_message_when_active must be a boolean")
        if self.condition_template is not None and (
            not isinstance(self.condition_template, str)
            or not self.condition_template.strip()
            or len(self.condition_template) > MAX_RULE_CONDITION_TEMPLATE_LENGTH
        ):
            raise ValueError(
                "Rule condition_template must be non-empty text of at most "
                f"{MAX_RULE_CONDITION_TEMPLATE_LENGTH} characters"
            )
        if self.source == "jinja" and self.condition_template is None:
            raise ValueError("Rule condition_template is required for Jinja-only rules")
        if self.source in VARIATION_SOURCES and self.condition_template is None:
            raise ValueError("Rule condition_template is required for Variation rules")
        if not isinstance(self.enabled, bool):
            raise ValueError("Rule enabled must be a boolean")
        if not isinstance(self.flapping_enabled, bool):
            raise ValueError("Rule flapping_enabled must be a boolean")
        for field_name, value, minimum in (
            ("flapping_occurrences", self.flapping_occurrences, 2),
            ("flapping_window", self.flapping_window, 1),
            ("flapping_recovery", self.flapping_recovery, 1),
        ):
            if value is None:
                continue
            maximum = 1000 if field_name == "flapping_occurrences" else 31_536_000
            if isinstance(value, bool) or not isinstance(value, int):
                raise ValueError(f"Rule {field_name} must be an integer")
            if not minimum <= value <= maximum:
                raise ValueError(
                    f"Rule {field_name} must be between {minimum} and {maximum}"
                )
        if (
            isinstance(self.version, bool)
            or not isinstance(self.version, int)
            or self.version < 2
        ):
            raise ValueError("Rule version must be an integer of at least 2")
        if (
            isinstance(self.evaluation_interval, bool)
            or not isinstance(self.evaluation_interval, int)
            or not 0 <= self.evaluation_interval <= MAX_DELAY
        ):
            raise ValueError("Invalid rule evaluation interval")
        validate_analysis(self)
        if self.evaluation_interval and self.source in TRANSITION_SOURCES:
            raise ValueError(
                "Transitions and sequences require event-driven evaluation"
            )
        if not isinstance(self.duration, int) or isinstance(self.duration, bool):
            raise ValueError("Duration must be an integer")
        if self.duration < 0 or self.duration > 31_536_000:
            raise ValueError("Duration must be between 0 and 31536000 seconds")
        if self.source in TRANSITION_SOURCES:
            self._validate_resolution()
        if self.source == "value_sequence":
            self._validate_sequence()
            return
        if self.steps or self.sequence_timeout:
            raise ValueError("Sequence fields require a sequence source")
        if self.source in TRANSITION_SOURCES:
            self._validate_transition()
            return
        if self.has_comparison:
            self._validate_comparison()

    def _validate_resolution(self) -> None:
        if self.resolve_mode not in ("duration", "state", "condition"):
            raise ValueError("Unsupported transition resolution mode")
        if self.resolve_mode == "condition":
            condition = self.resolve_condition
            if (
                not isinstance(condition, dict)
                or set(condition) != {"operator", "value"}
                or not isinstance(condition["operator"], str)
                or condition["operator"] not in OPERATORS
                or condition["operator"] == "unchanged"
            ):
                raise ValueError("Invalid resolution condition")
            replace(
                self,
                source="value",
                steps=[],
                sequence_timeout=0,
                resolve_condition=None,
                operator=condition["operator"],
                value=condition["value"],
                condition_template=None,
            ).validate()
        else:
            self.resolve_condition = None

    def _validate_transition(self) -> None:
        for value in (self.from_value, self.to_value):
            if not isinstance(value, str | int | float | bool) or not normalize_scalar(
                value
            ):
                raise ValueError("Transition values must be non-empty scalars")
            if isinstance(value, float) and safe_float(value) is None:
                raise ValueError("Transition values must be finite")
            if normalize_scalar(value) in ("unknown", "unavailable"):
                raise ValueError("Transition values cannot be unknown or unavailable")
        if normalize_scalar(self.from_value) == normalize_scalar(self.to_value):
            raise ValueError("Transition departure and arrival must differ")
        if (
            isinstance(self.auto_resolve, bool)
            or not isinstance(self.auto_resolve, int)
            or not 1 <= self.auto_resolve <= 31_536_000
        ):
            raise ValueError(
                "Automatic resolution must be between 1 and 31536000 seconds"
            )

    def _validate_comparison(self) -> None:
        if self.operator not in OPERATORS:
            raise ValueError(f"Unsupported operator: {self.operator}")
        if self.source in VARIATION_SOURCES and (
            self.operator
            not in (
                "above",
                "below",
                "between",
                "outside",
            )
        ):
            raise ValueError("Variation rules require a numeric operator")
        if self.operator == "unchanged":
            return
        if self.operator in ("above", "below"):
            if isinstance(self.value, list) or safe_float(self.value) is None:
                raise ValueError("Numeric operators require one finite numeric value")
            return
        if self.operator in ("between", "outside"):
            if not isinstance(self.value, list) or len(self.value) != 2:
                raise ValueError("Range operators require exactly two numeric bounds")
            lower = safe_float(self.value[0])
            upper = safe_float(self.value[1])
            if lower is None or upper is None:
                raise ValueError("Range operators require two finite numeric bounds")
            if lower > upper:
                raise ValueError("Range lower bound must not exceed upper bound")
            return

        values = self.value if isinstance(self.value, list) else [self.value]
        if not values:
            raise ValueError("Text operators require at least one value")
        if any(
            value is None or not isinstance(value, str | int | float | bool)
            for value in values
        ):
            raise ValueError("Text operator values must be scalar")
        normalized = [normalize_scalar(value) for value in values]
        if any(not value for value in normalized):
            raise ValueError("Text operator values must not be empty")
        if len(set(normalized)) != len(normalized):
            raise ValueError("Text operator values must be unique")

    def _validate_sequence(self) -> None:
        """Bound the linear schema; reuse ordinary comparison validation."""
        if (
            not isinstance(self.steps, list)
            or not 2 <= len(self.steps) <= MAX_SEQUENCE_STEPS
        ):
            raise ValueError("Sequence requires between 2 and 20 steps")
        if self.duration != 0 or self.condition_template:
            raise ValueError("Sequence requires zero delay and no template")
        for error_field, value, minimum in (
            ("sequence_timeout", self.sequence_timeout, 0),
            ("auto_resolve", self.auto_resolve, 1),
        ):
            if (
                isinstance(value, bool)
                or not isinstance(value, int)
                or not minimum <= value <= 31_536_000
            ):
                raise ValueError(f"{error_field}: Invalid sequence duration")
        for index, step in enumerate(self.steps):
            try:
                error_field = "value"
                if not isinstance(step, dict) or set(step) - {
                    "operator",
                    "value",
                    "duration_mode",
                    "enabled",
                    "duration",
                    "duration_max",
                }:
                    raise ValueError("Invalid sequence step")
                if (
                    step.get("operator") not in OPERATORS
                    or step.get("operator") == "unchanged"
                    or "value" not in step
                ):
                    raise ValueError("Invalid sequence step")
                if not isinstance(step.get("enabled", True), bool):
                    raise ValueError("Invalid sequence step")
                mode = step.get("duration_mode", "at_least")
                duration = step.get("duration", 0)
                maximum = step.get("duration_max", 0)
                error_field = "duration_mode"
                if mode not in ("at_least", "less_than", "between"):
                    raise ValueError("Invalid sequence duration mode")
                for duration_field, value in (
                    ("duration", duration),
                    ("duration_max", maximum),
                ):
                    error_field = duration_field
                    if (
                        isinstance(value, bool)
                        or not isinstance(value, int)
                        or not 0 <= value <= 31_536_000
                    ):
                        raise ValueError("Invalid sequence duration")
                error_field = "duration_max" if mode == "between" else "duration"
                if (
                    (mode == "less_than" and duration == 0)
                    or (mode == "between" and maximum <= duration)
                    or (mode != "between" and maximum)
                ):
                    raise ValueError("Invalid sequence duration bounds")
                error_field = "value"
                replace(
                    self,
                    source="value",
                    steps=[],
                    sequence_timeout=0,
                    operator=step["operator"],
                    value=step["value"],
                ).validate()
            except ValueError as err:
                raise ValueError(f"steps[{index}].{error_field}: {err}") from err
        self.steps = [
            {"duration_mode": "at_least", "duration": 0, **step} for step in self.steps
        ]

    def as_dict(self) -> dict[str, Any]:
        """Serialize a rule including forward-compatible fields."""
        result = asdict(self)
        extra = result.pop("extra", {})
        result.update(extra)
        if self.source != "value_sequence":
            result.pop("steps", None)
            result.pop("sequence_timeout", None)
        else:
            result.pop("from_value", None)
            result.pop("to_value", None)
        if self.source not in TRANSITION_SOURCES:
            for key in (
                "from_value",
                "to_value",
                "auto_resolve",
                "resolve_mode",
                "resolve_condition",
            ):
                result.pop(key, None)
        if not self.has_comparison or self.source in TRANSITION_SOURCES:
            result.pop("operator", None)
            result.pop("value", None)
        elif self.operator == "unchanged":
            result.pop("value", None)
        return {key: value for key, value in result.items() if value is not None}

    def matches(self, current: Any) -> bool:
        """Safely compare a current value to the configured value."""
        if not self.has_comparison or self.operator == "unchanged":
            return True
        current_values = (
            list(current)
            if isinstance(current, Sequence) and not isinstance(current, str | bytes)
            else [current]
        )
        if self.operator in ("above", "below"):
            expected_number = safe_float(self.value)
            if expected_number is None:
                return False
            return any(
                (number := safe_float(item)) is not None
                and (
                    number > expected_number
                    if self.operator == "above"
                    else number < expected_number
                )
                for item in current_values
            )
        if self.operator in ("between", "outside"):
            lower = safe_float(self.value[0])
            upper = safe_float(self.value[1])
            if lower is None or upper is None:
                return False
            if self.operator == "between":
                return any(
                    (number := safe_float(item)) is not None
                    and lower <= number <= upper
                    for item in current_values
                )
            return any(
                (number := safe_float(item)) is not None
                and (number < lower or number > upper)
                for item in current_values
            )

        current_texts = [normalize_scalar(item) for item in current_values]
        raw_values = self.value if isinstance(self.value, list) else [self.value]
        expected_texts = [normalize_scalar(value) for value in raw_values]
        if self.operator in ("equals", "not_equals"):
            positive_match = any(
                current_text in expected_texts for current_text in current_texts
            )
        else:
            positive_match = any(
                expected in current_text
                for current_text in current_texts
                for expected in expected_texts
            )
        return (
            positive_match
            if self.operator in ("equals", "contains")
            else not positive_match
        )


def extract_attribute_value(
    attributes: Mapping[str, Any], path: str
) -> tuple[bool, Any]:
    """Resolve a top-level attribute or a dotted path with list wildcards."""
    if path in attributes:
        return True, attributes[path]
    if "." not in path:
        return False, None

    segments = path.split(".")
    values: list[Any] = [attributes]
    used_wildcard = False
    for segment in segments:
        next_values: list[Any] = []
        if segment == "*":
            used_wildcard = True
            for value in values:
                if isinstance(value, Sequence) and not isinstance(value, str | bytes):
                    next_values.extend(value)
        else:
            for value in values:
                if isinstance(value, Mapping) and segment in value:
                    next_values.append(value[segment])
        if not next_values:
            return False, None
        values = next_values
    return True, values if used_wildcard else values[0]


def safe_float(value: Any) -> float | None:
    """Convert to a finite float without accepting booleans."""
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except TypeError, ValueError:
        return None
    return number if math.isfinite(number) else None


def normalize_scalar(value: Any) -> str:
    """Normalize exact comparisons while keeping them predictable."""
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value).strip()


def calculate_due_at(detected_at: datetime, delay: int | float) -> datetime:
    """Add an elapsed duration without daylight-saving wall-clock errors."""
    if detected_at.tzinfo is None or detected_at.utcoffset() is None:
        raise ValueError("Alert timestamps must include a timezone")
    return (detected_at.astimezone(UTC) + timedelta(seconds=delay)).astimezone(
        detected_at.tzinfo
    )


def _parse_aware_datetime(value: Any, field: str) -> datetime:
    """Parse a timezone-aware ISO datetime from persisted storage."""
    if not isinstance(value, str):
        raise ValueError(f"Alert {field} must be an ISO datetime")
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError(f"Alert {field} must include a timezone")
    return parsed


def advance_record(record: AlertRecord, now: datetime) -> bool:
    """Advance a due pending record at the actual transition time."""
    if record.status is not AlertStatus.PENDING or now.astimezone(
        UTC
    ) < record.due_at.astimezone(UTC):
        return False
    record.status = AlertStatus.ACTIVE
    record.active_since = now
    record.visible_at = None
    return True
