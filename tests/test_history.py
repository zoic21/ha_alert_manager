"""Persistent resolved-alert history, retention and isolation tests."""

from __future__ import annotations

import asyncio
from copy import deepcopy
from dataclasses import asdict, replace
from datetime import UTC, datetime, timedelta
from threading import get_ident
from unittest.mock import AsyncMock

import pytest
from homeassistant.exceptions import ConfigEntryNotReady
from pack_test_helpers import automatic_settings

from custom_components.alert_manager.const import (
    DEFAULT_HISTORY_LIMIT,
    EVENT_ALERT_RESOLVED,
    HISTORY_STORAGE_KEY,
)
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.models import AlertStatus
from custom_components.alert_manager.yaml_io import dump_config_yaml


def run(coroutine):
    return asyncio.run(coroutine)


def make_manager(hass, entry):
    manager = AlertManager(hass, entry)
    run(manager.async_setup())
    return manager


def _resolve_unavailable(manager, hass, set_now, at, entity_id="sensor.test"):
    set_now(at)
    hass.states.set(entity_id, "unavailable", {"friendly_name": "Archived name"})
    run(manager.async_evaluate_entity(entity_id))
    assert manager.records[f"unavailable:{entity_id}"].status is AlertStatus.ACTIVE
    set_now(at + timedelta(seconds=30))
    hass.states.set(entity_id, "ok", {"friendly_name": "Current name"})
    run(manager.async_evaluate_entity(entity_id))


def test_active_resolution_preserves_snapshot_acknowledgement_and_persists(
    hass, entry, set_now, registry_entry, device_entry
):
    """A resolved active rule freezes all useful data across a reload."""
    start = datetime(2026, 8, 26, 12, tzinfo=UTC)
    set_now(start)
    device = device_entry(hass, name="Rack probe", area_id="rack")
    hass.area_registry.entries["rack"] = type("Area", (), {"name": "Server room"})()
    registry_entry(
        hass,
        "sensor.rack_temperature",
        platform="mqtt",
        device_id=device.id,
    )
    hass.states.set(
        "sensor.rack_temperature",
        "34.5",
        {"friendly_name": "Rack temperature", "unit_of_measurement": "°C"},
    )
    manager = make_manager(hass, entry)
    rule = run(
        manager.async_create_rule(
            {
                "name": "Rack too hot",
                "entity_ids": ["sensor.rack_temperature"],
                "operator": "above",
                "value": 33,
                "duration": 0,
                "source": "state",
                "message": "Cool the rack",
            }
        )
    )
    alert_id = f"rule:{rule['id']}:sensor.rack_temperature"
    run(manager.async_acknowledge(alert_id, "Loïc"))
    set_now(start + timedelta(seconds=75))
    hass.states.set(
        "sensor.rack_temperature",
        "30",
        {"friendly_name": "Renamed later", "unit_of_measurement": "°C"},
    )
    run(manager.async_evaluate_entity("sensor.rack_temperature"))

    assert manager.records == {}
    assert len(manager.history) == 1
    event = run(manager.async_history_snapshot())["events"][0]
    assert event == hass.stores[HISTORY_STORAGE_KEY]["events"][0]
    assert event["id"] == alert_id
    assert event["rule_id"] == rule["id"]
    assert event["rule_name"] == "Rack too hot"
    assert event["entity_name"] == "Rack temperature"
    assert event["device_name"] == "Rack probe"
    assert event["area"] == "Server room"
    assert event["message"] == "Cool the rack"
    assert event["trigger_value"] == "34.5"
    assert event["source"] == "value"
    assert event["operator"] == "above"
    assert event["comparison_value"] == 33
    assert event["attribute"] is None
    assert event["final_status"] == "resolved"
    assert event["acknowledged"] is True
    assert event["acknowledged_by"] == "Loïc"
    assert event["acknowledged_at"] == start.isoformat()
    assert event["pending_duration_seconds"] == 0
    assert event["active_duration_seconds"] == 75
    assert event["total_duration_seconds"] == 75

    reloaded = make_manager(hass, entry)
    assert run(reloaded.async_history_snapshot())["events"] == [event]


def test_pending_cancellation_is_not_archived(hass, entry):
    """A condition recovered before activation leaves no history event."""
    hass.states.set("sensor.test", "unavailable")
    manager = make_manager(hass, entry)
    hass.states.set("sensor.test", "ok")
    run(manager.async_evaluate_entity("sensor.test"))
    assert manager.records == {}
    assert run(manager.async_history_snapshot())["events"] == []
    assert manager._pending_history == []
    assert hass.stores.get(HISTORY_STORAGE_KEY, {"events": []})["events"] == []


def test_experimental_cancelled_history_entries_are_removed_on_load(
    hass, entry, set_now
):
    """The dev1 cancelled status is migrated out of persisted history."""
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    _resolve_unavailable(
        manager,
        hass,
        set_now,
        datetime(2026, 8, 26, 9, tzinfo=UTC),
        "sensor.legacy_cancelled",
    )
    legacy = manager.history[0].as_dict()
    legacy["final_status"] = "cancelled"
    hass.stores[HISTORY_STORAGE_KEY] = {"events": [legacy]}

    reloaded = make_manager(hass, entry)

    assert reloaded.history == []
    assert hass.stores[HISTORY_STORAGE_KEY] == {"events": []}


def test_retention_default_limit_zero_and_deterministic_trimming(hass, entry, set_now):
    """Newest events win on insert and on an immediate limit reduction."""
    manager = make_manager(hass, entry)
    assert manager.get_history_config() == {
        "retention_limit": DEFAULT_HISTORY_LIMIT,
        "enabled": True,
    }
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    start = datetime(2026, 8, 26, 10, tzinfo=UTC)
    for index in range(3):
        _resolve_unavailable(
            manager,
            hass,
            set_now,
            start + timedelta(minutes=index),
            f"sensor.test_{index}",
        )
    assert [event.id for event in manager.history] == [
        "unavailable:sensor.test_2",
        "unavailable:sensor.test_1",
        "unavailable:sensor.test_0",
    ]

    assert run(manager.async_set_history_limit(2))["retention_limit"] == 2
    assert [event.id for event in manager.history] == [
        "unavailable:sensor.test_2",
        "unavailable:sensor.test_1",
    ]
    run(manager.async_set_history_limit(1))
    assert [event.id for event in manager.history] == ["unavailable:sensor.test_2"]

    run(manager.async_set_history_limit(0))
    assert manager.history == []
    assert manager.get_history_config()["enabled"] is False
    _resolve_unavailable(
        manager,
        hass,
        set_now,
        start + timedelta(hours=1),
        "sensor.disabled_history",
    )
    assert manager.history == []
    assert hass.stores[HISTORY_STORAGE_KEY] == {"events": []}


def test_clear_history_preserves_all_runtime_partitions(hass, entry, set_now):
    """History deletion never changes active, pending or acknowledged alerts."""
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    start = datetime(2026, 8, 26, 14, tzinfo=UTC)
    _resolve_unavailable(manager, hass, set_now, start, "sensor.archived")

    hass.states.set("sensor.active", "unavailable")
    run(manager.async_evaluate_entity("sensor.active"))
    hass.states.set("sensor.acknowledged", "unavailable")
    run(manager.async_evaluate_entity("sensor.acknowledged"))
    run(manager.async_acknowledge("unavailable:sensor.acknowledged", "Loïc"))
    run(
        manager.async_update_config(
            {
                **automatic_settings(delays={"sensor.pending": 900}),
                "pending_display_delay": 0,
            }
        )
    )
    hass.states.set("sensor.pending", "unavailable")
    run(manager.async_evaluate_entity("sensor.pending"))
    before = deepcopy(manager.records)

    result = run(manager.async_clear_history())
    assert result["events"] == []
    assert manager.records == before
    snapshot = manager.public_snapshot()
    assert snapshot["active_count"] == 1
    assert snapshot["acknowledge_count"] == 1
    assert snapshot["pending_count"] == 1


def test_history_write_failure_does_not_block_business_resolution(hass, entry, set_now):
    """The resolved event and runtime removal survive a history-store failure."""
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    hass.states.set("sensor.test", "unavailable")
    run(manager.async_evaluate_entity("sensor.test"))

    async def fail_history(_entries):
        raise OSError("history unavailable")

    manager.history_storage.async_save = fail_history
    set_now(datetime(2026, 8, 26, 16, tzinfo=UTC))
    hass.states.set("sensor.test", "ok")
    run(manager.async_evaluate_entity("sensor.test"))

    assert manager.records == {}
    assert manager.history == []
    assert len(manager._pending_history) == 1
    assert any(event == EVENT_ALERT_RESOLVED for event, _data in hass.bus.fired)


def test_concurrent_history_flush_preserves_later_resolution(hass, entry):
    """A completed archive removes only resolutions included in its write."""

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}})
        entity_ids = ("sensor.first", "sensor.second")
        for entity_id in entity_ids:
            hass.states.set(entity_id, "unavailable")
            await manager.async_evaluate_entity(entity_id)

        original_save = manager.history_storage.async_save
        first_write_started = asyncio.Event()
        release_first_write = asyncio.Event()
        save_calls = 0

        async def controlled_save(entries):
            nonlocal save_calls
            save_calls += 1
            if save_calls == 1:
                first_write_started.set()
                await release_first_write.wait()
            await original_save(entries)

        manager.history_storage.async_save = controlled_save
        hass.states.set(entity_ids[0], "ok")
        global_evaluation = asyncio.create_task(manager.async_evaluate_all())
        await first_write_started.wait()

        hass.states.set(entity_ids[1], "ok")
        state_evaluation = asyncio.create_task(
            manager.async_evaluate_entity(entity_ids[1])
        )
        await asyncio.sleep(0)

        assert len(manager._pending_history) == 2
        assert save_calls == 1
        assert not state_evaluation.done()

        release_first_write.set()
        await asyncio.gather(global_evaluation, state_evaluation)

        expected_ids = {f"unavailable:{entity_id}" for entity_id in entity_ids}
        assert {event.id for event in manager.history} == expected_ids
        assert {
            event["id"] for event in hass.stores[HISTORY_STORAGE_KEY]["events"]
        } == expected_ids
        assert manager._pending_history == []
        assert save_calls == 2

    asyncio.run(scenario())


def test_yaml_export_import_excludes_history_and_preserves_local_retention(hass, entry):
    """History data and retention are outside the V1.5 YAML interchange."""
    manager = make_manager(hass, entry)
    run(manager.async_set_history_limit(42))
    exported = run(manager.async_export_config_yaml())
    assert "history" not in exported
    assert "retention" not in exported
    imported = run(manager.async_import_config(dump_config_yaml(manager.get_config())))
    assert imported["config"]["history_limit"] == 42
    assert manager.get_history_config()["retention_limit"] == 42


def test_delete_history_targets_occurrence_and_preserves_live_alerts(
    hass, entry, set_now
):
    """Deleting one repeat leaves other occurrences and live records untouched."""
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    start = datetime(2026, 8, 26, 12, tzinfo=UTC)
    _resolve_unavailable(manager, hass, set_now, start)
    _resolve_unavailable(manager, hass, set_now, start + timedelta(minutes=1))
    removed, retained = manager.history
    hass.states.set("sensor.test", "unavailable")
    run(manager.async_evaluate_entity("sensor.test"))
    records = deepcopy(manager.records)
    result = run(manager.async_delete_history([removed.event_id, "expired"]))
    assert [event["event_id"] for event in result["events"]] == [retained.event_id]
    assert manager.records == records
    assert hass.stores[HISTORY_STORAGE_KEY]["events"] == result["events"]
    assert run(manager.async_delete_history([removed.event_id])) == result


def test_delete_history_save_failure_preserves_entries(hass, entry, set_now):
    """A failed delete leaves the stored and visible history unchanged."""
    import pytest

    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    _resolve_unavailable(manager, hass, set_now, datetime(2026, 8, 26, 12, tzinfo=UTC))
    before = run(manager.async_history_snapshot())

    async def fail_save(entries):
        raise OSError("disk full")

    manager.history_storage.async_save = fail_save
    with pytest.raises(OSError, match="disk full"):
        run(manager.async_delete_history([manager.history[0].event_id]))
    assert run(manager.async_history_snapshot()) == before
    assert hass.stores[HISTORY_STORAGE_KEY]["events"] == before["events"]


def test_delete_history_serializes_with_new_archive(hass, entry):
    """A resolution arriving during deletion is retained after both writes."""

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}})
        for entity_id in ("sensor.first", "sensor.second"):
            hass.states.set(entity_id, "unavailable")
            await manager.async_evaluate_entity(entity_id)
        hass.states.set("sensor.first", "ok")
        await manager.async_evaluate_entity("sensor.first")
        removed_id = manager.history[0].event_id
        original_save = manager.history_storage.async_save
        saving = asyncio.Event()
        release = asyncio.Event()

        async def controlled_save(entries):
            if not entries:
                saving.set()
                await release.wait()
            await original_save(entries)

        manager.history_storage.async_save = controlled_save
        deleting = asyncio.create_task(manager.async_delete_history([removed_id]))
        await saving.wait()
        hass.states.set("sensor.second", "ok")
        resolving = asyncio.create_task(manager.async_evaluate_entity("sensor.second"))
        await asyncio.sleep(0)
        assert manager._pending_history
        assert not resolving.done()
        release.set()
        await asyncio.gather(deleting, resolving)
        assert [e.entity_id for e in manager.history] == ["sensor.second"]
        assert (
            hass.stores[HISTORY_STORAGE_KEY]["events"]
            == (await manager.async_history_snapshot())["events"]
        )
        assert manager._pending_history == []

    run(scenario())


def test_statistics_pack_rule_and_profile_associations(hass, entry, set_now):
    """Separate detectors and deduplicate associated profiles, even unsent ones."""
    from custom_components.alert_manager.history_statistics import aggregate_history

    now = datetime(2026, 9, 8, 12, tzinfo=UTC)
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    _resolve_unavailable(manager, hass, set_now, now - timedelta(hours=1))
    base = manager.history[0]
    notifications = {
        "alert": {"count": 0, "profiles": {"p1": "Matched only"}},
        "reminder": {"count": 3, "profiles": {"p1": "Matched only", "p3": "Reminder"}},
        "resolved": {"count": 8, "profiles": {"p1": "Matched only", "p2": "Other"}},
    }
    events = (
        replace(base, notifications=notifications),
        replace(base, type="rule", rule_id="custom", rule_name="Custom"),
        replace(base, active_at=now, resolved_at=now, notifications=notifications),
    )
    groups = aggregate_history(events, 7, now)["groups"]
    assert [row["id"] for row in groups["pack"]] == [base.rule_id]
    assert [row["id"] for row in groups["custom_rule"]] == ["custom"]
    assert groups["profile"] == [
        {"id": "p1", "name": "Matched only", "occurrences": 1},
        {"id": "p2", "name": "Other", "occurrences": 1},
        {"id": "p3", "name": "Reminder", "occurrences": 1},
    ]
    assert notifications["resolved"]["count"] == 8


def test_recurrence_statistics_period_overlap_and_group_identity(hass, entry, set_now):
    """Clip active time, count instantaneous events, and group by stable IDs."""
    from custom_components.alert_manager.history_statistics import aggregate_history

    now = datetime(2026, 9, 8, 12, tzinfo=UTC)
    start = now - timedelta(days=7)
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    _resolve_unavailable(manager, hass, set_now, now - timedelta(hours=1))
    base = manager.history[0]
    events = (
        replace(
            base,
            active_at=start - timedelta(days=2),
            resolved_at=start + timedelta(hours=1),
        ),
        replace(
            base, active_at=now - timedelta(hours=1), resolved_at=now, acknowledged=True
        ),
        replace(base, active_at=start, resolved_at=start),
        replace(base, active_at=start - timedelta(days=1), resolved_at=start),
        replace(base, active_at=now, resolved_at=now),
        replace(
            base,
            id="other",
            entity_id="sensor.other",
            rule_id="other-rule",
            device_id="other-device",
            integration="mqtt",
            active_at=start,
            resolved_at=start + timedelta(seconds=60),
        ),
    )
    result = aggregate_history(events, 7, now)
    assert result["occurrences"] == 4
    assert result["total_duration_seconds"] == 7260
    row = result["groups"]["alert"][0]
    assert row["id"] == base.id
    assert row["occurrences"] == 3
    assert row["total_duration_seconds"] == 7200
    assert row["average_duration_seconds"] == 2400
    for kind in ("alert", "entity", "device", "integration", "rule"):
        assert len(result["groups"][kind]) == 2
        assert sum(row["occurrences"] for row in result["groups"][kind]) == 4
    assert aggregate_history(events, 30, now)["occurrences"] == 5
    assert aggregate_history((), 7, now)["groups"]["entity"] == []
    assert events[0].active_at == start - timedelta(days=2)


def test_recurrence_statistics_snapshot_uses_executor_and_retained_history(
    hass, entry, set_now, monkeypatch
):
    """No second store: deletion is immediately reflected in the next request."""
    import pytest

    from custom_components.alert_manager.history_statistics import aggregate_history

    now = datetime(2026, 9, 8, 12, tzinfo=UTC)
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    _resolve_unavailable(manager, hass, set_now, now - timedelta(hours=1))
    calls = []
    original = hass.async_add_executor_job

    async def executor(function, *args):
        calls.append((function, args))
        return await original(function, *args)

    monkeypatch.setattr(hass, "async_add_executor_job", executor)
    result = run(manager.async_history_statistics_snapshot(7))
    assert calls[0][0] is aggregate_history
    assert isinstance(calls[0][1][0], tuple)
    assert result["occurrences"] == 1
    run(manager.async_clear_history())
    assert run(manager.async_history_statistics_snapshot(7))["occurrences"] == 0
    with pytest.raises(ValueError):
        run(manager.async_history_statistics_snapshot(365))


def test_history_serialization_preserves_fields_and_detaches_nested_values(
    hass, entry, set_now
):
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    start = datetime(2026, 8, 26, 12, tzinfo=UTC)
    _resolve_unavailable(manager, hass, set_now, start)
    item = replace(
        manager.history[0],
        acknowledged=True,
        acknowledged_at=start,
        trigger_value={"samples": [1, 2]},
        notifications={"alert": {"profiles": {"p": "Phone"}}},
        labels=["energy"],
        label_metadata=[{"name": "Energy"}],
    )
    expected = asdict(item)
    for name in ("detected_at", "active_at", "resolved_at", "acknowledged_at"):
        expected[name] = expected[name].isoformat()
    result = item.as_dict()
    assert result == expected
    result["trigger_value"]["samples"].clear()
    result["notifications"]["alert"]["profiles"].clear()
    result["labels"].append("other")
    result["label_metadata"][0]["name"] = "Changed"
    assert item.as_dict() == expected


def test_large_history_storage_and_reads_use_detached_executor_snapshots(
    hass, entry, set_now, monkeypatch
):
    """Sorting, deduplication and hydration run off-loop on stable input."""
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    _resolve_unavailable(manager, hass, set_now, datetime(2026, 8, 26, 12, tzinfo=UTC))
    event = manager.history[0]
    entries = [replace(event, event_id=f"{i:032x}") for i in range(100)]
    manager.history = [*entries, entries[0]]
    original = hass.async_add_executor_job
    calls = []

    async def executor(function, *args):
        loop_thread = get_ident()

        def run_in_worker():
            assert get_ident() != loop_thread
            return function(*args)

        calls.append((function, args))
        return await original(run_in_worker)

    monkeypatch.setattr(hass, "async_add_executor_job", executor)
    run(manager.history_storage.async_save(manager.history))
    read = run(manager.async_history_snapshot())
    restored, changed = run(manager.history_storage.async_load())
    assert len(calls) == 3
    assert calls[0][0] is calls[1][0]
    assert isinstance(calls[0][1][0], tuple)
    assert isinstance(calls[1][1][0], tuple)
    assert not changed
    assert restored == list(reversed(entries))
    assert read["count"] == 100
    assert read["events"] == hass.stores[HISTORY_STORAGE_KEY]["events"]
    assert read["events"] == [item.as_dict() for item in restored]


def test_history_and_statistics_stay_consistent_during_concurrent_clear(
    hass, entry, set_now, monkeypatch
):
    """All parts of an in-flight response describe the same retained occurrences."""
    manager = make_manager(hass, entry)
    run(manager.async_update_config({"automatic": {"unavailable": {"delay": 0}}}))
    _resolve_unavailable(manager, hass, set_now, datetime(2026, 8, 26, 12, tzinfo=UTC))
    manager.history = [
        replace(manager.history[0], event_id=f"{i:032x}") for i in range(100)
    ]
    original = hass.async_add_executor_job

    async def scenario():
        started = asyncio.Event()
        release = asyncio.Event()

        async def hold(function, *args):
            started.set()
            await release.wait()
            return await original(function, *args)

        monkeypatch.setattr(hass, "async_add_executor_job", hold)
        read = asyncio.create_task(manager.async_history_snapshot(7))
        await asyncio.wait_for(started.wait(), timeout=2)
        cleared = await manager.async_clear_history()
        release.set()
        result = await read
        assert result["statistics"]["occurrences"] == result["count"] == 100
        assert len(result["events"]) == 100
        assert cleared["count"] == 0
        assert not manager.history

    run(scenario())


@pytest.mark.parametrize("recovery", [False, True])
def test_unreadable_history_requests_retry_before_writes_and_listeners(
    hass, entry, set_now, recovery
):
    manager = make_manager(hass, entry)
    run(manager.async_update_config(automatic_settings(delay=0)))
    _resolve_unavailable(manager, hass, set_now, datetime(2026, 8, 26, tzinfo=UTC))
    run(manager.async_unload())
    if recovery:
        hass.stores["alert_manager"]["config"]["rules"] = [{"id": "bad"}]
    original = deepcopy(hass.stores)
    failed = AlertManager(hass, entry)
    failed.history_storage.async_load = AsyncMock(side_effect=OSError("unreadable"))
    with pytest.raises(ConfigEntryNotReady, match="history"):
        run(failed.async_setup())
    assert not failed._unsubscribers and not failed._persistence_ready
    run(failed.async_unload())
    assert hass.stores == original
    restored = make_manager(hass, entry)
    assert restored.recovery_active is recovery
    assert restored.history == manager.history


def test_pending_history_failures_trim_arrivals_and_restore_limits(
    hass, entry, set_now, monkeypatch
):
    manager = make_manager(hass, entry)
    run(manager.async_update_config(automatic_settings(delay=0)))
    run(manager.async_set_history_limit(3))
    start = datetime(2026, 8, 26, 10, tzinfo=UTC)
    with monkeypatch.context() as patch:
        patch.setattr(
            manager.history_storage,
            "async_save",
            AsyncMock(side_effect=OSError("offline")),
        )
        for index in range(10):
            _resolve_unavailable(
                manager,
                hass,
                set_now,
                start + timedelta(minutes=index),
                f"sensor.target_{index}",
            )
            assert len(manager._pending_history) <= 3
        assert [event.id for event in manager._pending_history] == [
            f"unavailable:sensor.target_{index}" for index in (9, 8, 7)
        ]
        latest = manager._pending_history[0]
        tied = [replace(latest, event_id=f"{i:032x}") for i in range(6)]

        async def fail_after_more_events(_entries):
            manager._pending_history.extend(tied[1:])
            raise OSError("history temporarily unavailable")

        manager._pending_history = tied[:1]
        patch.setattr(manager.history_storage, "async_save", fail_after_more_events)
        run(manager._async_flush_history())
        assert manager._pending_history == tied[5:2:-1]
        patch.setattr(
            manager.storage,
            "async_save",
            AsyncMock(side_effect=OSError("config unavailable")),
        )
        with pytest.raises(OSError):
            run(manager.async_set_history_limit(1))
        assert manager._pending_history == tied[5:2:-1]
        assert manager.config["history_limit"] == 3

    run(manager.async_set_history_limit(2))
    assert manager._pending_history == tied[5:3:-1]
    run(manager._async_save_state())
    assert manager.history == tied[5:3:-1]
    assert not manager._pending_history
    manager._pending_history = tied[:2]
    run(manager.async_set_history_limit(0))
    assert not manager._pending_history and not manager.history


def test_failed_retention_change_keeps_events_queued_during_persistence(
    hass, entry, set_now, monkeypatch
):
    manager = make_manager(hass, entry)
    run(manager.async_update_config(automatic_settings(delay=0)))
    _resolve_unavailable(manager, hass, set_now, datetime(2026, 8, 26, tzinfo=UTC))
    before, during = [replace(manager.history[0], event_id=f"{i:032x}") for i in [1, 2]]
    manager._pending_history = [before]

    async def fail(*args):
        manager._pending_history.append(during)
        raise OSError("failed to commit retention")

    monkeypatch.setattr(manager, "_async_save_main_store", fail)
    with pytest.raises(OSError):
        run(manager.async_set_history_limit(0))
    assert manager.config["history_limit"] == DEFAULT_HISTORY_LIMIT
    assert manager._pending_history == [before, during]
    assert len(manager.history) == len(hass.stores[HISTORY_STORAGE_KEY]["events"]) == 1
