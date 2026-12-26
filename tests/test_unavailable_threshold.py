"""Device-wide trigger threshold for individual unavailable alerts."""

import asyncio
from datetime import timedelta
from unittest.mock import Mock

import pytest
from homeassistant.core import Event
from homeassistant.util import dt as dt_util
from test_manager import fire_startup_reconciliation

from custom_components.alert_manager.const import EVENT_ALERT_STARTED
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.models import AlertStatus
from custom_components.alert_manager.validation import validate_config
from custom_components.alert_manager.yaml_io import (
    dump_config_yaml,
    parse_config_yaml,
    parse_configuration_field_yaml,
)

DEVICE = "a" * 32
A, B, C, D = ("sensor.a", "sensor.b", "sensor.c", "sensor.d")
KEY_A, KEY_B = (f"unavailable:{A}", f"unavailable:{B}")


def _device(hass, registry_entry, *entities, device_id=DEVICE):
    for entity_id in entities:
        registry_entry(hass, entity_id, device_id=device_id)
        hass.states.set(entity_id, "ok")


async def _start(hass, entry, threshold=50, delay=0, **settings):
    manager = AlertManager(hass, entry)
    await manager.async_setup()
    await manager.async_update_config(
        {
            "automatic": {
                "unavailable": {
                    "delay": delay,
                    "device_threshold": threshold,
                    **settings,
                }
            },
            "excluded_labels": ["ignore"],
        }
    )
    return manager


def _change(manager, entity_id, value):
    states = manager.hass.states
    old = states.get(entity_id)
    if value is None:
        states.data.pop(entity_id)
        new = None
    else:
        new = states.set(entity_id, value)
    manager._state_changed(
        Event({"entity_id": entity_id, "old_state": old, "new_state": new})
    )


async def _flush():
    await asyncio.sleep(0)
    await asyncio.sleep(0)


def test_trigger_only_and_acknowledgement_survive_restart(hass, entry, registry_entry):
    async def scenario():
        _device(hass, registry_entry, A, B, C, D)
        manager = await _start(hass, entry)
        _change(manager, A, "unavailable")
        await _flush()
        assert not manager.records and not manager._timers
        _change(manager, B, "unavailable")
        await _flush()
        assert set(manager.records) == {KEY_A, KEY_B}
        await manager.async_acknowledge(KEY_A, "Admin")
        original = manager.records[KEY_A]
        _change(manager, B, "unknown")
        await _flush()
        assert set(manager.records) == {KEY_A}
        assert manager.records[KEY_A] is original
        await manager.async_update_config(
            {"automatic": {"unavailable": {"device_threshold": 100}}}
        )
        await manager.async_unload()
        restarted = AlertManager(hass, entry)
        await restarted.async_setup()
        fire_startup_reconciliation(hass)
        await _flush()
        record = restarted.records[KEY_A]
        assert record.active_since == original.active_since
        assert record.acknowledged_by == "Admin"
        _change(restarted, B, "unavailable")
        await _flush()
        assert set(restarted.records) == {KEY_A}
        assert sum(name == EVENT_ALERT_STARTED for name, _ in hass.bus.fired) == 2
        _change(restarted, A, "ok")
        await _flush()
        assert not restarted.records
        assert {item.id for item in restarted.history} == {KEY_A, KEY_B}
        await restarted.async_unload()

    asyncio.run(scenario())


def test_delay_starts_at_crossing_and_requires_continuity(
    hass, entry, registry_entry, set_now
):
    async def scenario():
        _device(hass, registry_entry, A, B, C, D)
        manager = await _start(hass, entry, delay=60)
        _change(manager, A, "unavailable")
        await _flush()
        set_now(dt_util.now() + timedelta(minutes=10))
        _change(manager, B, "unavailable")
        await _flush()
        assert set(manager.records) == {KEY_A, KEY_B}
        for record in manager.records.values():
            assert record.status is AlertStatus.PENDING
            assert record.detected_at == dt_util.now()
        set_now(dt_util.now() + timedelta(seconds=59))
        _change(manager, B, "ok")
        _change(manager, B, "unavailable")
        await _flush()
        for key in (KEY_A, KEY_B):
            assert manager.records[key].due_at == dt_util.now() + timedelta(seconds=60)
        _change(manager, B, "ok")
        await _flush()
        assert not manager.records and not manager._timers and not manager.history
        _change(manager, B, "unavailable")
        await _flush()
        set_now(dt_util.now() + timedelta(seconds=60))
        for key in (KEY_A, KEY_B):
            manager._timer_due(key)
        await _flush()
        assert all(
            manager.records[key].status is AlertStatus.ACTIVE for key in (KEY_A, KEY_B)
        )
        _change(manager, A, "ok")
        await _flush()
        assert set(manager.records) == {KEY_B}
        assert manager.records[KEY_B].status is AlertStatus.ACTIVE

    asyncio.run(scenario())


def test_restored_pending_cannot_activate_below_threshold(
    hass, entry, registry_entry, set_now
):
    async def scenario():
        _device(hass, registry_entry, A, B)
        manager = await _start(hass, entry, threshold=100, delay=900)
        _change(manager, A, "unavailable")
        _change(manager, B, "unavailable")
        await _flush()
        set_now(dt_util.now() + timedelta(minutes=6))
        await manager.async_unload()
        assert KEY_A in hass.stores["alert_manager"]["alerts"]
        set_now(dt_util.now() + timedelta(minutes=10))
        hass.states.set(B, "ok")
        restarted = AlertManager(hass, entry)
        await restarted.async_setup()
        fire_startup_reconciliation(hass)
        await _flush()
        assert not restarted.records and not restarted.history
        assert not any(name == EVENT_ALERT_STARTED for name, _ in hass.bus.fired)
        await restarted.async_unload()

    asyncio.run(scenario())


def test_only_crossings_wake_unavailable_peers(hass, entry, registry_entry):
    async def scenario():
        _device(hass, registry_entry, A, B, C, D)
        manager = await _start(hass, entry, delay=90)
        _change(manager, A, "unavailable")
        await _flush()
        _change(manager, D, "20")
        assert not manager._queued_evaluation_entities
        _change(manager, B, "unavailable")
        assert manager._queued_evaluation_entities == {A, B}
        await _flush()
        original = manager.records[KEY_A]
        _change(manager, C, "unavailable")
        assert manager._queued_evaluation_entities == {C}
        await _flush()
        _change(manager, B, "ok")
        _change(manager, B, "unavailable")
        await _flush()
        assert manager.records[KEY_A] is original

    asyncio.run(scenario())


def test_counts_only_monitored_states_on_the_same_device(
    hass, entry, registry_entry, monkeypatch
):
    async def scenario():
        _device(hass, registry_entry, A, B, C, D)
        _device(hass, registry_entry, "sensor.other", device_id="b" * 32)
        registry_entry(hass, "sensor.missing", device_id=DEVICE)
        registry_entry(hass, "sensor.disabled", device_id=DEVICE, disabled_by="user")
        hass.states.set("sensor.disabled", "ok")
        hass.entity_registry.async_get(C).labels = {"ignore"}
        hass.states.set(B, "unknown")
        manager = await _start(
            hass, entry, threshold=100, entity_overrides={D: {"enabled": False}}
        )
        monkeypatch.setattr(hass.states, "async_all", Mock(side_effect=AssertionError))
        for target in (A, C, D, "sensor.free"):
            _change(manager, target, "unavailable")
        await _flush()
        assert set(manager.records) == {"unavailable:sensor.free"}
        _change(manager, B, "unavailable")
        await _flush()
        assert set(manager.records) == {KEY_A, KEY_B, "unavailable:sensor.free"}

    asyncio.run(scenario())


def test_state_presence_and_device_move_recheck_pending_peers(
    hass, entry, registry_entry, monkeypatch
):
    async def scenario():
        _device(hass, registry_entry, A, C)
        _device(hass, registry_entry, B, device_id="b" * 32)
        manager = await _start(hass, entry, threshold=100, delay=60)
        monkeypatch.setattr(hass.states, "async_all", Mock(side_effect=AssertionError))
        for target in (A, B):
            _change(manager, target, "unavailable")
        await _flush()
        assert set(manager.records) == {KEY_B}
        hass.entity_registry.async_get(C).device_id = "b" * 32
        manager._registry_changed(Event({"action": "update", "entity_id": C}))
        await _flush()
        assert set(manager.records) == {KEY_A}
        _change(manager, C, None)
        await _flush()
        assert set(manager.records) == {KEY_A, KEY_B}
        _change(manager, C, "ok")
        await _flush()
        assert set(manager.records) == {KEY_A}
        assert KEY_B not in manager._timers and not manager.history

    asyncio.run(scenario())


def test_threshold_rounding_pause_and_individual_delays(hass, entry, registry_entry):
    async def scenario():
        _device(hass, registry_entry, A, B, C)
        manager = await _start(
            hass, entry, threshold=67, delay=60, entity_overrides={A: {"delay": 0}}
        )
        _change(manager, A, "unavailable")
        _change(manager, B, "unavailable")
        await _flush()
        assert not manager.records
        await manager.async_set_monitoring(False)
        hass.states.set(C, "unavailable")
        await manager.async_set_monitoring(True)
        assert manager.records[KEY_A].status is AlertStatus.ACTIVE
        assert manager.records[KEY_B].status is AlertStatus.PENDING
        _change(manager, C, "ok")
        await _flush()
        assert set(manager.records) == {KEY_A}
        await manager.async_update_config(
            {"automatic": {"unavailable": {"device_threshold": 0}}}
        )
        assert manager.records[KEY_B].status is AlertStatus.PENDING
        assert manager._unavailable_threshold is None

    asyncio.run(scenario())


def test_threshold_global_only_and_compatible_with_old_yaml():
    old = parse_configuration_field_yaml("pack: {delay: 10}", "pack", "unavailable")
    assert old["device_threshold"] == 0
    setting = {"device_threshold": 50}
    config = validate_config({"automatic": {"unavailable": setting}})
    assert parse_config_yaml(dump_config_yaml(config)) == config
    for target, key in (("entity", A), ("device", DEVICE)):
        invalid = {f"{target}_overrides": {key: setting}}
        with pytest.raises(ValueError, match="device_threshold"):
            validate_config({"automatic": {"unavailable": invalid}})


@pytest.mark.parametrize("value", [-1, 101, 2.5, True, float("nan")])
def test_threshold_validation(value):
    with pytest.raises(ValueError, match="device_threshold"):
        validate_config({"automatic": {"unavailable": {"device_threshold": value}}})
