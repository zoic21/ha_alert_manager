"""Event-driven integration monitoring and shared alert lifecycle."""

import asyncio
from datetime import timedelta
from unittest.mock import Mock

import pytest
from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntryChange,
)
from homeassistant.config_entries import (
    ConfigEntryState as State,
)
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.util import dt as dt_util

from custom_components.alert_manager.const import (
    EVENT_ALERT_RESOLVED,
    EVENT_ALERT_STARTED,
)
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.models import AlertStatus
from custom_components.alert_manager.yaml_io import dump_config_yaml, parse_config_yaml


async def _enable(manager, **settings):
    await manager.async_update_config(
        {"automatic": {"integration_errors": {"enabled": True, **settings}}}
    )


def _change(hass, target, state):
    target.state = state
    async_dispatcher_send(
        hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, target
    )


async def _flush():
    await asyncio.sleep(0)
    await asyncio.sleep(0)


def test_opt_in_and_failure_categories(hass, entry, config_entry):
    async def scenario():
        failures = [
            (State.SETUP_ERROR, 900),
            (State.MIGRATION_ERROR, 900),
            (State.SETUP_RETRY, 3600),
            (State.FAILED_UNLOAD, 300),
        ]
        targets = [config_entry(hass, "mqtt", state=state) for state, _ in failures]
        config_entry(hass, "other", state=State.SETUP_ERROR, disabled_by="user")
        config_entry(hass, "other", state=State.SETUP_ERROR, source="ignore")
        config_entry(hass, "alert_manager", state=State.SETUP_ERROR)
        config_entry(hass, "other", state=State.NOT_LOADED)
        config_entry(hass, "other", state=State.SETUP_IN_PROGRESS)
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        assert not manager.records
        assert not manager.config["automatic"]["integration_errors"]["enabled"]
        await _enable(manager, label_ids=["network"])
        assert len(manager.records) == len(targets)
        for target, (state, delay) in zip(targets, failures, strict=True):
            record = manager.records[f"integration_errors:{target.entry_id}"]
            assert record.status is AlertStatus.PENDING
            assert record.delay == delay
            assert (
                record.details.condition_key == f"automatic.integration_{state.value}"
            )
            assert record.details.labels == ["network"]
            assert record.details.integration == "mqtt"
        settings = manager.config["automatic"]["integration_errors"]
        assert (
            parse_config_yaml(dump_config_yaml(manager.config))["automatic"][
                "integration_errors"
            ]
            == settings
        )
        with pytest.raises(ValueError):
            await _enable(manager, retry_delay=-1)
        with pytest.raises(ValueError, match="invalid source pack"):
            await manager.async_update_config(
                {
                    "automatic": {
                        "flapping": {
                            "source_packs": {"integration_errors": {"enabled": True}}
                        }
                    }
                }
            )

    asyncio.run(scenario())


def test_retry_preserves_deadline_and_acknowledgement(
    hass, entry, config_entry, set_now, monkeypatch
):
    async def scenario():
        target = config_entry(hass, "mqtt")
        target.entry_id = "01ABCDEF"
        target.title = "Garage"
        target.reason = "private error reason"
        key = f"integration_errors:{target.entry_id}"
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, retry_delay=60)
        # One entry change must not rescan all integrations or states.
        monkeypatch.setattr(
            hass.config_entries, "async_entries", Mock(side_effect=AssertionError)
        )
        monkeypatch.setattr(hass.states, "async_all", Mock(side_effect=AssertionError))
        _change(hass, target, State.SETUP_RETRY)
        await _flush()
        record = manager.records[key]
        start = record.detected_at
        assert record.details.name == "Garage"
        assert target.reason not in str(record.details)
        set_now(start + timedelta(seconds=50))
        for state in [State.SETUP_IN_PROGRESS, State.SETUP_RETRY, State.SETUP_RETRY]:
            _change(hass, target, state)
            await _flush()
            assert manager.records[key].due_at == start + timedelta(seconds=60)
        set_now(start + timedelta(seconds=60))
        manager._timer_due(key)
        await _flush()
        assert manager.records[key].status is AlertStatus.ACTIVE
        assert await manager.async_acknowledge(key, "Admin")
        _change(hass, target, State.SETUP_ERROR)
        await _flush()
        assert manager.records[key].acknowledged
        assert (
            manager.records[key].details.condition_key
            == "automatic.integration_setup_error"
        )
        assert manager.records[key].status is AlertStatus.ACTIVE
        _change(hass, target, State.LOADED)
        await _flush()
        assert not manager.records and key not in manager._timers
        assert sum(name == EVENT_ALERT_STARTED for name, _ in hass.bus.fired) == 1
        assert sum(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired) == 1

    asyncio.run(scenario())


def test_real_recovery_resets_pending_even_in_same_batch(
    hass, entry, config_entry, set_now
):
    async def scenario():
        target = config_entry(hass, "mqtt", state=State.SETUP_ERROR)
        key = f"integration_errors:{target.entry_id}"
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager)
        set_now(dt_util.now() + timedelta(seconds=850))
        _change(hass, target, State.LOADED)
        _change(hass, target, State.SETUP_ERROR)
        await _flush()
        assert manager.records[key].detected_at == dt_util.now()
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)
        await manager.async_set_monitoring(False)
        _change(hass, target, State.LOADED)
        await _flush()
        assert manager.records[key].paused_at
        await manager.async_set_monitoring(True)
        assert not manager.records

    asyncio.run(scenario())


def test_restore_and_administrative_removal(hass, entry, config_entry):
    async def scenario():
        target = config_entry(hass, "mqtt", state=State.FAILED_UNLOAD)
        key = f"integration_errors:{target.entry_id}"
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, unload_delay=0)
        assert await manager.async_acknowledge(key, "Admin")
        await manager.async_unload()
        restored = AlertManager(hass, entry)
        await restored.async_setup()
        await restored._async_finish_startup_reconciliation()
        assert restored.records[key].acknowledged
        hass.config_entries.entries.remove(target)
        async_dispatcher_send(
            hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.REMOVED, target
        )
        await _flush()
        assert not restored.records and not restored._timers
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)

    asyncio.run(scenario())


def test_pack_editor_refreshes_entry_choices_without_mutating_the_schema(
    hass, entry, config_entry
):
    """Offer live, eligible entries each time the administrator opens the editor."""
    manager = AlertManager(hass, entry)

    def options():
        pack = next(p for p in manager.get_packs() if p["id"] == "integration_errors")
        field = next(f for f in pack["config_fields"] if f["id"] == "excluded_entries")
        return field["options"]

    config_entry(hass, "ignored", source="ignore")
    config_entry(hass, "disabled", disabled_by="user")
    config_entry(hass, "alert_manager")
    assert options() == []
    target = config_entry(hass, "mqtt")
    previous = options()
    assert [item["value"] for item in previous] == [target.entry_id]
    target.disabled_by = "user"
    assert options() == []
    assert len(previous) == 1
