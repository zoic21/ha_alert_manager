"""WebSocket permission and backend validation tests."""

from __future__ import annotations

import asyncio
import importlib
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from pack_test_helpers import automatic_settings

from custom_components.alert_manager.const import DATA_COHERENCE_RESULT, DATA_MANAGER
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.websocket import (
    websocket_alert_acknowledgements_update,
    websocket_alerts_list,
    websocket_coherence_get,
    websocket_coherence_ignored_entity_add,
    websocket_coherence_ignored_entity_remove,
    websocket_coherence_scan,
    websocket_config_backup_create,
    websocket_config_backup_download,
    websocket_config_backup_restore,
    websocket_config_export,
    websocket_config_get,
    websocket_config_import,
    websocket_config_import_validate,
    websocket_config_recovery_get,
    websocket_config_update,
    websocket_configuration_field_yaml_validate,
    websocket_deleted_entities_list,
    websocket_entity_renames_list,
    websocket_history_clear,
    websocket_history_config_get,
    websocket_history_config_update,
    websocket_history_delete,
    websocket_history_list,
    websocket_notification_stats_get,
    websocket_notification_yaml_validate,
    websocket_packs_list,
    websocket_rule_create,
    websocket_rule_delete,
    websocket_rule_test,
    websocket_rule_update,
    websocket_rule_yaml_validate,
    websocket_rules_list,
)
from custom_components.alert_manager.yaml_io import dump_config_yaml


class Connection:
    def __init__(self, *, admin):
        self.user = SimpleNamespace(is_admin=admin, name="Loïc")
        self.errors = []
        self.results = []

    def send_error(self, message_id, code, message):
        self.errors.append((message_id, code, message))

    def send_result(self, message_id, result=None):
        self.results.append((message_id, result))


def test_timed_acknowledgement_websocket_validates_and_forwards_duration(hass, entry):
    manager = AlertManager(hass, entry)
    hass.states.set("sensor.test", "unavailable")
    asyncio.run(manager.async_setup())
    asyncio.run(manager.async_update_config(automatic_settings(delay=0)))
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    message = {
        "id": 1,
        "alert_ids": ["unavailable:sensor.test"],
        "acknowledged": True,
        "duration": 1800,
    }
    asyncio.run(websocket_alert_acknowledgements_update(hass, connection, message))
    record = manager.records["unavailable:sensor.test"]
    assert record.acknowledged_until == record.acknowledged_at + timedelta(minutes=30)
    assert connection.errors == []
    for duration in [0, -1, True, "900", 1.5, 31536001]:
        asyncio.run(
            websocket_alert_acknowledgements_update(
                hass, connection, {**message, "duration": duration}
            )
        )
        assert connection.errors[-1][1] == "invalid_format"
    unauthorized = Connection(admin=False)
    asyncio.run(websocket_alert_acknowledgements_update(hass, unauthorized, message))
    assert unauthorized.errors[-1][1] == "unauthorized"


def test_websocket_non_admin_is_refused(hass, entry):
    """Every mutating command is protected by the Home Assistant admin decorator."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=False)
    asyncio.run(
        websocket_config_update(
            hass,
            connection,
            {"id": 1, "type": "alert_manager/config/update", "config": {}},
        )
    )
    assert connection.errors == [(1, "unauthorized", "Unauthorized")]
    assert connection.results == []


def test_websocket_invalid_frontend_data_gets_readable_error(hass, entry):
    """Invalid durations are rejected server-side even for administrators."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    asyncio.run(
        websocket_config_update(
            hass,
            connection,
            {
                "id": 2,
                "type": "alert_manager/config/update",
                "config": automatic_settings(delay=-1),
            },
        )
    )
    assert connection.results == []
    assert connection.errors[0][1] == "invalid_format"
    assert "between" in connection.errors[0][2]


def test_bulk_acknowledgement_websocket_uses_one_transaction(hass, entry):
    """The panel can update several alerts through one backend write."""
    for entity_id in ("sensor.one", "sensor.two"):
        hass.states.set(entity_id, "unavailable")
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    asyncio.run(manager.async_update_config(automatic_settings(delay=0)))
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    alert_ids = ["unavailable:sensor.one", "unavailable:sensor.two"]
    saves = hass.store_save_count

    asyncio.run(
        websocket_alert_acknowledgements_update(
            hass,
            connection,
            {"id": 25, "alert_ids": alert_ids, "acknowledged": True},
        )
    )

    assert connection.errors == []
    assert connection.results == [(25, {"updated": alert_ids})]
    assert hass.store_save_count == saves + 1
    assert all(
        manager.records[alert_id].acknowledged_by == "Loïc" for alert_id in alert_ids
    )


def test_websocket_exposes_backend_pack_metadata(hass, entry):
    """The panel gets pack labels and availability from the backend registry."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)

    asyncio.run(
        websocket_packs_list(
            hass,
            connection,
            {"id": 8, "type": "alert_manager/packs/list"},
        )
    )

    packs = connection.results[-1][1]
    assert [pack["id"] for pack in packs] == [
        "unavailable",
        "connectivity",
        "unifi",
        "battery",
        "execution_errors",
        "flapping",
        "update_available",
        "integration_errors",
        "backups",
        "system_health",
    ]
    assert all(pack["translation_key"] == pack["id"] for pack in packs)
    assert all("name" not in pack and "description" not in pack for pack in packs)
    unifi = next(pack for pack in packs if pack["id"] == "unifi")
    assert unifi["available"] is False
    assert unifi["prerequisites"] == ["unifi"]
    for pack in packs:
        fields = {field["id"]: field for field in pack["config_fields"]}
        if pack["id"] in {"backups", "system_health", "integration_errors"}:
            assert not pack["uses_delay"]
            assert pack["exception_targets"] == (
                ["entity"] if pack["id"] == "system_health" else []
            )
            assert not pack["state_based"]
        if pack["id"] == "backups":
            assert set(fields) == {"max_age", "check_offsite"}
            assert fields["max_age"]["unit"] == "s"
            assert fields["check_offsite"]["type"] == "boolean"
            continue
        if pack["id"] == "system_health":
            assert set(fields) == {
                "restart_delay",
                "monitor_stopped_apps",
                "app_stop_delay",
                "entity_overrides",
            }
            assert fields["restart_delay"]["unit"] == "s"
            assert fields["monitor_stopped_apps"]["default"] is False
            assert fields["app_stop_delay"]["default"] == 900
            assert fields["app_stop_delay"]["unit"] == "s"
            assert fields["entity_overrides"]["fields"][0]["options"] == [False]
            assert pack["target_filter"] == {
                "domain": "binary_sensor",
                "integration": "hassio",
                "device_class": "running",
            }
            continue
        if pack["id"] == "integration_errors":
            assert fields["excluded_entries"]["type"] == "config_entries"
            assert fields.pop("excluded_entries")["options"] == []
            assert set(fields) == {
                "setup_delay",
                "migration_delay",
                "retry_delay",
                "unload_delay",
            }
            assert all(field["unit"] == "s" for field in fields.values())
            continue
        if pack["id"] == "update_available":
            assert set(fields) == {"entity_overrides"}
            field = fields["entity_overrides"]
            assert field["entity_domains"] == ["update"]
            assert field["sparse"] is False
            assert len(field["fields"]) == 1
            assert field["fields"][0]["options"] == [False]
            continue
        for kind in ("device", "entity"):
            field = fields[f"{kind}_overrides"]
            assert field["type"] == f"{kind}_settings_map"
            assert field["sparse"] is True
            assert field["fields"][0]["id"] == "enabled"
        if pack["id"] != "flapping":
            assert fields["entity_overrides"]["fields"][1]["id"] == "delay"
    battery = next(pack for pack in packs if pack["id"] == "battery")
    fields = {field["id"]: field for field in battery["config_fields"]}
    assert fields["threshold"]["entity_domains"] == ["sensor"]
    assert fields["exclude_rechargeable"]["default"] is False
    assert fields["exclude_home_batteries"]["default"] is False
    assert battery["target_filter"]["domain"] == ["sensor", "binary_sensor"]
    execution = next(pack for pack in packs if pack["id"] == "execution_errors")
    assert execution["config_fields"][0]["id"] == "failure_threshold"


def test_websocket_rule_actions_create_update_and_delete(hass, entry):
    """The complete mutating rule API works with panel-shaped payloads."""
    hass.states.set("todo.liste_d_achats", "0")
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    payload = {
        "name": "Liste vide",
        "entity_ids": ["todo.liste_d_achats"],
        "enabled": True,
        "source": "state",
        "attribute": None,
        "operator": "equals",
        "value": "0",
        "duration": 900,
        "message": None,
    }

    asyncio.run(
        websocket_rule_create(
            hass,
            connection,
            {"id": 3, "type": "alert_manager/rules/create", "rule": payload},
        )
    )
    assert connection.errors == []
    created = connection.results[-1][1]
    assert created["name"] == "Liste vide"
    assert manager.get_config()["rules"] == [created]
    assert "level" not in manager.config["rules"][0]

    asyncio.run(
        websocket_rule_update(
            hass,
            connection,
            {
                "id": 4,
                "type": "alert_manager/rules/update",
                "rule_id": created["id"],
                "rule": {"enabled": False, "name": "Liste désactivée"},
            },
        )
    )
    updated = connection.results[-1][1]
    assert updated["enabled"] is False
    assert updated["name"] == "Liste désactivée"

    asyncio.run(
        websocket_rule_delete(
            hass,
            connection,
            {
                "id": 5,
                "type": "alert_manager/rules/delete",
                "rule_id": created["id"],
            },
        )
    )
    assert connection.results[-1] == (5, {"deleted": True})
    assert manager.get_config()["rules"] == []


def test_websocket_rule_test_is_admin_only_and_returns_draft_result(hass, entry):
    """The dedicated endpoint evaluates a complete unsaved draft."""
    hass.states.set("sensor.temperature", "18.2")
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    payload = {
        "name": "Temperature",
        "entity_ids": ["sensor.temperature"],
        "enabled": False,
        "source": "state",
        "operator": "below",
        "value": "19",
        "duration": 600,
    }

    asyncio.run(
        websocket_rule_test(
            hass,
            connection,
            {"id": 55, "type": "alert_manager/rules/test", "rule": payload},
        )
    )

    assert connection.errors == []
    assert connection.results[0][0] == 55
    assert connection.results[0][1]["matched_count"] == 1
    assert manager.config["rules"] == []


def test_configuration_reads_and_sensitive_paths_remain_admin_only(hass, entry):
    """Configuration, mutations and import/export retain the admin guard."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=False)
    for command, message in (
        (websocket_config_get, {"id": 6}),
        (
            websocket_alert_acknowledgements_update,
            {
                "id": 24,
                "alert_ids": ["unavailable:sensor.test"],
                "acknowledged": True,
            },
        ),
        (websocket_packs_list, {"id": 8}),
        (websocket_rules_list, {"id": 9}),
        (websocket_notification_stats_get, {"id": 27}),
        (
            websocket_configuration_field_yaml_validate,
            {"id": 99, "yaml": "entity_delays: {}", "field_id": "entity_delays"},
        ),
        (
            websocket_notification_yaml_validate,
            {"id": 29, "yaml": "[]", "profile_id": "draft"},
        ),
        (
            websocket_rule_test,
            {
                "id": 26,
                "rule": {
                    "name": "Test",
                    "entity_ids": ["sensor.test"],
                    "source": "state",
                    "operator": "equals",
                    "value": "on",
                    "duration": 0,
                },
            },
        ),
        (websocket_rule_yaml_validate, {"id": 10, "yaml": "name: test"}),
        (websocket_config_export, {"id": 11}),
        (websocket_config_import_validate, {"id": 12, "yaml": "version: 1"}),
        (websocket_config_import, {"id": 13, "yaml": "version: 1", "confirmed": True}),
        (websocket_history_config_get, {"id": 15}),
        (websocket_history_config_update, {"id": 16, "retention_limit": 10}),
        (websocket_history_clear, {"id": 17, "confirmed": True}),
        (
            websocket_history_delete,
            {"id": 18, "event_ids": ["event"], "confirmed": True},
        ),
        (websocket_coherence_get, {"id": 18}),
        (websocket_coherence_scan, {"id": 19}),
        (
            websocket_coherence_ignored_entity_add,
            {"id": 30, "entity_id": "sensor.pool"},
        ),
        (
            websocket_coherence_ignored_entity_remove,
            {"id": 31, "entity_id": "sensor.pool"},
        ),
        (websocket_deleted_entities_list, {"id": 23}),
        (websocket_entity_renames_list, {"id": 24}),
        (websocket_config_recovery_get, {"id": 20}),
        (websocket_config_backup_create, {"id": 25}),
        (websocket_config_backup_download, {"id": 21, "backup_id": "one"}),
        (
            websocket_config_backup_restore,
            {"id": 22, "backup_id": "one", "confirmed": True},
        ),
    ):
        asyncio.run(command(hass, connection, message))
    assert [error[1] for error in connection.errors] == ["unauthorized"] * 26
    assert connection.results == []


def test_notification_stats_websocket_is_separate_from_configuration(hass, entry):
    """The panel reads recent usage through its dedicated admin endpoint."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    profile = {
        "id": "profile",
        "name": "Profile",
        "enabled": True,
        "targets": ["notify.phone"],
        "label_ids": [],
        "default_policy": {
            "notify_on_start": True,
            "notify_on_resolved": True,
            "reminder_interval": None,
        },
        "exceptions": [],
    }
    asyncio.run(manager.async_update_config({"notification_profiles": [profile]}))
    manager.statistics.record_notification("profile")
    manager.statistics.record_notification("profile")
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)

    asyncio.run(websocket_notification_stats_get(hass, connection, {"id": 28}))

    assert connection.errors == []
    assert connection.results == [
        (
            28,
            {
                "last_24h": {"profile": 2},
                "diagnostics": manager.statistics.snapshot(),
            },
        )
    ]
    assert connection.results[0][1]["diagnostics"]["notifications"] == 2
    assert manager.notification_runtime.statistics is manager.statistics
    assert "usage" not in manager.get_config()


def test_disk_usage_requires_explicit_request_and_admin_access(
    hass, entry, monkeypatch
):
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    calls = []
    usage = {"bytes": 1024, "measured_at": "2026-10-03T12:00:00+00:00"}

    async def disk_usage():
        calls.append(True)
        return usage

    monkeypatch.setattr(manager.storage, "async_disk_usage", disk_usage)
    connection = Connection(admin=True)
    asyncio.run(websocket_notification_stats_get(hass, connection, {"id": 1}))
    asyncio.run(
        websocket_notification_stats_get(
            hass, connection, {"id": 2, "include_disk_usage": False}
        )
    )
    assert calls == []
    assert all(
        "disk_usage" not in result["diagnostics"] for _, result in connection.results
    )
    unauthorized = Connection(admin=False)
    asyncio.run(
        websocket_notification_stats_get(
            hass, unauthorized, {"id": 3, "include_disk_usage": True}
        )
    )
    assert calls == []
    assert unauthorized.results == []
    assert unauthorized.errors == [(3, "unauthorized", "Unauthorized")]
    asyncio.run(
        websocket_notification_stats_get(
            hass, connection, {"id": 4, "include_disk_usage": True}
        )
    )
    assert calls == [True]
    result = connection.results[-1][1]
    assert result["diagnostics"]["disk_usage"] == usage
    assert result["diagnostics"]["notifications"] == 0
    assert result["last_24h"] == {}


def test_coherence_scan_websocket_returns_on_demand_result(hass, entry, monkeypatch):
    """The admin-only endpoint returns the isolated scanner payload unchanged."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    expected = {
        "results": [],
        "missing_count": 0,
        "files_scanned": 3,
        "files_skipped": 0,
        "references_checked": 7,
        "duration_ms": 4,
    }

    async def scan(_hass, *, after_current):
        assert after_current is False
        return expected

    websocket_module = importlib.import_module(
        "custom_components.alert_manager.websocket"
    )
    monkeypatch.setattr(websocket_module, "async_run_coherence_scan", scan)
    asyncio.run(websocket_coherence_scan(hass, connection, {"id": 40}))

    assert connection.errors == []
    assert connection.results == [(40, expected)]


def test_coherence_ignore_entity_persists_exact_references(hass, entry, tmp_path):
    (tmp_path / "configuration.yaml").write_text(
        "entity_id: [sensor.pool, sensor.fountain, sensor.pool_pump]\n"
        "another_entity_id: sensor.pool\n"
    )
    hass.config.path = lambda *parts: str(tmp_path.joinpath(*parts))
    key = "coherence_ignored_entity_references"
    ieee = "00:11:22:33:44:55:66:77"

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        hass.data[DATA_MANAGER] = manager
        await manager.async_update_config({key: [ieee]})
        connection = Connection(admin=True)

        await websocket_coherence_scan(hass, connection, {"id": 1})
        assert connection.results[-1][1]["missing_count"] == 4

        async def ignore(entity_id, request_id):
            await websocket_coherence_ignored_entity_add(
                hass, connection, {"id": request_id, "entity_id": entity_id}
            )

        await asyncio.gather(ignore("sensor.pool", 2), ignore("sensor.fountain", 3))
        await ignore("sensor.pool", 4)
        expected = [ieee, "sensor.fountain", "sensor.pool"]
        assert sorted(connection.results[-1][1]["ignored_entity_references"]) == (
            expected
        )
        await ignore(ieee, 5)
        assert connection.errors[-1][:2] == (5, "invalid_format")

        await websocket_coherence_scan(
            hass, connection, {"id": 6, "after_current": True}
        )
        assert [row["entity_id"] for row in connection.results[-1][1]["results"]] == [
            "sensor.pool_pump"
        ]
        await manager.async_unload()
        restarted = AlertManager(hass, entry)
        await restarted.async_setup()
        hass.data[DATA_MANAGER] = restarted
        assert sorted(restarted.get_config()[key]) == expected

        await asyncio.gather(
            websocket_coherence_ignored_entity_remove(
                hass, connection, {"id": 8, "entity_id": "sensor.pool"}
            ),
            ignore("sensor.new", 9),
        )
        assert sorted(restarted.get_config()[key]) == [
            ieee,
            "sensor.fountain",
            "sensor.new",
        ]
        await websocket_coherence_ignored_entity_remove(
            hass, connection, {"id": 10, "entity_id": ieee}
        )
        assert sorted(connection.results[-1][1]["ignored_entity_references"]) == [
            "sensor.fountain",
            "sensor.new",
        ]
        await websocket_coherence_scan(hass, connection, {"id": 7})
        assert connection.results[-1][1]["missing_count"] == 3

    asyncio.run(scenario())


def test_deleted_entities_websocket_returns_newest_fifty(hass, entry):
    """The registry remains the only source of retained deleted entities."""
    base = datetime(2026, 8, 24, 12, 0, tzinfo=UTC)
    hass.entity_registry.deleted_entities = {
        ("sensor", "test", str(index)): SimpleNamespace(
            entity_id=f"sensor.deleted_{index}",
            name=f"Deleted {index}" if index % 2 else None,
            platform="test",
            modified_at=base + timedelta(minutes=index),
        )
        for index in range(52)
    }
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)

    asyncio.run(websocket_deleted_entities_list(hass, connection, {"id": 43}))

    result = connection.results[-1][1]
    assert len(result["entities"]) == 50
    assert result["entities"][0] == {
        "entity_id": "sensor.deleted_51",
        "name": "Deleted 51",
        "platform": "test",
        "deleted_at": "2026-08-24T12:51:00+00:00",
    }
    assert result["entities"][-1]["entity_id"] == "sensor.deleted_2"


def test_admin_recovery_websockets_list_download_and_restore_one_backup(hass, entry):
    """The shared automatic backup endpoints expose YAML and explicit restore."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)

    asyncio.run(websocket_config_recovery_get(hass, connection, {"id": 50}))
    status = connection.results[-1][1]
    assert status["active"] is False
    assert len(status["backups"]) == 1
    backup_id = status["backups"][0]["id"]

    asyncio.run(websocket_config_backup_create(hass, connection, {"id": 53}))
    snapshots = connection.results[-1][1]["backups"]
    assert len(snapshots) == 2
    assert snapshots[0]["id"] != backup_id
    assert snapshots[1] == status["backups"][0]

    asyncio.run(
        websocket_config_backup_download(
            hass, connection, {"id": 51, "backup_id": backup_id}
        )
    )
    assert connection.results[-1][1]["content"] == asyncio.run(
        manager.async_export_config_yaml()
    )

    asyncio.run(
        websocket_config_backup_restore(
            hass,
            connection,
            {"id": 52, "backup_id": backup_id, "confirmed": True},
        )
    )
    assert connection.errors == []
    assert connection.results[-1][1]["config"] == manager.get_config()


def test_coherence_get_websocket_restores_last_result_without_scanning(
    hass, entry, tmp_path, monkeypatch
):
    """Opening the panel retrieves the retained report without a new scan."""
    from custom_components.alert_manager import entity_replacement as module

    hass.config.path = lambda *parts: str(tmp_path.joinpath(*parts))
    monkeypatch.setattr(
        module,
        "_discover_sources",
        lambda *_args, **_kwargs: pytest.fail("A retained report must not scan"),
    )
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)

    asyncio.run(websocket_coherence_get(hass, connection, {"id": 41}))
    assert connection.results == [(41, None)]

    expected = {
        "scanned_at": "2026-08-24T12:00:00+00:00",
        "missing_entity_count": 1,
        "results": [{"entity_id": "sensor.gone", "file": "removed.yaml", "line": 1}],
    }
    hass.data[DATA_COHERENCE_RESULT] = expected
    asyncio.run(websocket_coherence_get(hass, connection, {"id": 42}))

    assert connection.results[-1] == (42, expected)


def test_history_websocket_configuration_and_clear(hass, entry):
    """History reads, bounded updates and clearing use dedicated admin APIs."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)

    asyncio.run(websocket_history_config_get(hass, connection, {"id": 30}))
    assert connection.results[-1] == (
        30,
        {"retention_limit": 100, "enabled": True},
    )
    asyncio.run(
        websocket_history_config_update(
            hass,
            connection,
            {"id": 31, "retention_limit": 0},
        )
    )
    assert connection.results[-1] == (
        31,
        {"retention_limit": 0, "enabled": False},
    )
    asyncio.run(
        websocket_history_config_update(
            hass,
            connection,
            {"id": 34, "retention_limit": 1001},
        )
    )
    assert connection.errors[-1][1] == "invalid_format"
    asyncio.run(websocket_history_list(hass, connection, {"id": 32}))
    assert connection.results[-1][1]["events"] == []
    asyncio.run(
        websocket_history_clear(hass, connection, {"id": 33, "confirmed": True})
    )
    assert connection.results[-1][1]["events"] == []


def test_configuration_export_validation_and_import_round_trip(hass, entry):
    """The WebSocket flow validates before the explicit replacement request."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)

    asyncio.run(websocket_config_export(hass, connection, {"id": 20}))
    exported = connection.results[-1][1]["yaml"]
    assert exported.startswith("version: 2\n")

    asyncio.run(
        websocket_config_import_validate(
            hass,
            connection,
            {"id": 21, "yaml": exported},
        )
    )
    assert connection.results[-1][1]["rules"] == 0

    asyncio.run(
        websocket_config_import(
            hass,
            connection,
            {
                "id": 22,
                "yaml": dump_config_yaml(manager.get_config()),
                "confirmed": True,
            },
        )
    )
    assert connection.results[-1][1]["config"] == manager.get_config()


def test_history_delete_websocket_returns_updated_snapshot(hass, entry):
    """The transport forwards occurrence IDs and returns the updated history."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    received = []
    snapshot = {"events": [], "count": 0, "retention_limit": 100, "enabled": True}

    async def delete_history(event_ids):
        received.extend(event_ids)
        return snapshot

    manager.async_delete_history = delete_history
    asyncio.run(
        websocket_history_delete(
            hass, connection, {"id": 40, "event_ids": ["occurrence"], "confirmed": True}
        )
    )
    assert received == ["occurrence"]
    assert connection.results == [(40, snapshot)]


def test_yaml_preview_and_export_use_executor(hass, entry, monkeypatch):
    """Real WebSocket paths offload YAML but retain HA validation on the loop."""
    import threading

    from custom_components.alert_manager import manager_api

    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    loop_thread = threading.get_ident()
    calls = []
    dump = manager_api.dump_config_yaml
    parse = manager_api.parse_config_yaml
    validate = manager._validate_config_rule_sources

    def tracked_dump(config):
        assert threading.get_ident() != loop_thread
        assert config is not manager.config
        assert config["automatic"] is not manager.config["automatic"]
        calls.append("dump")
        return dump(config)

    def tracked_parse(raw, *args):
        assert threading.get_ident() != loop_thread
        calls.append("parse")
        return parse(raw, *args)

    def tracked_validate(config):
        assert threading.get_ident() == loop_thread
        calls.append("validate")
        return validate(config)

    monkeypatch.setattr(manager_api, "dump_config_yaml", tracked_dump)
    monkeypatch.setattr(manager_api, "parse_config_yaml", tracked_parse)
    monkeypatch.setattr(manager, "_validate_config_rule_sources", tracked_validate)
    asyncio.run(websocket_config_export(hass, connection, {"id": 1}))
    raw = connection.results[-1][1]["yaml"]
    asyncio.run(
        websocket_config_import_validate(hass, connection, {"id": 2, "yaml": raw})
    )
    assert connection.results[-1][1]["rules"] == 0
    assert calls == ["dump", "parse", "validate"]
    assert not connection.errors
    asyncio.run(
        websocket_config_import_validate(hass, connection, {"id": 3, "yaml": "["})
    )
    assert connection.errors[-1][0] == 3


def test_notification_yaml_websocket_returns_validation_error(hass, entry):
    """Invalid draft YAML produces a handled transport error without mutation."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    asyncio.run(
        websocket_notification_yaml_validate(
            hass, connection, {"id": 91, "yaml": "name: [", "profile_id": "draft"}
        )
    )
    assert connection.results == []
    assert connection.errors[0][0:2] == (91, "invalid_format")
    assert manager.config["notification_profiles"] == []


def test_notification_exception_combinations_save_and_survive_restart(hass, entry):
    """The visual editor can save a label pair alongside its individual labels."""

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        hass.data[DATA_MANAGER] = manager
        connection = Connection(admin=True)
        profile = {
            "id": "loic",
            "name": "Loïc",
            "enabled": True,
            "targets": ["notify.phone"],
            "label_ids": [],
            "default_policy": {
                "notify_on_start": True,
                "notify_on_resolved": True,
                "reminder_interval": None,
            },
            "exceptions": [
                {
                    "selector_type": "label",
                    "selector_ids": ["important"],
                    "reminder_interval": 3600,
                },
                {
                    "selector_type": "label",
                    "selector_ids": ["information"],
                    "notify_on_resolved": False,
                    "presentation": "neutral",
                },
            ],
        }
        message = {
            "id": 92,
            "type": "alert_manager/config/update",
            "config": {"notification_profiles": [profile]},
        }
        await websocket_config_update(hass, connection, message)
        assert connection.errors == []
        profile["exceptions"].append(
            {
                "selector_type": "label",
                "selector_ids": ["important", "information"],
                "notify_on_start": True,
                "notify_on_resolved": True,
                "reminder_interval": 3600,
                "presentation": "standard",
            }
        )
        await websocket_config_update(hass, connection, {**message, "id": 93})

        assert connection.errors == []
        saved = connection.results[-1][1]["notification_profiles"]
        assert saved[0]["exceptions"] == profile["exceptions"]
        assert hass.stores["alert_manager"]["config"]["notification_profiles"] == saved
        await manager.async_unload()

        restarted = AlertManager(hass, entry)
        assert await restarted.async_setup() is True
        assert restarted.get_config()["notification_profiles"] == saved
        await restarted.async_unload()

    asyncio.run(scenario())


def test_history_statistics_are_explicitly_requested(hass, entry, monkeypatch):
    """Existing history consumers do not trigger aggregation."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    calls = []

    async def statistics(days):
        calls.append(days)
        return {"days": days, "groups": {}}

    monkeypatch.setattr(manager, "async_history_statistics_snapshot", statistics)
    asyncio.run(websocket_history_list(hass, connection, {"id": 1}))
    assert calls == []
    assert "statistics" not in connection.results[-1][1]
    asyncio.run(
        websocket_history_list(hass, connection, {"id": 2, "statistics_days": 30})
    )
    assert calls == [30]
    assert connection.results[-1][1]["statistics"]["days"] == 30


def test_configuration_field_yaml_websocket_validates_without_saving(hass, entry):
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    for raw in ["entity_overrides: {sensor.test: {delay: 120}}", "entity_overrides: ["]:
        asyncio.run(
            websocket_configuration_field_yaml_validate(
                hass,
                connection,
                {
                    "id": 99,
                    "yaml": raw,
                    "field_id": "entity_overrides",
                    "pack_id": "unavailable",
                },
            )
        )
    assert connection.results == [(99, {"value": {"sensor.test": {"delay": 120}}})]
    assert connection.errors[0][0:2] == (99, "invalid_format")
    assert manager.config["automatic"]["unavailable"]["entity_overrides"] == {}
    unauthorized = Connection(admin=False)
    asyncio.run(
        websocket_configuration_field_yaml_validate(
            hass,
            unauthorized,
            {"id": 99, "yaml": "entity_delays: {}", "field_id": "entity_delays"},
        )
    )
    assert unauthorized.errors[0][1] == "unauthorized"


def test_authenticated_users_can_read_alerts_and_history_only(
    hass, entry, registry_entry
):
    """Reading the dashboard/history never grants configuration or mutation access."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    registry_entry(
        hass,
        "sensor.renamed_alert_count",
        platform="alert_manager",
        unique_id="alert_manager_main_active",
    )
    connection = Connection(admin=False)
    asyncio.run(websocket_alerts_list(hass, connection, {"id": 1}))
    asyncio.run(websocket_history_list(hass, connection, {"id": 2}))
    asyncio.run(
        websocket_history_list(hass, connection, {"id": 3, "statistics_days": 7})
    )
    assert connection.errors == []
    assert connection.results[0][1] == manager.frontend_snapshot()
    assert (
        connection.results[0][1]["entity_ids"]["sensor.alert_manager_main_active"]
        == "sensor.renamed_alert_count"
    )
    assert "entity_ids" not in manager.public_snapshot()
    assert connection.results[1][1] == asyncio.run(manager.async_history_snapshot())
    assert "statistics" in connection.results[2][1]
    assert all("rules" not in payload for _, payload in connection.results)

    module = importlib.import_module("custom_components.alert_manager.websocket")
    protected = [
        command
        for name, command in vars(module).items()
        if name.startswith("websocket_")
        and callable(command)
        and name not in {"websocket_alerts_list", "websocket_history_list"}
    ]
    for index, command in enumerate(protected, start=10):
        asyncio.run(command(hass, connection, {"id": index}))
    assert len(protected) > 25
    assert len(connection.results) == 3
    assert [error[1] for error in connection.errors] == ["unauthorized"] * len(
        protected
    )


def test_label_configuration_payload_after_update_and_import(hass, entry):
    """Panel responses preserve labels through configuration updates and imports."""
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    created = asyncio.run(
        manager.async_create_rule(
            {
                "name": "Maintenance",
                "entity_ids": ["sensor.test"],
                "operator": "equals",
                "value": "on",
                "duration": 0,
                "label_ids": ["maintenance"],
            }
        )
    )
    asyncio.run(
        websocket_config_update(
            hass,
            connection,
            {
                "id": 1,
                "config": {"excluded_labels": ["maintenance"]},
            },
        )
    )
    assert connection.results[-1][1]["excluded_labels"] == ["maintenance"]
    config = manager.get_config()
    config["excluded_labels"] = ["other"]
    asyncio.run(
        websocket_config_import(
            hass,
            connection,
            {
                "id": 2,
                "yaml": dump_config_yaml(config),
                "confirmed": True,
            },
        )
    )
    assert connection.errors == []
    assert connection.results[-1][1]["config"]["excluded_labels"] == ["other"]
    assert manager.config["rules"][0]["id"] == created["id"]
    assert "level" not in manager.config["rules"][0]
    assert "level:" not in asyncio.run(manager.async_export_config_yaml())


def test_explicit_null_automatic_rejected_before_config_merge(hass, entry):
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    before = manager.get_config()
    changes = {"automatic": None, "pending_display_delay": 123}
    with pytest.raises(ValueError, match="automatic must be an object"):
        asyncio.run(manager.async_update_config(changes))
    connection = Connection(admin=True)
    asyncio.run(
        websocket_config_update(hass, connection, {"id": 13, "config": changes})
    )
    assert connection.errors == [(13, "invalid_format", "automatic must be an object")]
    assert not connection.results
    assert manager.get_config() == before
