"""Event-driven health packs with real lifecycle, timing and privacy checks."""

import asyncio
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntryChange,
    ConfigEntryState,
)
from homeassistant.const import EVENT_COMPONENT_LOADED, EVENT_STATE_CHANGED
from homeassistant.core import Event
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.util import dt as dt_util

from custom_components.alert_manager.const import (
    EVENT_ALERT_RESOLVED,
    EVENT_ALERT_STARTED,
)
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.models import AlertStatus
from custom_components.alert_manager.packs import backups, system_health
from custom_components.alert_manager.yaml_io import dump_config_yaml, parse_config_yaml


def _fire(hass, event, **data):
    for callback in tuple(hass.bus.listeners.get(event, ())):
        callback(Event(data))


def _repair(hass, domain, issue_id, key=None, *, remove=False, **fields):
    issues = hass.issues.issues
    if remove:
        del issues[domain, issue_id]
    else:
        issue = SimpleNamespace(
            domain=domain,
            issue_id=issue_id,
            translation_key=key,
            translation_placeholders={},
            issue_domain=None,
            config_entry_id=None,
            active=True,
            dismissed_version=None,
            severity="error",
        )
        vars(issue).update(fields)
        issues[domain, issue_id] = issue
    _fire(
        hass, ir.EVENT_REPAIRS_ISSUE_REGISTRY_UPDATED, domain=domain, issue_id=issue_id
    )


async def _flush():
    await asyncio.sleep(0)
    await asyncio.sleep(0)


async def _enable(manager, pack_id, **settings):
    await manager.async_update_config(
        {"automatic": {pack_id: {"enabled": True, **settings}}}
    )


def _backup_manager(hass, *, late=False):
    data = SimpleNamespace(
        create_backup=SimpleNamespace(agent_ids=["backup.local"]),
        last_completed_automatic_backup=dt_util.now(),
        schedule=SimpleNamespace(recurrence="daily"),
    )
    events, platforms = [], []

    def subscribe(listeners, listener):
        listeners.append(listener)
        return lambda: listeners.remove(listener)

    hass.backup_manager = SimpleNamespace(
        config=SimpleNamespace(data=data),
        state="idle",
        async_subscribe_events=lambda listener: subscribe(events, listener),
        async_subscribe_platform_events=lambda listener: subscribe(platforms, listener),
    )
    if not late:
        hass.config.components.add("backup")
    return data, events, platforms


def test_reauth_deduplicates_and_preserves_entry_exclusions(hass, entry, config_entry):
    async def scenario():
        first = config_entry(hass, "mqtt", state=ConfigEntryState.SETUP_ERROR)
        second = config_entry(hass, "mqtt")
        config_entry(hass, "hidden", disabled_by="user")
        config_entry(hass, "alert_manager")
        key = f"integration_errors:{first.entry_id}"
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "integration_errors")
        pack = next(
            pack for pack in manager.get_packs() if pack["id"] == "integration_errors"
        )
        choices = pack["config_fields"][-1]["options"]
        assert {o["value"] for o in choices} == {first.entry_id, second.entry_id}
        assert len({o["label"] for o in choices}) == 2
        assert manager.records[key].status is AlertStatus.PENDING

        def reauth(target, **extra):
            _repair(
                hass,
                "homeassistant",
                f"config_entry_reauth_mqtt_{target.entry_id}",
                issue_domain="mqtt",
                **extra,
            )

        reauth(first, config_entry_id=first.entry_id)
        await _flush()
        assert list(manager.records) == [key]
        assert manager.records[key].status is AlertStatus.ACTIVE
        assert (
            manager.records[key].details.condition_key == "automatic.integration_reauth"
        )
        await manager.async_acknowledge(key, "admin")
        first.state = ConfigEntryState.LOADED
        async_dispatcher_send(
            hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, first
        )
        await _flush()
        assert manager.records[key].acknowledged
        reauth(second)  # Core versions without config_entry_id on repairs
        await _flush()
        assert len(manager.records) == 2
        await _enable(
            manager, "integration_errors", excluded_entries=[first.entry_id] * 2
        )
        assert list(manager.records) == [f"integration_errors:{second.entry_id}"]
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)
        restored = parse_config_yaml(dump_config_yaml(manager.config))
        assert restored["automatic"]["integration_errors"]["excluded_entries"] == [
            first.entry_id
        ]
        for invalid in ("entry", [None], ["a.b"], ["a"] * 1001):
            with pytest.raises(ValueError):
                await _enable(manager, "integration_errors", excluded_entries=invalid)
        reauth(second, remove=True)
        await _flush()
        assert not manager.records

    asyncio.run(scenario())


@pytest.mark.parametrize("domain", ["script", "automation"])
def test_load_validation_is_independent_of_trace_and_entity_state(hass, entry, domain):
    async def scenario():
        entity_id = f"{domain}.lights"
        key = f"execution_errors:{entity_id}"
        fields = {"name": "Evening", "entity_id": entity_id, "error": "secret text"}
        _repair(
            hass, domain, "invalid", "validation_error", translation_placeholders=fields
        )
        _repair(
            hass,
            domain,
            "ignored",
            "validation_error",
            translation_placeholders={"entity_id": f"{domain}.other"},
            dismissed_version="2026.8",
        )
        _repair(
            hass,
            domain,
            "bad_id",
            "validation_error",
            translation_placeholders={"entity_id": "sensor.other"},
        )
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "execution_errors", failure_threshold=4)
        assert list(manager.records) == [key]
        record = manager.records[key]
        assert record.details.name == "Evening"
        assert record.details.condition_key == "automatic.execution_load_error"
        assert (
            manager._shared_details(record.details).condition_key
            == record.details.condition_key
        )
        assert "secret text" not in repr(
            (record, manager._build_public_snapshot(), hass.bus.fired)
        )
        await manager.async_acknowledge(key, "admin")
        hass.states.set(entity_id, "off", {"current": 0})
        await manager.async_evaluate_entity(entity_id)
        assert manager.records[key].acknowledged
        _repair(hass, domain, "invalid", remove=True)
        await _flush()
        assert key not in manager.records
        assert "secret text" not in repr(await manager.async_history_snapshot())
        await _enable(
            manager,
            "execution_errors",
            entity_overrides={entity_id: {"enabled": False}},
        )
        _repair(
            hass, domain, "invalid", "validation_error", translation_placeholders=fields
        )
        await _flush()
        assert not manager.records

    asyncio.run(scenario())


def test_invalid_automation_does_not_also_raise_unavailable(hass, entry):
    async def scenario():
        entity_id = "automation.invalid"
        hass.states.set(entity_id, "unavailable")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "unavailable", delay=0)
        assert list(manager.records) == [f"unavailable:{entity_id}"]

        def validation(**fields):
            _repair(
                hass,
                "automation",
                "broken",
                "validation_failed_schema",
                translation_placeholders={"entity_id": entity_id},
                **fields,
            )

        validation()
        await _flush()
        assert list(manager.records) == [f"execution_errors:{entity_id}"]
        validation(dismissed_version="2026.12")
        await _flush()
        assert not manager.records
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)
        await _enable(
            manager,
            "execution_errors",
            entity_overrides={entity_id: {"enabled": False}},
        )
        assert list(manager.records) == [f"unavailable:{entity_id}"]

    asyncio.run(scenario())


def test_system_issues_are_grouped_filtered_and_targeted(hass, entry):
    async def scenario():
        _repair(hass, "hassio", "a", "issue_system_free_space")
        _repair(hass, "hassio", "b", "issue_system_free_space")
        _repair(hass, "hassio", "wear", "issue_system_disk_lifetime")
        _repair(hass, "hassio", "ntp", "issue_system_ntp_sync_failed")
        _repair(hass, "hassio", "unhealthy_system_x")
        _repair(
            hass,
            "hassio",
            "app",
            "issue_addon_boot_fail",
            translation_placeholders={"addon": "MQTT"},
        )
        _repair(hass, "recorder", "slow", severity="warning")
        _repair(hass, "homeassistant", "storage_corruption_a", active=False)
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager._async_finish_startup_reconciliation()
        assert not manager.records
        await _enable(manager, "system_health")
        assert set(manager.records) == {
            f"system_health:{source}"
            for source in [
                "disk_space",
                "disk_wear",
                "clock",
                "supervisor",
                "app_start:app",
            ]
        }
        assert manager.records["system_health:app_start:app"].details.name == "MQTT"
        hass.states.async_all = Mock(side_effect=AssertionError("global scan"))
        _repair(hass, "hassio", "a", remove=True)
        _repair(hass, "homeassistant", "storage_corruption_a")
        _repair(hass, "recorder", "database", severity="critical")
        await _flush()
        assert "system_health:disk_space" in manager.records
        assert "system_health:storage" in manager.records
        assert "system_health:database" in manager.records
        _repair(
            hass, "hassio", "b", "issue_system_free_space", dismissed_version="2026.12"
        )
        await _flush()
        assert "system_health:disk_space" not in manager.records
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)
        hass.states.async_all.assert_not_called()

    asyncio.run(scenario())


APP_SENSOR = "binary_sensor.mon_serveur_mqtt"
APP_KEY = system_health.APP_PREFIX + "core_mosquitto"


def _app_state(hass, value, entity_id=APP_SENSOR):
    previous = hass.states.get(entity_id)
    state = hass.states.set(
        entity_id, value, {"device_class": "running", "friendly_name": "MQTT"}
    )
    _fire(
        hass,
        EVENT_STATE_CHANGED,
        entity_id=entity_id,
        old_state=previous,
        new_state=state,
    )


def _boot_failure(hass, **changes):
    _repair(
        hass,
        "hassio",
        "uuid",
        "issue_addon_boot_fail",
        translation_placeholders={"reference": "core_mosquitto"},
        **changes,
    )


def test_stopped_app_uses_continuous_delay_and_one_lifecycle(
    hass, entry, registry_entry, set_now
):
    async def scenario():
        registry_entry(
            hass, APP_SENSOR, platform="hassio", unique_id="core_mosquitto_state"
        )
        _app_state(hass, "off")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "system_health")
        assert not manager.records
        await _enable(manager, "system_health", monitor_stopped_apps=True)
        record = manager.records[APP_KEY]
        assert record.status is AlertStatus.PENDING and record.delay == 900
        assert record.details.name == "MQTT"
        hass.states.async_all = Mock(side_effect=AssertionError("global scan"))
        set_now(dt_util.now() + timedelta(seconds=899))
        _app_state(hass, "on")
        _app_state(hass, "off")
        await _flush()
        assert manager.records[APP_KEY].detected_at == dt_util.now()
        set_now(dt_util.now() + timedelta(seconds=900))
        manager._timer_due(APP_KEY)
        await _flush()
        record = manager.records[APP_KEY]
        assert record.status is AlertStatus.ACTIVE
        assert record.details.condition_key == system_health.APP_STOPPED
        _boot_failure(hass)
        await _flush()
        assert list(manager.records) == [APP_KEY]
        assert record.details.condition_key == "automatic.system_app_start"
        _boot_failure(hass, remove=True)
        await _flush()
        assert manager.records[APP_KEY] is record
        assert record.details.condition_key == system_health.APP_STOPPED
        _app_state(hass, "unknown")
        await _flush()
        assert manager.records[APP_KEY] is record
        _app_state(hass, "on")
        await _flush()
        assert not manager.records and not manager._timers
        assert sum(name == EVENT_ALERT_STARTED for name, _ in hass.bus.fired) == 1
        assert sum(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired) == 1
        hass.states.async_all.assert_not_called()

    asyncio.run(scenario())


def test_stopped_apps_only_monitor_enabled_supervisor_sensors(
    hass, entry, registry_entry
):
    async def scenario():
        for slug, platform, disabled in [
            ("other", "mqtt", None),
            ("test", "hassio", "user"),
            ("core_mosquitto", "hassio", None),
        ]:
            sensor = APP_SENSOR if slug == "core_mosquitto" else "binary_sensor." + slug
            registry_entry(
                hass,
                sensor,
                platform=platform,
                disabled_by=disabled,
                unique_id=slug + "_state",
            )
            _app_state(hass, "off", sensor)
        registry_entry(
            hass, "binary_sensor.mount", platform="hassio", unique_id="share_state"
        )
        hass.states.set("binary_sensor.mount", "off", {"device_class": "connectivity"})
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(
            manager, "system_health", monitor_stopped_apps=True, app_stop_delay=60
        )
        assert manager.records[APP_KEY].delay == 60
        assert [
            k for k in manager.records if k.startswith(system_health.APP_PREFIX)
        ] == [APP_KEY]
        _boot_failure(hass)
        await _flush()
        assert manager.records[APP_KEY].status is AlertStatus.ACTIVE
        assert APP_KEY not in manager._timers
        await _enable(
            manager,
            "system_health",
            monitor_stopped_apps=True,
            entity_overrides={APP_SENSOR: {"enabled": False}},
        )
        assert APP_KEY not in manager.records
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)
        _repair(hass, "hassio", "disk", "issue_system_free_space")
        await _flush()
        assert "system_health:disk_space" in manager.records
        assert (
            parse_config_yaml(dump_config_yaml(manager.config))["automatic"][
                "system_health"
            ]
            == manager.config["automatic"]["system_health"]
        )

    asyncio.run(scenario())


def test_stopped_app_restore_rename_and_rollback(
    hass, entry, registry_entry, device_entry
):
    async def scenario():
        device = device_entry(hass, name="Mosquitto")
        sensor = registry_entry(
            hass,
            APP_SENSOR,
            platform="hassio",
            unique_id="core_mosquitto_state",
            device_id=device.id,
        )
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(
            manager, "system_health", monitor_stopped_apps=True, app_stop_delay=0
        )
        _app_state(hass, "off")
        await _flush()
        assert manager.records[APP_KEY].details.name == "Mosquitto"
        await manager.async_acknowledge(APP_KEY, "Admin")
        save = manager.storage.async_save
        manager.storage.async_save = AsyncMock(side_effect=OSError("disk unavailable"))
        with pytest.raises(OSError):
            await _enable(manager, "system_health", monitor_stopped_apps=False)
        manager.storage.async_save = save
        await _flush()
        assert manager._health.app_sensor(APP_KEY) == APP_SENSOR
        await manager.async_unload()
        renamed = "binary_sensor.mqtt_running"
        sensor.entity_id = renamed
        hass.entity_registry.entries[renamed] = hass.entity_registry.entries.pop(
            APP_SENSOR
        )
        del hass.states.data[APP_SENSOR]
        _app_state(hass, "off", renamed)
        _boot_failure(hass)
        restored = AlertManager(hass, entry)
        await restored.async_setup()
        await restored._async_finish_startup_reconciliation()
        assert list(restored.records) == [APP_KEY]
        assert restored.records[APP_KEY].acknowledged
        _boot_failure(hass, remove=True)
        await _flush()
        assert restored.records[APP_KEY].acknowledged
        _app_state(hass, "on", renamed)
        await _flush()
        assert not restored.records
        assert sum(name == EVENT_ALERT_STARTED for name, _ in hass.bus.fired) == 1

    asyncio.run(scenario())


def test_stopped_app_cancels_pending_on_unknown_and_respects_labels(
    hass, entry, registry_entry
):
    async def scenario():
        sensor = registry_entry(
            hass, APP_SENSOR, platform="hassio", unique_id="core_mosquitto_state"
        )
        _app_state(hass, "off")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "system_health", monitor_stopped_apps=True)
        assert APP_KEY in manager._timers
        _app_state(hass, "unknown")
        await _flush()
        assert APP_KEY not in manager.records and APP_KEY not in manager._timers
        assert not manager.history
        sensor.labels.add("ignored")
        await manager.async_update_config({"excluded_labels": ["ignored"]})
        _app_state(hass, "off")
        await _flush()
        assert APP_KEY not in manager.records

    asyncio.run(scenario())


def test_restored_boot_failure_keeps_legacy_uuid(hass, entry, registry_entry):
    async def scenario():
        registry_entry(
            hass, APP_SENSOR, platform="hassio", unique_id="core_mosquitto_state"
        )
        _repair(hass, "hassio", "uuid", "issue_addon_boot_fail")
        legacy = system_health.APP_PREFIX + "uuid"
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "system_health")
        await manager.async_acknowledge(legacy, "Admin")
        await manager.async_unload()
        _boot_failure(hass)
        _app_state(hass, "off")
        restored = AlertManager(hass, entry)
        await restored.async_setup()
        await restored._async_finish_startup_reconciliation()
        await _enable(restored, "system_health", monitor_stopped_apps=True)
        assert list(restored.records) == [legacy]
        assert restored.records[legacy].acknowledged

    asyncio.run(scenario())


def test_restart_flags_share_a_delay_with_repairs(hass, entry, set_now):
    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "system_health", restart_delay=60)
        state = hass.system_state

        def changed():
            async_dispatcher_send(hass, "system_state_updated", state)

        state.home_assistant_restart_required = state.host_reboot_required = True
        changed()
        _repair(hass, "hassio", "host", "issue_system_reboot_required")
        await _flush()
        assert set(manager.records) == {system_health.REBOOT, system_health.RESTART}
        assert all(
            record.status is AlertStatus.PENDING for record in manager.records.values()
        )
        set_now(dt_util.now() + timedelta(seconds=30))
        state.home_assistant_restart_dismissed = True
        changed()
        state.home_assistant_restart_dismissed = False
        changed()
        await _flush()
        assert manager.records[system_health.RESTART].detected_at == dt_util.now()
        set_now(dt_util.now() + timedelta(seconds=30))
        manager._timer_due(system_health.REBOOT)
        await _flush()
        assert manager.records[system_health.REBOOT].status is AlertStatus.ACTIVE
        state.host_reboot_dismissed = state.home_assistant_restart_dismissed = True
        changed()
        await _flush()
        assert not manager.records and not manager._timers
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)

    asyncio.run(scenario())


def test_automatic_backup_failures_use_one_incident(hass, entry):
    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "backups")
        for index, (suffix, expected, fields) in enumerate(
            (
                ("create", "failed", {}),
                ("upload_agents", "upload", {}),
                ("folders", "partial", {}),
                ("addons", "partial", {}),
                ("agents_addons_folders", "partial", {"failed_agents": "-"}),
                (
                    "agents_addons_folders",
                    "partial_upload",
                    {"failed_agents": "private nas"},
                ),
            )
        ):
            _repair(
                hass,
                "backup",
                "automatic_backup_failed",
                f"automatic_backup_failed_{suffix}",
                translation_placeholders=fields,
            )
            await _flush()
            assert list(manager.records) == [backups.AUTOMATIC]
            record = manager.records[backups.AUTOMATIC]
            assert record.details.condition_key == f"automatic.backup_{expected}"
            if not index:
                await manager.async_acknowledge(backups.AUTOMATIC, "Admin")
            assert record.acknowledged
        assert sum(name == EVENT_ALERT_STARTED for name, _ in hass.bus.fired) == 1
        assert "private nas" not in repr(manager._build_public_snapshot())
        await manager.async_unload()
        restored = AlertManager(hass, entry)
        await restored.async_setup()
        await restored._async_finish_startup_reconciliation()
        assert restored.records[backups.AUTOMATIC].acknowledged
        assert sum(name == EVENT_ALERT_STARTED for name, _ in hass.bus.fired) == 1
        assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)
        _repair(hass, "backup", "automatic_backup_failed", remove=True)
        await _flush()
        assert not restored.records

    asyncio.run(scenario())


def test_backup_deadline_and_destinations_follow_manager_events(hass, entry, set_now):
    async def scenario():
        data, events, platforms = _backup_manager(hass, late=True)
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "backups", check_offsite=True)
        assert not manager.records and not manager._pack_recheck_timers
        _fire(hass, EVENT_COMPONENT_LOADED, component="backup")
        await _flush()
        assert list(manager.records) == [backups.LOCAL_ONLY]
        assert len(events) == len(platforms) == 1
        original = next(
            t for t in hass.timers if t["point"] == dt_util.now() + timedelta(days=2)
        )
        data.create_backup.agent_ids.append("hassio.nas")
        data.schedule.recurrence = "custom_days"
        platforms[0](SimpleNamespace())
        await _flush()
        assert not manager.records and original["cancelled"]
        assert any(t["point"] == dt_util.now() + timedelta(days=8) for t in hass.timers)
        await _enable(manager, "backups", max_age=120)
        due = dt_util.now() + timedelta(seconds=120)
        timer = next(t for t in hass.timers if t["point"] == due)
        original["action"](dt_util.now())
        assert len(manager._pack_recheck_timers) == 1
        set_now(due)
        hass.backup_manager.state = "creating_backup"
        timer["action"](due)
        await _flush()
        assert not manager.records
        hass.backup_manager.state = "idle"
        events[0](SimpleNamespace(manager_state="idle"))
        await _flush()
        assert (
            manager.records[backups.AUTOMATIC].details.condition_key
            == "automatic.backup_overdue"
        )
        data.last_completed_automatic_backup = dt_util.now()
        events[0](SimpleNamespace(manager_state="idle"))
        await _flush()
        assert not manager.records
        assert len(manager._pack_recheck_timers) == 1
        await manager.async_set_monitoring(False)
        assert not manager._pack_recheck_timers
        await manager.async_set_monitoring(True)
        assert len(manager._pack_recheck_timers) == 1
        await manager.async_update_config(
            {"automatic": {"backups": {"enabled": False}}}
        )
        assert not manager._pack_recheck_timers
        await manager.async_unload()
        assert not events and not platforms

    asyncio.run(scenario())


def test_backup_rollback_and_missing_evidence(hass, entry, set_now):
    async def scenario():
        data, events, _ = _backup_manager(hass)
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await _enable(manager, "backups", max_age=300)
        assert not manager.records
        save = manager.storage.async_save
        manager.storage.async_save = AsyncMock(side_effect=OSError("disk unavailable"))
        with pytest.raises(OSError):
            await _enable(manager, "backups", max_age=900)
        manager.storage.async_save = save
        await _flush()
        assert len(manager._pack_recheck_timers) == 1
        assert any(
            not t["cancelled"] and t["point"] == dt_util.now() + timedelta(seconds=300)
            for t in hass.timers
        )
        data.last_completed_automatic_backup = None
        events[0](SimpleNamespace(manager_state="idle"))
        await _flush()
        assert not manager.records and not manager._pack_recheck_timers
        data.last_completed_automatic_backup = dt_util.now()
        set_now(dt_util.now() + timedelta(days=2))
        _repair(
            hass,
            "backup",
            "automatic_backup_failed",
            "automatic_backup_failed_create",
            dismissed_version="2026.12",
        )
        events[0](SimpleNamespace(manager_state="idle"))
        await _flush()
        assert not manager.records
        data.create_backup.agent_ids = []
        _repair(hass, "backup", "automatic_backup_failed", remove=True)
        await _flush()
        assert not manager.records

    asyncio.run(scenario())
