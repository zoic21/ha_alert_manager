"""Unavailable entity automatic pack."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant, State

from ..const import CATEGORY_UNAVAILABLE
from .base import AutomaticPack, PackConfigField, PackMatch, configuration_fields


@dataclass(slots=True)
class _Device:
    """Monitored states on one device, including only current HA states."""

    total: int = 0
    unavailable: set[str] = field(default_factory=set)

    def meets(self, threshold: int) -> bool:
        return (
            bool(self.total) and len(self.unavailable) * 100 >= self.total * threshold
        )


class DeviceThreshold:
    """Index monitored entities only while the pack's device filter is enabled."""

    def __init__(self, threshold: int) -> None:
        self._threshold = threshold
        self._membership: dict[str, str] = {}
        self._devices: dict[str, _Device] = {}

    @classmethod
    def from_settings(cls, settings: dict[str, Any]) -> DeviceThreshold | None:
        """Allocate an index only while device-level filtering is active."""
        if settings["enabled"] and settings["device_threshold"]:
            return cls(settings["device_threshold"])
        return None

    def allows(self, entity_id: str) -> bool:
        """Entities without a device keep their individual trigger."""
        device_id = self._membership.get(entity_id)
        return device_id is None or self._devices[device_id].meets(self._threshold)

    def update(
        self,
        entity_id: str,
        device_id: str | None,
        offline: bool,
        targets: set[str] | None = None,
    ) -> None:
        """Update both sides of a move and wake peers only on a threshold crossing."""
        previous = self._membership.get(entity_id)
        if previous == device_id:
            if device_id is None or (
                (entity_id in self._devices[device_id].unavailable) == offline
            ):
                return
        elif device_id is None:
            del self._membership[entity_id]
        else:
            self._membership[entity_id] = device_id
            if device_id not in self._devices:
                self._devices[device_id] = _Device()
        for key in {previous, device_id}:
            if key is None:
                continue
            device = self._devices[key]
            before = device.meets(self._threshold)
            if previous != device_id:
                device.total += 1 if key == device_id else -1
            if key == device_id and offline:
                device.unavailable.add(entity_id)
            else:
                device.unavailable.discard(entity_id)
            if not device.total:
                del self._devices[key]
            elif targets is not None and before != device.meets(self._threshold):
                targets.update(device.unavailable)


def _applies(_hass: HomeAssistant, _state: State) -> bool:
    """Monitor every eligible Home Assistant entity."""
    return True


def _should_evaluate(
    _hass: HomeAssistant,
    _old_state: State | None,
    new_state: State,
    _config: dict[str, Any],
) -> bool:
    """Evaluate applicable entities only when they become unavailable."""
    return new_state.state == STATE_UNAVAILABLE


def _evaluate(
    _hass: HomeAssistant, state: State, _config: dict[str, Any]
) -> PackMatch | None:
    """Match only unavailable; any other state, including unknown, ends the outage."""
    if state.state != STATE_UNAVAILABLE:
        return None
    return PackMatch(
        condition_key="automatic.unavailable",
    )


PACK = AutomaticPack(
    config_fields=(
        PackConfigField(
            "device_threshold", "number", "device_threshold", 0, 0, 100, 1, "%"
        ),
        *configuration_fields(),
    ),
    order=0,
    id=CATEGORY_UNAVAILABLE,
    translation_key="unavailable",
    prerequisites=(),
    applies=_applies,
    evaluate=_evaluate,
    should_evaluate=_should_evaluate,
)
