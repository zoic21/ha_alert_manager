"""Notification profile validation and deterministic policy resolution."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from dataclasses import asdict, dataclass
from typing import Any

from homeassistant.components.notify import (
    ATTR_MESSAGE,
    ATTR_TITLE,
    SERVICE_SEND_MESSAGE,
)
from homeassistant.components.notify import (
    DOMAIN as NOTIFY_DOMAIN,
)
from homeassistant.core import valid_entity_id
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import slugify

from .alert_appearance import ALERT_ICONS, NOTIFICATION_ICONS
from .const import (
    DOMAIN,
    MAX_DELAY,
    MAX_NOTIFICATION_EXCEPTIONS,
    MAX_NOTIFICATION_LABELS,
    MAX_NOTIFICATION_PROFILE_NAME_LENGTH,
    MAX_NOTIFICATION_PROFILES,
    MAX_NOTIFICATION_TARGETS,
    MIN_NOTIFICATION_REMINDER_INTERVAL,
)

_POLICY_KEYS = {"notify_on_start", "notify_on_resolved", "reminder_interval"}
_PROFILE_KEYS = {
    "id",
    "name",
    "enabled",
    "targets",
    "label_ids",
    "default_policy",
    "exceptions",
}
_EXCEPTION_KEYS = {
    "selector_type",
    "selector_id",
    "selector_ids",
    "presentation",
    *_POLICY_KEYS,
}
_TEST_TITLE = "Alert Manager — Test notification"
_TEST_MESSAGE = "This confirms that the notification profile works."
_NOTIFICATION_EMOJIS = {
    "started": "🚨",
    "reminder": "🔔",
    "resolved": "✅",
    "started_resolved": "✅",
    "neutral": "\u2139\ufe0f",
}

_LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class NotificationPolicy:
    """Complete effective notification behavior for one alert and profile."""

    notify_on_start: bool
    notify_on_resolved: bool
    reminder_interval: int | None
    presentation: str = "standard"

    def as_dict(self) -> dict[str, str | bool | int | None]:
        """Return the JSON-safe policy representation."""
        return asdict(self)


class NotificationManager:
    """Own notification delivery independently from the alert state machine."""

    def __init__(
        self,
        hass: Any,
        profiles: Callable[[], list[dict[str, Any]]],
    ) -> None:
        """Initialize with a live, read-only profile provider."""
        self._hass = hass
        self._profiles = profiles
        self._entity_registry = er.async_get(hass)
        self._translations: dict[str, str] = {}

    def set_translations(self, translations: dict[str, str]) -> None:
        """Reuse the manager's already-loaded configured-language catalog."""
        self._translations = translations

    def text(self, key: str, fallback: str) -> str:
        """Return one localized delivery/runtime string."""
        return self._translations.get(
            f"component.{DOMAIN}.config_panel.notifications.{key}", fallback
        )

    async def async_test_profile(
        self, profile_id: str, *, expected_targets: list[str] | None = None
    ) -> dict[str, Any]:
        """Send a stateless test through the production delivery path."""
        profile = next(
            (item for item in self._profiles() if item.get("id") == profile_id),
            None,
        )
        if profile is None and expected_targets is None:
            raise ValueError(f"Unknown notification profile id: {profile_id}")
        # A concurrent edit can change the recipients while the test is offered.
        # Only send to configured targets, never to targets provided by a client.
        if (
            profile is None
            or not profile.get("enabled", True)
            or (expected_targets is not None and expected_targets != profile["targets"])
        ):
            raise ValueError("Notification profile changed")
        return await self.async_send(
            targets=profile["targets"],
            title=self.text("test_title", _TEST_TITLE),
            message=self.text("test_message", _TEST_MESSAGE),
            click_url="/alert-manager",
            kind="test",
        )

    async def async_send(
        self,
        *,
        targets: list[str],
        title: str,
        message: str,
        click_url: str | None = None,
        kind: str | None = None,
        alert_type: str | None = None,
    ) -> dict[str, Any]:
        """Select presentation once per batch and deliver concurrently."""
        appearance = NOTIFICATION_ICONS.get(kind or "")
        if kind == "started" and alert_type:
            appearance = ALERT_ICONS.get(alert_type, appearance)
        emoji = _NOTIFICATION_EMOJIS.get(kind or "", "")
        results = await asyncio.gather(
            *(
                self._async_send_target(
                    target,
                    title=title,
                    message=message,
                    click_url=click_url,
                    appearance=appearance,
                    emoji=emoji,
                )
                for target in targets
            )
        )
        delivered: list[str] = []
        failed: list[dict[str, str]] = []
        for target, error in zip(targets, results, strict=True):
            if error is None:
                delivered.append(target)
            else:
                failed.append({"entity_id": target, "error": error})
        return {
            "success": bool(delivered),
            "delivered_targets": delivered,
            "failed_targets": failed,
        }

    async def _async_send_target(
        self,
        target: str,
        *,
        title: str,
        message: str,
        click_url: str | None,
        appearance: tuple[str, str, str] | None,
        emoji: str,
    ) -> str | None:
        """Call one native notify entity and return a bounded known error."""
        try:
            mobile_service = (
                self._mobile_notify_service(target) if click_url or appearance else None
            )
            if mobile_service is not None:
                data: dict[str, str] = {}
                if click_url:
                    data.update(url=click_url, clickAction=click_url)
                if appearance:
                    icon, color, glyph = appearance
                    data.update(
                        notification_icon=icon,
                        color=color,
                        notification_icon_color=glyph,
                    )
                await self._hass.services.async_call(
                    NOTIFY_DOMAIN,
                    mobile_service,
                    {
                        ATTR_TITLE: title,
                        ATTR_MESSAGE: message,
                        "data": data,
                    },
                    blocking=True,
                )
                return None
            await self._hass.services.async_call(
                NOTIFY_DOMAIN,
                SERVICE_SEND_MESSAGE,
                {
                    ATTR_TITLE: f"{emoji} {title}" if emoji else title,
                    ATTR_MESSAGE: message,
                },
                blocking=True,
                target={"entity_id": target},
            )
        except HomeAssistantError as err:
            _LOGGER.warning("Notification delivery to %s failed: %s", target, err)
            return str(err)[:500]
        except Exception as err:  # Delivery must never leak into alert lifecycle tasks.
            _LOGGER.exception("Unexpected notification delivery failure to %s", target)
            return (str(err) or type(err).__name__)[:500]
        return None

    def _mobile_notify_service(self, target: str) -> str | None:
        """Resolve the Companion action from its registration, not the entity name."""
        entity = self._entity_registry.async_get(target)
        if (
            entity is None
            or entity.platform != "mobile_app"
            or not entity.config_entry_id
        ):
            return None
        entry = self._hass.config_entries.async_get_entry(entity.config_entry_id)
        if entry is None or entry.domain != "mobile_app":
            return None
        device_name = entry.data.get("device_name")
        if not isinstance(device_name, str) or not device_name.strip():
            return None
        # Same naming rule as Home Assistant's legacy notify target registration.
        service = slugify(f"mobile_app_{device_name}")
        if self._hass.services.has_service(NOTIFY_DOMAIN, service):
            return service
        return None


def validate_notification_profiles(value: Any) -> list[dict[str, Any]]:
    """Validate notification profiles while preserving their explicit order."""
    if not isinstance(value, list):
        raise ValueError("notification_profiles must be a list")
    if len(value) > MAX_NOTIFICATION_PROFILES:
        raise ValueError(
            "notification_profiles must contain at most "
            f"{MAX_NOTIFICATION_PROFILES} items"
        )

    result: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for index, raw_profile in enumerate(value):
        path = f"notification_profiles[{index}]"
        profile = _validate_profile(raw_profile, path)
        if profile["id"] in seen_ids:
            raise ValueError(f"Duplicate notification profile id: {profile['id']}")
        seen_ids.add(profile["id"])
        result.append(profile)
    return result


def profile_matches_labels(
    profile: dict[str, Any], label_ids: set[str] | frozenset[str]
) -> bool:
    """Return whether a profile's optional label filter accepts an alert."""
    configured = profile["label_ids"]
    return not configured or any(label_id in label_ids for label_id in configured)


def matching_notification_policy(
    profile: dict[str, Any], *, label_ids: set[str] | frozenset[str]
) -> NotificationPolicy | None:
    """Resolve routing for an enabled profile accepting the alert labels."""
    if not profile.get("enabled") or not profile_matches_labels(profile, label_ids):
        return None
    return resolve_notification_policy(profile, label_ids=label_ids)


def resolve_notification_policy(
    profile: dict[str, Any],
    *,
    label_ids: set[str] | frozenset[str],
) -> NotificationPolicy:
    """Apply the first matching label exception over the profile defaults."""
    effective = dict(profile["default_policy"])
    for exception in profile["exceptions"]:
        if all(label_id in label_ids for label_id in exception["selector_ids"]):
            effective.update(
                {
                    key: exception[key]
                    for key in (*_POLICY_KEYS, "presentation")
                    if key in exception
                }
            )
            break
    return NotificationPolicy(**effective)


def _validate_profile(value: Any, path: str) -> dict[str, Any]:
    """Normalize one complete notification profile."""
    if not isinstance(value, dict):
        raise ValueError(f"{path} must be an object")
    _reject_unknown(value, _PROFILE_KEYS, path)

    profile_id = _non_empty_string(value.get("id"), f"{path}.id", maximum=64)
    name = _non_empty_string(
        value.get("name"),
        f"{path}.name",
        maximum=MAX_NOTIFICATION_PROFILE_NAME_LENGTH,
    )
    enabled = value.get("enabled", True)
    if not isinstance(enabled, bool):
        raise ValueError(f"{path}.enabled must be a boolean")

    targets = _validate_notify_targets(value.get("targets"), f"{path}.targets")

    label_ids = _validate_string_list(
        value.get("label_ids", []),
        f"{path}.label_ids",
        maximum=MAX_NOTIFICATION_LABELS,
    )
    default_policy = _validate_policy(
        value.get("default_policy"), f"{path}.default_policy", partial=False
    )
    raw_exceptions = value.get("exceptions", [])
    if not isinstance(raw_exceptions, list):
        raise ValueError(f"{path}.exceptions must be a list")
    if len(raw_exceptions) > MAX_NOTIFICATION_EXCEPTIONS:
        raise ValueError(
            f"{path}.exceptions must contain at most "
            f"{MAX_NOTIFICATION_EXCEPTIONS} items"
        )
    exceptions = [
        _validate_exception(item, f"{path}.exceptions[{index}]")
        for index, item in enumerate(raw_exceptions)
    ]
    seen_selectors: set[frozenset[str]] = set()
    for exception in exceptions:
        selector_ids = frozenset(exception["selector_ids"])
        if selector_ids in seen_selectors:
            raise ValueError(
                f"{path}.exceptions contains duplicate selector: "
                f"label:{', '.join(sorted(selector_ids))}"
            )
        seen_selectors.add(selector_ids)

    return {
        "id": profile_id,
        "name": name,
        "enabled": enabled,
        "targets": targets,
        "label_ids": label_ids,
        "default_policy": default_policy,
        "exceptions": exceptions,
    }


def _validate_exception(value: Any, path: str) -> dict[str, Any]:
    """Normalize one partial policy override."""
    if not isinstance(value, dict):
        raise ValueError(f"{path} must be an object")
    _reject_unknown(value, _EXCEPTION_KEYS, path)
    selector_type = value.get("selector_type")
    if selector_type != "label":
        raise ValueError(f"{path}.selector_type is invalid")
    if "selector_ids" in value and "selector_id" in value:
        raise ValueError(f"{path} cannot mix selector_id and selector_ids")
    # Normalize existing stored/YAML exceptions at the validation boundary.
    raw_ids = value.get("selector_ids", [value.get("selector_id")])
    selector_ids = _validate_string_list(
        raw_ids, f"{path}.selector_ids", maximum=MAX_NOTIFICATION_LABELS
    )
    if not selector_ids:
        raise ValueError(f"{path}.selector_ids must contain at least one label")
    policy = _validate_policy(value, path, partial=True)
    if not policy:
        raise ValueError(f"{path} must override at least one policy field")
    return {
        "selector_type": selector_type,
        "selector_ids": selector_ids,
        **policy,
    }


def _validate_policy(value: Any, path: str, *, partial: bool) -> dict[str, Any]:
    """Normalize a complete policy or a partial inherited override."""
    if not isinstance(value, dict):
        raise ValueError(f"{path} must be an object")
    allowed = _EXCEPTION_KEYS if partial else _POLICY_KEYS
    _reject_unknown(value, allowed, path)
    if not partial and (missing := _POLICY_KEYS - value.keys()):
        raise ValueError(f"Missing {path} field: {sorted(missing)[0]}")

    result: dict[str, Any] = {}
    if partial and "presentation" in value:
        if value["presentation"] not in ("standard", "neutral"):
            raise ValueError(f"{path}.presentation must be standard or neutral")
        result["presentation"] = value["presentation"]
    for key in ("notify_on_start", "notify_on_resolved"):
        if key not in value:
            continue
        if not isinstance(value[key], bool):
            raise ValueError(f"{path}.{key} must be a boolean")
        result[key] = value[key]
    if "reminder_interval" in value:
        reminder = value["reminder_interval"]
        if reminder is not None and (
            isinstance(reminder, bool)
            or not isinstance(reminder, int)
            or not MIN_NOTIFICATION_REMINDER_INTERVAL <= reminder <= MAX_DELAY
        ):
            raise ValueError(
                f"{path}.reminder_interval must be null or an integer between "
                f"{MIN_NOTIFICATION_REMINDER_INTERVAL} and {MAX_DELAY} seconds"
            )
        result["reminder_interval"] = reminder
    return result


def _validate_notify_targets(value: Any, path: str) -> list[str]:
    """Validate a bounded ordered list of native notify entity ids."""
    targets = _validate_string_list(value, path, maximum=MAX_NOTIFICATION_TARGETS)
    if not targets:
        raise ValueError(f"{path} must contain at least one notify entity")
    for entity_id in targets:
        if not valid_entity_id(entity_id) or not entity_id.startswith("notify."):
            raise ValueError(f"{path} contains an invalid notify entity id")
    return targets


def _validate_string_list(value: Any, path: str, *, maximum: int) -> list[str]:
    """Validate, trim and deduplicate an ordered list of identifiers."""
    if not isinstance(value, list):
        raise ValueError(f"{path} must be a list")
    if len(value) > maximum:
        raise ValueError(f"{path} must contain at most {maximum} items")
    result: list[str] = []
    seen: set[str] = set()
    for item in value:
        normalized = _non_empty_string(item, path, maximum=255)
        if normalized not in seen:
            seen.add(normalized)
            result.append(normalized)
    return result


def _non_empty_string(value: Any, path: str, *, maximum: int) -> str:
    """Return one trimmed bounded string identifier."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{path} must be a non-empty string")
    normalized = value.strip()
    if len(normalized) > maximum:
        raise ValueError(f"{path} must contain at most {maximum} characters")
    return normalized


def _reject_unknown(value: dict[Any, Any], allowed: set[str], path: str) -> None:
    """Reject unknown and non-string configuration keys."""
    invalid = [key for key in value if not isinstance(key, str)]
    if invalid:
        raise ValueError(f"{path} field names must be strings")
    if unknown := set(value) - allowed:
        raise ValueError(f"Unknown {path} field: {sorted(unknown)[0]}")
