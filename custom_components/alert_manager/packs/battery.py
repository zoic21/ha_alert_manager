"""Low battery automatic pack."""

from __future__ import annotations

import math
from collections.abc import Callable
from typing import Any

from homeassistant.const import (
    ATTR_DEVICE_CLASS,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er

from ..const import (
    CATEGORY_BATTERY,
    DEFAULT_BATTERY_HYSTERESIS,
    DEFAULT_BATTERY_THRESHOLD,
    MAX_THRESHOLD,
    MIN_THRESHOLD,
)
from ..models import safe_float
from .base import (
    AutomaticPack,
    PackConfigField,
    PackMatch,
    PackNeutral,
    configuration_fields,
)


def _applies(_hass: HomeAssistant, state: State) -> bool:
    """Return whether the state is a battery sensor."""
    return (
        state.entity_id.startswith(("sensor.", "binary_sensor."))
        and state.attributes.get(ATTR_DEVICE_CLASS) == "battery"
    )


_STORAGE_METERS = (
    "battery_power",
    "battery_energy",
    "battery_charge_power",
    "battery_discharge_power",
    "battery_charge_energy",
    "battery_discharge_energy",
)
_STORAGE_SUFFIXES = tuple(
    prefix + key for key in _STORAGE_METERS for prefix in (".", "_")
)


def _storage_meter(
    entity_id: str, device_class: str | None, entry: er.RegistryEntry | None
) -> bool:
    """Require a stored-energy sensor or an explicit battery meter."""
    if device_class == "energy_storage":
        return True
    if device_class not in ("energy", "power"):
        return False
    key = getattr(entry, "translation_key", None)
    return key in _STORAGE_METERS or entity_id.endswith(_STORAGE_SUFFIXES)


def device_signal(
    entity_id: str, state: State | None, entry: er.RegistryEntry | None = None
) -> bool:
    """Identify sources that can change another battery's eligibility."""
    if entity_id.startswith(("vacuum.", "lawn_mower.")):
        return True
    if not entity_id.startswith(("sensor.", "binary_sensor.")):
        return False
    device_class = state.attributes.get(ATTR_DEVICE_CLASS) if state else None
    if entry and not device_class:
        device_class = entry.device_class or entry.original_device_class
    return device_class in ("battery", "battery_charging") or _storage_meter(
        entity_id, device_class, entry
    )


def affects_peers(entity_id: str, old: State | None, new: State | None) -> bool:
    """Normal percentage changes never need to wake up sibling sensors."""
    if not isinstance(old, State) or not isinstance(new, State):
        state = new if isinstance(new, State) else old
        return isinstance(state, State) and device_signal(entity_id, state)
    if old.attributes.get(ATTR_DEVICE_CLASS) != new.attributes.get(ATTR_DEVICE_CLASS):
        return device_signal(entity_id, old) or device_signal(entity_id, new)
    return (
        entity_id.startswith("sensor.")
        and new.attributes.get(ATTR_DEVICE_CLASS) == "battery"
        and (safe_float(old.state) is None) != (safe_float(new.state) is None)
    )


def _device_class(hass: HomeAssistant, entry: er.RegistryEntry) -> str | None:
    """Use registry metadata even for disabled charging and storage sensors."""
    if device_class := entry.device_class or entry.original_device_class:
        return device_class
    state = hass.states.get(entry.entity_id)
    return state.attributes.get(ATTR_DEVICE_CLASS) if state else None


def related_batteries(hass: HomeAssistant, device_id: str) -> set[str]:
    """Look up only this device's battery sensors using HA's registry index."""
    return {
        item.entity_id
        for item in er.async_entries_for_device(er.async_get(hass), device_id)
        if _device_class(hass, item) == "battery"
    }


def excluded(
    hass: HomeAssistant,
    entity_id: str,
    config: dict[str, Any],
    level_monitored: Callable[[str], bool],
) -> bool:
    """Prefer a monitored level on this device. Other exclusions are opt-in."""
    binary = entity_id.startswith("binary_sensor.")
    rechargeable = config.get("exclude_rechargeable")
    storage = config.get("exclude_home_batteries")
    if not (binary or rechargeable or storage):
        return False
    registry = er.async_get(hass)
    entry = registry.async_get(entity_id)
    if entry is None:
        return False
    if rechargeable and entry.platform == "mobile_app":
        return True
    if not entry.device_id:
        return False
    for item in er.async_entries_for_device(
        registry, entry.device_id, include_disabled_entities=True
    ):
        other = item.entity_id
        if other == entity_id:
            continue
        if rechargeable and other.startswith(("vacuum.", "lawn_mower.")):
            return True
        device_class = _device_class(hass, item)
        if rechargeable and (
            (other.startswith("binary_sensor.") and device_class == "battery_charging")
            or (device_class == "battery" and item.platform == "mobile_app")
        ):
            return True
        if not other.startswith("sensor."):
            continue
        if storage and _storage_meter(other, device_class, item):
            return True
        if binary and device_class == "battery" and level_monitored(other):
            return True
    return False


def _should_evaluate(
    _hass: HomeAssistant,
    _old_state: State | None,
    new_state: State,
    _config: dict[str, Any],
) -> bool:
    """Evaluate applicable battery states except unavailable."""
    return new_state.state != STATE_UNAVAILABLE


def evaluate(
    hass: HomeAssistant,
    state: State,
    config: dict[str, Any],
    *,
    active: bool = False,
) -> PackMatch | PackNeutral | None:
    """Apply the recovery margin only after a numeric alert has activated."""
    if state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        return PackNeutral()
    if not _applies(hass, state):
        return None
    if state.entity_id.startswith("binary_sensor."):
        if state.state == STATE_ON:
            return PackMatch(condition_key="automatic.battery_low", value=state.state)
        return None if state.state == STATE_OFF else PackNeutral()
    value = safe_float(state.state)
    threshold = config.get("threshold", DEFAULT_BATTERY_THRESHOLD)
    if value is None:
        return None
    if value > threshold:
        if not active:
            return None
        recovery = min(100, threshold + config.get("hysteresis", 0))
        # Decimal thresholds can round up by one float step (14.9 + 0.3).
        if value >= recovery or math.isclose(value, recovery, rel_tol=1e-15):
            return None
    return PackMatch(
        condition_key="automatic.battery",
        condition_params={"threshold": f"{threshold:g}"},
        value=value,
    )


PACK = AutomaticPack(
    target_filter={"domain": ["sensor", "binary_sensor"], "device_class": "battery"},
    order=3,
    id=CATEGORY_BATTERY,
    translation_key="battery",
    prerequisites=(),
    applies=_applies,
    evaluate=evaluate,
    should_evaluate=_should_evaluate,
    config_fields=(
        PackConfigField(
            "exclude_rechargeable", "boolean", "exclude_rechargeable", False
        ),
        PackConfigField(
            "exclude_home_batteries", "boolean", "exclude_home_batteries", False
        ),
        *configuration_fields(
            PackConfigField(
                id="threshold",
                type="number",
                translation_key="threshold",
                default=DEFAULT_BATTERY_THRESHOLD,
                minimum=MIN_THRESHOLD,
                maximum=MAX_THRESHOLD,
                unit="%",
                entity_domains=("sensor",),
            ),
            PackConfigField(
                id="hysteresis",
                type="number",
                translation_key="hysteresis",
                default=DEFAULT_BATTERY_HYSTERESIS,
                minimum=0,
                maximum=100,
                entity_domains=("sensor",),
            ),
        ),
    ),
)
