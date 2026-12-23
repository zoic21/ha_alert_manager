"""Low-battery source selection and device-level exclusions."""

import asyncio
from datetime import timedelta
from unittest.mock import Mock

import pytest
from homeassistant.core import Event
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.alert_manager.const import EVENT_ALERT_RESOLVED
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.models import AlertStatus
from custom_components.alert_manager.yaml_io import dump_config_yaml, parse_config_yaml

BINARY = "binary_sensor.door_battery"
LEVEL = "sensor.door_battery"
ATTRIBUTES = {"device_class": "battery"}
BINARY_KEY = f"battery:{BINARY}"
LEVEL_KEY = f"battery:{LEVEL}"


async def _start(hass, entry, delay=0, **settings):
    manager = AlertManager(hass, entry)
    await manager.async_setup()
    await manager.async_update_config(
        {"automatic": {"battery": {"enabled": True, "delay": delay, **settings}}}
    )
    return manager


async def _change(manager, entity_id, value):
    states = manager.hass.states
    old = states.get(entity_id)
    if value is None:
        states.data.pop(entity_id)
        new = None
    else:
        new = states.set(entity_id, value, ATTRIBUTES)
    manager._state_changed(
        Event({"entity_id": entity_id, "old_state": old, "new_state": new})
    )
    await asyncio.sleep(0)
    await asyncio.sleep(0)


def test_battery_hysteresis_does_not_extend_pending_delay(hass, entry):
    """The level must stay at or below the threshold during the delay."""

    async def scenario():
        manager = await _start(hass, entry, delay=90)
        await _change(manager, LEVEL, "15")
        assert manager.records[LEVEL_KEY].status is AlertStatus.PENDING
        await _change(manager, LEVEL, "16")
        assert LEVEL_KEY not in manager.records and LEVEL_KEY not in manager._timers
        assert not manager.history

    asyncio.run(scenario())


@pytest.mark.parametrize(
    ("threshold", "margin", "override", "held", "recovery"),
    [
        (15, 3, {}, "17.9", "18"),
        (15, 3, {"hysteresis": 0}, "15", "15.1"),
        (98, 5, {}, "99.9", "100"),
        (14.9, 0.3, {}, "15.1", "15.2"),
    ],
)
def test_battery_hysteresis_recovery_boundary(
    hass, entry, registry_entry, threshold, margin, override, held, recovery
):
    async def scenario():
        device = "a" * 32
        registry_entry(hass, LEVEL, device_id=device)
        manager = await _start(
            hass,
            entry,
            device_overrides={device: {"threshold": threshold, "hysteresis": margin}},
            entity_overrides={LEVEL: override},
        )
        await _change(manager, LEVEL, str(threshold))
        record = manager.records[LEVEL_KEY]
        await _change(manager, LEVEL, held)
        assert manager.records[LEVEL_KEY] is record
        await _change(manager, LEVEL, recovery)
        assert LEVEL_KEY not in manager.records

    asyncio.run(scenario())


def test_binary_on_and_off_ignore_numeric_threshold_and_survive_gaps(hass, entry):
    async def scenario():
        hass.states.set(BINARY, "off", ATTRIBUTES)
        manager = await _start(hass, entry, threshold=1)
        assert not manager.records
        await _change(manager, BINARY, "on")
        record = manager.records[BINARY_KEY]
        assert record.status is AlertStatus.ACTIVE
        assert record.details.condition_key == "automatic.battery_low"
        for state in ("unknown", "unavailable", "on"):
            await _change(manager, BINARY, state)
            assert manager.records[BINARY_KEY] is record
        await _change(manager, BINARY, "off")
        assert BINARY_KEY not in manager.records
        assert sum(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired) == 1

    asyncio.run(scenario())


def test_prefer_percentage_and_react_to_changes_only_on_same_device(
    hass, entry, registry_entry, monkeypatch
):
    async def scenario():
        for entity_id in (BINARY, LEVEL):
            registry_entry(hass, entity_id, device_id="a" * 32)
        other = "binary_sensor.other"
        registry_entry(hass, other, device_id="b" * 32)
        hass.states.set(other, "on", ATTRIBUTES)
        hass.states.set(BINARY, "on", ATTRIBUTES)
        manager = await _start(hass, entry)
        assert BINARY_KEY in manager.records
        monkeypatch.setattr(hass.states, "async_all", Mock(side_effect=AssertionError))
        await _change(manager, LEVEL, "70")
        assert BINARY_KEY not in manager.records
        assert f"battery:{other}" in manager.records
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)
        with monkeypatch.context() as patch:
            # Ordinary readings must not scan the device, even below threshold.
            patch.setattr(
                er, "async_entries_for_device", Mock(side_effect=AssertionError)
            )
            await _change(manager, LEVEL, "14")
            assert LEVEL_KEY in manager.records and BINARY_KEY not in manager.records
        await _change(manager, LEVEL, "unknown")
        assert LEVEL_KEY in manager.records and BINARY_KEY not in manager.records
        await _change(manager, LEVEL, "90")
        await _change(manager, LEVEL, "unavailable")
        assert LEVEL_KEY not in manager.records and BINARY_KEY in manager.records
        await _change(manager, LEVEL, "90")
        assert BINARY_KEY not in manager.records
        await _change(manager, LEVEL, None)
        assert BINARY_KEY in manager.records

    asyncio.run(scenario())


@pytest.mark.parametrize("reason", ["disabled", "label", "exception"])
def test_unmonitored_level_does_not_hide_binary_sensor(
    hass, entry, registry_entry, reason
):
    async def scenario():
        registry_entry(hass, BINARY, device_id="a" * 32)
        registry_entry(
            hass,
            LEVEL,
            device_id="a" * 32,
            labels={"ignore"} if reason == "label" else set(),
            disabled_by="user" if reason == "disabled" else None,
        )
        hass.states.set(LEVEL, "4", ATTRIBUTES)
        hass.states.set(BINARY, "on", ATTRIBUTES)
        manager = await _start(
            hass,
            entry,
            entity_overrides={LEVEL: {"enabled": False}}
            if reason == "exception"
            else {},
        )
        if reason == "label":
            await manager.async_update_config({"excluded_labels": ["ignore"]})
        assert BINARY_KEY in manager.records and LEVEL_KEY not in manager.records

    asyncio.run(scenario())


@pytest.mark.parametrize(
    ("signal", "device_class", "option"),
    [
        ("binary_sensor.charging", "battery_charging", "exclude_rechargeable"),
        ("vacuum.robot", None, "exclude_rechargeable"),
        ("lawn_mower.yard", None, "exclude_rechargeable"),
        ("sensor.storage", "energy_storage", "exclude_home_batteries"),
        ("sensor.inverter_battery_power", "power", "exclude_home_batteries"),
        (None, None, "exclude_rechargeable"),
    ],
)
def test_exclusions_are_opt_in_and_apply_to_the_device_only(
    hass, entry, registry_entry, signal, device_class, option
):
    async def scenario():
        registry_entry(
            hass, LEVEL, device_id="a" * 32, platform="test" if signal else "mobile_app"
        )
        if signal:
            item = registry_entry(hass, signal, device_id="a" * 32, disabled_by="user")
            item.original_device_class = device_class
        registry_entry(hass, BINARY, device_id="b" * 32)
        hass.states.set(LEVEL, "5", ATTRIBUTES)
        hass.states.set(BINARY, "on", ATTRIBUTES)
        manager = await _start(hass, entry)
        assert LEVEL_KEY in manager.records and BINARY_KEY in manager.records
        await manager.async_update_config({"automatic": {"battery": {option: True}}})
        assert LEVEL_KEY not in manager.records and BINARY_KEY in manager.records
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)
        assert (
            parse_config_yaml(dump_config_yaml(manager.config))["automatic"]["battery"][
                option
            ]
            is True
        )

    asyncio.run(scenario())


def test_binary_recovery_then_low_in_one_batch_restarts_delay(hass, entry, set_now):
    async def scenario():
        old = hass.states.set(BINARY, "on", ATTRIBUTES)
        manager = await _start(hass, entry, delay=90)
        set_now(dt_util.now() + timedelta(seconds=85))
        for value in ("off", "on"):
            current = hass.states.set(BINARY, value, ATTRIBUTES)
            manager._state_changed(
                Event({"entity_id": BINARY, "old_state": old, "new_state": current})
            )
            old = current
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert manager.records[BINARY_KEY].detected_at == dt_util.now()
        assert manager.records[BINARY_KEY].due_at == dt_util.now() + timedelta(
            seconds=90
        )
        assert not manager.history

    asyncio.run(scenario())


def test_registry_move_rechecks_both_devices(hass, entry, registry_entry, monkeypatch):
    async def scenario():
        other = "binary_sensor.other"
        registry_entry(hass, BINARY, device_id="a" * 32)
        registry_entry(hass, other, device_id="b" * 32)
        level = registry_entry(hass, LEVEL, device_id="a" * 32)
        hass.states.set(BINARY, "on", ATTRIBUTES)
        hass.states.set(other, "on", ATTRIBUTES)
        hass.states.set(LEVEL, "80", ATTRIBUTES)
        manager = await _start(hass, entry)
        assert set(manager.records) == {f"battery:{other}"}
        monkeypatch.setattr(hass.states, "async_all", Mock(side_effect=AssertionError))
        level.device_id = "b" * 32
        manager._registry_changed(Event({"action": "update", "entity_id": LEVEL}))
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert set(manager.records) == {BINARY_KEY}

    asyncio.run(scenario())


def test_generic_power_meter_is_not_home_storage(hass, entry, registry_entry):
    async def scenario():
        registry_entry(hass, BINARY, device_id="a" * 32)
        meter = registry_entry(hass, "sensor.meter_power", device_id="a" * 32)
        meter.original_device_class = "power"
        hass.states.set(BINARY, "on", ATTRIBUTES)
        manager = await _start(hass, entry, exclude_home_batteries=True)
        assert BINARY_KEY in manager.records

    asyncio.run(scenario())
