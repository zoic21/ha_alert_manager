"""Flapping occurrence memory, activation and resolution tests."""

from __future__ import annotations

import asyncio
from copy import deepcopy
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest
from homeassistant.core import CoreState, Event

from custom_components.alert_manager import manager_runtime
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.models import AlertDetails, AlertStatus
from custom_components.alert_manager.packs import flapping
from custom_components.alert_manager.packs.base import PackOccurrence
from custom_components.alert_manager.runtime_phase import RuntimePhase

PACK = flapping.PACK


@pytest.mark.parametrize(
    "last",
    [None, 42, "not a timestamp", "2026-01-02T03:04:05", "9999-12-31T23:59:59Z"],
)
def test_invalid_persisted_evidence_cannot_move_a_quiet_deadline(last):
    assert flapping.recovery_deadline({"last_occurrence": last}, 60) is None


def test_recovery_uses_the_original_occurrence_instant():
    params = {"last_occurrence": "2026-07-14T01:02:03+02:00"}
    assert flapping.recovery_deadline(params, 120) == datetime(
        2026, 7, 13, 23, 4, 3, tzinfo=UTC
    )


def run(coroutine):
    return asyncio.run(coroutine)


def make_manager(hass, entry):
    manager = AlertManager(hass, entry)
    run(manager.async_setup())
    return manager


def fire_startup_reconciliation(hass):
    """Run the live one-shot reconciliation timer."""
    timer = next(
        timer
        for timer in hass.timers
        if not timer["cancelled"]
        and "_schedule_startup_reconciliation" in timer["action"].__qualname__
    )
    timer["cancelled"] = True
    timer["action"](timer["point"])


def configure(
    manager,
    *,
    occurrences=3,
    window=3600,
    recovery=1800,
    overrides=None,
    source_packs=None,
):
    flapping_config = {
        "enabled": True,
        "occurrences": occurrences,
        "window": window,
        "recovery": recovery,
        "entity_overrides": overrides or {},
    }
    if source_packs is not None:
        flapping_config["source_packs"] = source_packs
    run(manager.async_update_config({"automatic": {"flapping": flapping_config}}))


def live_state(manager, hass, entity_id, value, attributes=None):
    """Send one state transition through the normal live evaluation batch."""

    async def transition():
        old_state = hass.states.get(entity_id)
        new_state = hass.states.set(entity_id, value, attributes)
        manager._state_changed(
            Event(
                {
                    "entity_id": entity_id,
                    "old_state": old_state,
                    "new_state": new_state,
                }
            )
        )
        await asyncio.sleep(0)
        await asyncio.sleep(0)

    run(transition())


def occurrence(
    manager, hass, set_now, when, entity_id="sensor.test", *, attributes=None
):
    set_now(when)
    live_state(manager, hass, entity_id, "unavailable", attributes)
    live_state(manager, hass, entity_id, "ok", attributes)


def test_threshold_activates_immediately_without_flapping_pending(hass, entry, set_now):
    """The Nth short pending source occurrence emits an immediate active alert."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=3)

    occurrence(manager, hass, set_now, start)
    occurrence(manager, hass, set_now, start + timedelta(minutes=5))
    assert not [
        record
        for record in manager.records.values()
        if record.details.type == "flapping"
    ]

    occurrence(manager, hass, set_now, start + timedelta(minutes=10))
    alert_id = "flapping:unavailable:sensor.test"
    record = manager.records[alert_id]
    assert record.status is AlertStatus.ACTIVE
    assert record.active_since == start + timedelta(minutes=10)
    assert record.delay == 0
    assert record.expires_at == start + timedelta(minutes=40)
    assert not [
        item
        for item in manager.public_snapshot()["pending"]
        if item["type"] == "flapping"
    ]
    assert manager.history == []
    assert len(manager._pack_runtime["flapping"]["unavailable:sensor.test"]) == 3


@pytest.mark.parametrize("custom_rule", [False, True])
def test_flapping_owns_labels_on_creation_refresh_and_restart(
    hass, entry, set_now, custom_rule
):
    """Generated alerts use their pack labels even when the source is a rule."""
    start = datetime(2026, 9, 7, 12, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2)
    run(
        manager.async_update_config(
            {
                "automatic": {
                    "flapping": {"label_ids": ["instability"]},
                    "unavailable": {"label_ids": ["availability"]},
                },
            }
        )
    )
    source_id = "unavailable:sensor.test"
    bad_state = "unavailable"
    if custom_rule:
        rule = run(
            manager.async_create_rule(
                {
                    "name": "Source",
                    "entity_ids": ["sensor.test"],
                    "operator": "equals",
                    "value": "bad",
                    "duration": 900,
                    "flapping_enabled": True,
                    "label_ids": ["source"],
                }
            )
        )
        source_id = f"rule:{rule['id']}:sensor.test"
        bad_state = "bad"
    for offset in (0, 10):
        set_now(start + timedelta(seconds=offset))
        live_state(manager, hass, "sensor.test", bad_state)
        live_state(manager, hass, "sensor.test", "ok")
    alert_id = f"flapping:{source_id}"
    record = manager.records[alert_id]
    assert record.details.labels == ["instability"]
    detected_at = record.detected_at
    run(
        manager.async_update_config(
            {
                "automatic": {
                    "flapping": {"label_ids": ["updated"]},
                }
            }
        )
    )
    assert record.details.labels == ["updated"]
    set_now(start + timedelta(seconds=20))
    live_state(manager, hass, "sensor.test", bad_state)
    live_state(manager, hass, "sensor.test", "ok")
    assert record.details.labels == ["updated"]
    assert record.detected_at == detected_at
    # Simulate an occurrence persisted by rc.16 with inherited source labels.
    record.details.labels = ["legacy_source"]
    run(manager.async_unload())
    restored = make_manager(hass, entry)
    assert restored.records[alert_id].details.labels == ["updated"]
    assert restored.records[alert_id].detected_at == detected_at
    assert hass.stores["alert_manager"]["alerts"][alert_id]["details"]["labels"] == [
        "updated"
    ]
    run(restored.async_unload())


def test_live_state_batch_observes_once_and_uses_one_store_write(hass, entry, set_now):
    """The existing state batch persists its source and flapping changes together."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    old_state = hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2)

    async def transition(value, old, when):
        set_now(when)
        new = hass.states.set("sensor.test", value)
        before = hass.store_save_count
        manager._state_changed(
            Event(
                {
                    "entity_id": "sensor.test",
                    "old_state": old,
                    "new_state": new,
                }
            )
        )
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        return new, hass.store_save_count - before

    first, writes = run(transition("unavailable", old_state, start))
    assert writes == 1
    stored_sources = hass.stores["alert_manager"]["pack_runtime"]["flapping"]
    assert stored_sources["unavailable:sensor.test"] == [start.timestamp()]
    normal, _writes = run(transition("ok", first, start + timedelta(seconds=1)))
    _second, writes = run(
        transition("unavailable", normal, start + timedelta(seconds=2))
    )
    assert writes == 1
    assert "flapping:unavailable:sensor.test" in manager.records


def test_occurrence_pack_runs_once_after_every_entity_in_batch(
    hass, entry, set_now, monkeypatch
):
    """Occurrence packs receive one complete callback after source evaluation."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.one", "ok")
    hass.states.set("sensor.two", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=3)
    calls = []
    original_handler = PACK.occurrence_batch_handler
    assert original_handler is not None

    def handler(hass_arg, occurrences, config, data):
        calls.append(occurrences)
        return original_handler(hass_arg, occurrences, config, data)

    wrapped_pack = replace(PACK, occurrence_batch_handler=handler)
    monkeypatch.setattr(
        manager_runtime,
        "OCCURRENCE_PACKS",
        tuple(
            wrapped_pack if pack.id == wrapped_pack.id else pack
            for pack in manager_runtime.OCCURRENCE_PACKS
        ),
    )

    async def transition_burst():
        for entity_id in ("sensor.one", "sensor.two"):
            old_state = hass.states.get(entity_id)
            new_state = hass.states.set(entity_id, "unavailable")
            manager._state_changed(
                Event(
                    {
                        "entity_id": entity_id,
                        "old_state": old_state,
                        "new_state": new_state,
                    }
                )
            )
        await asyncio.sleep(0)
        await asyncio.sleep(0)

    run(transition_burst())
    assert len(calls) == 1
    snapshot = calls[0][0].active_alert_ids
    assert isinstance(snapshot, frozenset)
    assert snapshot == frozenset(manager.records)
    assert all(item.active_alert_ids is snapshot for item in calls[0])
    manager.records.clear()
    assert snapshot == {"unavailable:sensor.one", "unavailable:sensor.two"}
    assert {item.source.id for item in calls[0]} == {
        "unavailable:sensor.one",
        "unavailable:sensor.two",
    }


def test_disabled_occurrence_pack_adds_no_work_to_source_creation(
    hass, entry, set_now, monkeypatch
):
    """No occurrence objects are built while every consumer is disabled."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)

    def unexpected_occurrence(**_kwargs):
        raise AssertionError("disabled occurrence pack entered the hot path")

    monkeypatch.setattr(manager_runtime, "PackOccurrence", unexpected_occurrence)
    live_state(manager, hass, "sensor.test", "unavailable")

    assert "unavailable:sensor.test" in manager.records
    assert not manager._pack_runtime.get("flapping")


def test_old_occurrences_leave_the_window(hass, entry, set_now):
    """Only occurrences inside the configured rolling window count."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=3, window=60)

    occurrence(manager, hass, set_now, start)
    occurrence(manager, hass, set_now, start + timedelta(seconds=10))
    occurrence(manager, hass, set_now, start + timedelta(seconds=71))
    assert "flapping:unavailable:sensor.test" not in manager.records
    stored = manager._pack_runtime["flapping"]["unavailable:sensor.test"]
    assert len(stored) == 1


def test_rule_and_pack_source_ids_are_independent(hass, entry, set_now):
    """Rules and automatic packs never share a counter for the same entity."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2)
    first = run(
        manager.async_create_rule(
            {
                "name": "Rule one",
                "entity_ids": ["sensor.test"],
                "operator": "equals",
                "value": "bad",
                "duration": 900,
                "flapping_enabled": True,
            }
        )
    )
    second = run(
        manager.async_create_rule(
            {
                "name": "Rule two",
                "entity_ids": ["sensor.test"],
                "operator": "equals",
                "value": "bad",
                "duration": 900,
                "flapping_enabled": True,
            }
        )
    )

    for offset in (0, 30):
        set_now(start + timedelta(seconds=offset))
        live_state(manager, hass, "sensor.test", "bad")
        live_state(manager, hass, "sensor.test", "ok")

    assert f"flapping:rule:{first['id']}:sensor.test" in manager.records
    assert f"flapping:rule:{second['id']}:sensor.test" in manager.records

    for offset, value in (
        (60, "unavailable"),
        (61, "ok"),
        (90, "unavailable"),
        (91, "ok"),
    ):
        set_now(start + timedelta(seconds=offset))
        live_state(manager, hass, "sensor.test", value)
    assert "flapping:unavailable:sensor.test" in manager.records


def test_two_automatic_packs_on_one_entity_are_independent(hass, entry, set_now):
    """Different automatic source IDs retain distinct counters."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    attributes = {"device_class": "battery"}
    set_now(start)
    hass.states.set("sensor.test", "50", attributes)
    manager = make_manager(hass, entry)
    configure(
        manager,
        occurrences=2,
        source_packs={
            "unavailable": {"occurrences": None, "window": None, "recovery": None},
            "battery": {"occurrences": None, "window": None, "recovery": None},
        },
    )

    for offset, value in ((0, "unavailable"), (1, "50"), (2, "10"), (3, "50")):
        set_now(start + timedelta(seconds=offset))
        live_state(manager, hass, "sensor.test", value, attributes)
    for offset, value in ((10, "unavailable"), (11, "50"), (12, "10"), (13, "50")):
        set_now(start + timedelta(seconds=offset))
        live_state(manager, hass, "sensor.test", value, attributes)

    assert "flapping:unavailable:sensor.test" in manager.records
    assert "flapping:battery:sensor.test" in manager.records


def test_custom_rule_flapping_is_opt_in_and_supports_all_overrides(
    hass, entry, set_now
):
    """Rules are disabled by default and may override count, window and recovery."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=5, window=3600, recovery=1800)
    disabled = run(
        manager.async_create_rule(
            {
                "name": "Disabled flapping",
                "entity_ids": ["sensor.test"],
                "operator": "equals",
                "value": "bad",
                "duration": 900,
            }
        )
    )
    enabled = run(
        manager.async_create_rule(
            {
                "name": "Enabled flapping",
                "entity_ids": ["sensor.test"],
                "operator": "equals",
                "value": "bad",
                "duration": 900,
                "flapping_enabled": True,
                "flapping_occurrences": 2,
                "flapping_window": 20,
                "flapping_recovery": 30,
            }
        )
    )

    for offset in (0, 10):
        set_now(start + timedelta(seconds=offset))
        live_state(manager, hass, "sensor.test", "bad")
        live_state(manager, hass, "sensor.test", "ok")

    assert f"flapping:rule:{disabled['id']}:sensor.test" not in manager.records
    alert = manager.records[f"flapping:rule:{enabled['id']}:sensor.test"]
    assert alert.expires_at == start + timedelta(seconds=40)
    assert alert.details.condition_params["duration_seconds"] == 20


def test_automatic_pack_flapping_defaults_and_overrides(hass, entry, set_now):
    """Only unavailable/connectivity default on; a pack may override all settings."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    attributes = {"device_class": "battery"}
    set_now(start)
    hass.states.set("sensor.test", "50", attributes)
    manager = make_manager(hass, entry)
    configure(manager, occurrences=5, window=3600, recovery=1800)

    for offset, value in ((0, "10"), (1, "50"), (10, "10"), (11, "50")):
        set_now(start + timedelta(seconds=offset))
        live_state(manager, hass, "sensor.test", value, attributes)
    assert "flapping:battery:sensor.test" not in manager.records

    configure(
        manager,
        occurrences=5,
        window=3600,
        recovery=1800,
        source_packs={"battery": {"occurrences": 2, "window": 20, "recovery": 30}},
    )
    for offset, value in ((30, "10"), (31, "50"), (40, "10"), (41, "50")):
        set_now(start + timedelta(seconds=offset))
        live_state(manager, hass, "sensor.test", value, attributes)
    alert = manager.records["flapping:battery:sensor.test"]
    assert alert.expires_at == start + timedelta(seconds=70)
    assert alert.details.condition_params["duration_seconds"] == 20


def test_technical_reevaluations_do_not_create_occurrences(hass, entry, set_now):
    """Startup and configuration reevaluations never manufacture flapping."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "unavailable")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2)
    run(manager.async_evaluate_all())
    run(manager.async_evaluate_all())
    assert manager._pack_runtime.get("flapping", {}) == {}
    assert not [
        record
        for record in manager.records.values()
        if record.details.type == "flapping"
    ]


def test_flapping_pack_does_not_observe_itself(hass, set_now):
    """A generated flapping alert can never feed the pack's own memory."""
    now = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(now)
    source = AlertDetails(
        id="flapping:unavailable:sensor.test",
        type="flapping",
        entity_id="sensor.test",
        name="Test",
        value=3,
        condition="Instability",
    )
    data = {}
    result = PACK.occurrence_batch_handler(
        hass,
        (PackOccurrence(source=source, occurred_at=now),),
        {},
        data,
    )
    assert result == ()
    assert data == {}


def test_occurrence_memory_keeps_only_the_newest_sources(hass, set_now, monkeypatch):
    """The pack enforces its source bound even between periodic cleanups."""
    now = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(now)
    monkeypatch.setattr(flapping, "MAX_SOURCES", 2)
    occurrences = tuple(
        PackOccurrence(
            source=AlertDetails(
                id=f"unavailable:sensor.test_{index}",
                type="unavailable",
                entity_id=f"sensor.test_{index}",
                name=f"Test {index}",
                value="unavailable",
                condition="Unavailable",
            ),
            occurred_at=now + timedelta(seconds=index),
        )
        for index in range(3)
    )
    data = {}

    PACK.occurrence_batch_handler(
        hass,
        occurrences,
        {
            "automatic": {
                "flapping": {
                    "enabled": True,
                    "occurrences": 5,
                    "window": 60,
                    "recovery": 60,
                    "entity_overrides": {},
                    "source_packs": {
                        "unavailable": {
                            "occurrences": None,
                            "window": None,
                            "recovery": None,
                        }
                    },
                }
            },
            "rules": [],
        },
        data,
    )

    assert set(data) == {
        "unavailable:sensor.test_1",
        "unavailable:sensor.test_2",
    }


def test_new_occurrence_extends_resolution_and_timer_resolves(hass, entry, set_now):
    """An active source occurrence moves the deadline; quiet time resolves it."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2, recovery=60)
    occurrence(manager, hass, set_now, start)
    occurrence(manager, hass, set_now, start + timedelta(seconds=10))
    alert_id = "flapping:unavailable:sensor.test"
    first_deadline = manager.records[alert_id].expires_at

    occurrence(manager, hass, set_now, start + timedelta(seconds=50))
    record = manager.records[alert_id]
    assert record.expires_at == start + timedelta(seconds=110)
    assert record.expires_at > first_deadline
    expected_occurrences = [
        (start + timedelta(seconds=seconds)).timestamp() for seconds in (10, 50)
    ]
    assert record.details.condition_params["occurrences"] == expected_occurrences
    assert record.details.condition_params["threshold"] == 2

    timer = next(
        item
        for item in reversed(hass.timers)
        if item["point"] == record.expires_at and not item["cancelled"]
    )

    async def fire_timer():
        set_now(record.expires_at)
        timer["action"](record.expires_at)
        await asyncio.sleep(0)
        await asyncio.sleep(0)

    run(fire_timer())
    assert alert_id not in manager.records
    assert manager.history[0].id == alert_id
    assert manager.history[0].condition_params["occurrences"] == expected_occurrences
    assert manager.history[0].condition_params["threshold"] == 2
    manager._pack_runtime["flapping"]["unavailable:sensor.test"].clear()
    assert manager.history[0].condition_params["occurrences"] == expected_occurrences


def test_active_alert_and_occurrences_survive_restart(hass, entry, set_now):
    """The small occurrence store and active resolution deadline are durable."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2, recovery=120)
    occurrence(manager, hass, set_now, start)
    occurrence(manager, hass, set_now, start + timedelta(seconds=10))
    alert_id = "flapping:unavailable:sensor.test"
    expected_deadline = manager.records[alert_id].expires_at
    assert "pack_runtime" in hass.stores["alert_manager"]

    set_now(start + timedelta(seconds=20))
    reloaded = AlertManager(hass, entry)
    run(reloaded.async_setup())
    assert reloaded.records[alert_id].status is AlertStatus.ACTIVE
    assert reloaded.records[alert_id].expires_at == expected_deadline
    assert reloaded.records[alert_id].details.condition_params["occurrences"] == [
        start.timestamp(),
        (start + timedelta(seconds=10)).timestamp(),
    ]
    assert reloaded.records[alert_id].details.condition_params["threshold"] == 2
    assert reloaded._pack_runtime["flapping"]
    assert any(
        timer["point"] == expected_deadline and not timer["cancelled"]
        for timer in hass.timers
    )


def test_entity_override_and_disabled_entity(hass, entry, set_now):
    """Entity overrides win and can disable flapping for one entity."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.custom", "ok")
    hass.states.set("sensor.disabled", "ok")
    hass.states.set("sensor.global", "ok")
    manager = make_manager(hass, entry)
    configure(
        manager,
        occurrences=3,
        window=3600,
        recovery=1800,
        overrides={
            "sensor.custom": {
                "enabled": True,
                "occurrences": 2,
                "window": 120,
                "recovery": 30,
            },
            "sensor.disabled": {
                "enabled": False,
                "occurrences": 2,
                "window": 120,
                "recovery": 30,
            },
        },
    )

    for entity_id in ("sensor.custom", "sensor.disabled", "sensor.global"):
        occurrence(manager, hass, set_now, start, entity_id)
        occurrence(manager, hass, set_now, start + timedelta(seconds=10), entity_id)
    custom_alert = manager.records["flapping:unavailable:sensor.custom"]
    assert custom_alert.expires_at == start + timedelta(seconds=40)
    assert "flapping:unavailable:sensor.disabled" not in manager.records
    assert "unavailable:sensor.disabled" not in manager._pack_runtime["flapping"]
    assert "flapping:unavailable:sensor.global" not in manager.records

    occurrence(
        manager,
        hass,
        set_now,
        start + timedelta(seconds=20),
        "sensor.global",
    )
    global_alert = manager.records["flapping:unavailable:sensor.global"]
    assert global_alert.expires_at == start + timedelta(seconds=1820)

    run(
        manager.async_update_config(
            {"automatic": {"flapping": {"entity_overrides": {}}}}
        )
    )
    assert manager.config["automatic"]["flapping"]["entity_overrides"] == {}


def test_child_occurrences_use_parent_device_settings(
    hass, entry, set_now, registry_entry, device_entry
):
    """Flapping uses inherited settings for occurrences and reconciliation."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    parent = device_entry(hass, device_id="a" * 32)
    child = device_entry(hass, device_id="b" * 32)
    child.parent_device_id = parent.id
    registry_entry(hass, "sensor.test", device_id=child.id)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    run(
        manager.async_update_config(
            {
                "automatic": {
                    "flapping": {
                        "enabled": True,
                        "occurrences": 3,
                        "device_overrides": {
                            parent.id: {"occurrences": 2, "recovery": 90}
                        },
                    }
                }
            }
        )
    )

    occurrence(manager, hass, set_now, start)
    occurrence(manager, hass, set_now, start + timedelta(seconds=10))
    alert_id = "flapping:unavailable:sensor.test"
    assert manager.records[alert_id].expires_at == start + timedelta(seconds=100)
    assert (
        manager._source_flapping_settings("unavailable:sensor.test", "sensor.test")[0]
        == 2
    )


def test_disabling_pack_cancels_alert_timer_and_keeps_history(hass, entry, set_now):
    """Disabling the pack cleans runtime work and resolves its active alerts."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2, recovery=120)
    occurrence(manager, hass, set_now, start)
    occurrence(manager, hass, set_now, start + timedelta(seconds=10))
    alert_id = "flapping:unavailable:sensor.test"

    run(manager.async_update_config({"automatic": {"flapping": {"enabled": False}}}))
    assert alert_id not in manager.records
    assert not manager._pack_runtime.get("flapping")
    assert flapping._LAST_CLEANUP not in hass.data
    assert manager.history[0].id == alert_id
    assert not [
        timer
        for timer in hass.timers
        if timer["point"] == start + timedelta(seconds=130) and not timer["cancelled"]
    ]


def test_disabling_one_entity_resolves_alert_and_discards_occurrences(
    hass, entry, set_now
):
    """An entity override stops both current and future flapping analysis."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2, recovery=120)
    occurrence(manager, hass, set_now, start)
    occurrence(manager, hass, set_now, start + timedelta(seconds=10))
    alert_id = "flapping:unavailable:sensor.test"
    assert alert_id in manager.records

    run(
        manager.async_update_config(
            {
                "automatic": {
                    "flapping": {
                        "entity_overrides": {
                            "sensor.test": {
                                "enabled": False,
                                "occurrences": 2,
                                "window": 60,
                                "recovery": 120,
                            }
                        }
                    }
                }
            }
        )
    )

    assert alert_id not in manager.records
    assert "unavailable:sensor.test" not in manager._pack_runtime["flapping"]
    assert manager.history[0].id == alert_id


def test_excluding_source_resolves_flapping_through_normal_evaluation(
    hass, entry, set_now
):
    """Generic eligibility removes a deadline alert and its timer."""
    start = datetime(2026, 9, 3, 8, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2, recovery=120)
    occurrence(manager, hass, set_now, start)
    occurrence(manager, hass, set_now, start + timedelta(seconds=10))
    alert_id = "flapping:unavailable:sensor.test"
    deadline = manager.records[alert_id].expires_at

    run(
        manager.async_update_config(
            {
                "automatic": {
                    "unavailable": {
                        "entity_overrides": {"sensor.test": {"enabled": False}}
                    }
                }
            }
        )
    )

    assert alert_id not in manager.records
    assert not manager._pack_runtime.get("flapping")
    assert manager.history[0].id == alert_id
    assert not [
        timer
        for timer in hass.timers
        if timer["point"] == deadline and not timer["cancelled"]
    ]


def test_reconciliation_live_flapping_extension_wins_over_shadow(hass, entry, set_now):
    """A real pack signal may extend a restored deadline during reconciliation."""
    start = datetime(2026, 9, 4, 8, tzinfo=UTC)
    set_now(start)

    async def scenario():
        entity_id = "sensor.test"
        alert_id = f"flapping:unavailable:{entity_id}"
        hass.states.set(entity_id, "ok")
        first = AlertManager(hass, entry)
        assert await first.async_setup() is True
        await first.async_update_config(
            {
                "automatic": {
                    "flapping": {
                        "enabled": True,
                        "occurrences": 2,
                        "window": 3600,
                        "recovery": 120,
                        "entity_overrides": {},
                    }
                }
            }
        )

        async def emit_occurrence(when):
            set_now(when)
            old_state = hass.states.get(entity_id)
            unavailable = hass.states.set(entity_id, "unavailable")
            first._state_changed(
                Event(
                    {
                        "entity_id": entity_id,
                        "old_state": old_state,
                        "new_state": unavailable,
                    }
                )
            )
            await asyncio.sleep(0)
            await asyncio.sleep(0)
            normal = hass.states.set(entity_id, "ok")
            first._state_changed(
                Event(
                    {
                        "entity_id": entity_id,
                        "old_state": unavailable,
                        "new_state": normal,
                    }
                )
            )
            await asyncio.sleep(0)
            await asyncio.sleep(0)

        await emit_occurrence(start)
        await emit_occurrence(start + timedelta(seconds=10))
        original = deepcopy(first.records[alert_id])
        old_expiry = original.expires_at
        assert old_expiry is not None
        await first.async_unload()

        set_now(start + timedelta(seconds=20))
        hass.state = CoreState.starting
        hass.states.set(entity_id, "ok")
        restarted = AlertManager(hass, entry)
        assert await restarted.async_setup() is True
        hass.state = CoreState.running
        restarted._home_assistant_started(Event())
        restarted._immediate_state_save_required = True

        original_save = restarted.storage.async_save
        save_started = asyncio.Event()
        release_save = asyncio.Event()

        async def blocked_save(*args, **kwargs):
            save_started.set()
            await release_save.wait()
            await original_save(*args, **kwargs)

        restarted.storage.async_save = blocked_save
        hass.bus.fired.clear()
        fire_startup_reconciliation(hass)
        await save_started.wait()

        occurrence_at = old_expiry + timedelta(seconds=1)
        set_now(occurrence_at)
        restored = restarted.records[alert_id]
        source = replace(
            restored.details,
            id=f"unavailable:{entity_id}",
            type="unavailable",
            value="unavailable",
            condition="Unavailable",
            condition_key="automatic.unavailable",
            condition_params=None,
            rule_name=None,
            message=None,
            source=None,
        )
        occurrence_item = PackOccurrence(
            source=source,
            occurred_at=occurrence_at,
            active_alert_ids=frozenset(restarted.records),
        )
        generated = PACK.occurrence_batch_handler(
            hass,
            (occurrence_item,),
            restarted.config,
            restarted._pack_runtime.setdefault("flapping", {}),
        )
        assert len(generated) == 1
        restarted._apply_generated_alert("flapping", generated[0])
        restarted._immediate_state_save_required = True
        restarted._queue_entity_evaluations((entity_id,))
        new_expiry = generated[0].resolve_at
        assert new_expiry > old_expiry

        release_save.set()
        for _index in range(6):
            await asyncio.sleep(0)

        current = restarted.records[alert_id]
        assert restarted._runtime_phase is RuntimePhase.RUNNING
        assert current.detected_at == original.detected_at
        assert current.active_since == original.active_since
        assert current.expires_at == new_expiry
        persisted = hass.stores["alert_manager"]
        assert persisted["alerts"][alert_id]["expires_at"] == new_expiry.isoformat()
        assert persisted["pack_runtime"] == restarted._pack_runtime
        assert restarted._pack_runtime["flapping"][f"unavailable:{entity_id}"][-1] == (
            occurrence_at.timestamp()
        )
        assert any(
            timer["point"] == new_expiry and not timer["cancelled"]
            for timer in hass.timers
        )
        assert not [
            event
            for event, _data in hass.bus.fired
            if event in ("alert_manager_alert_started", "alert_manager_alert_resolved")
        ]

        restarted.storage.async_save = original_save
        await restarted.async_unload()

    run(scenario())


def test_reconciliation_state_churn_does_not_collect_occurrences(
    hass, entry, set_now, monkeypatch
):
    """Startup catch-up scans neither count occurrences nor persist fresh pending."""
    start = datetime(2026, 9, 4, 9, tzinfo=UTC)
    set_now(start)

    async def scenario():
        entity_id = "sensor.test"
        source_alert_id = f"unavailable:{entity_id}"
        hass.states.set(entity_id, "ok")
        first = AlertManager(hass, entry)
        assert await first.async_setup() is True
        await first.async_update_config(
            {
                "automatic": {
                    "flapping": {
                        "enabled": True,
                        "occurrences": 3,
                        "window": 3600,
                        "recovery": 120,
                        "entity_overrides": {},
                    }
                }
            }
        )
        set_now(start + timedelta(seconds=1))
        old_state = hass.states.get(entity_id)
        unavailable = hass.states.set(entity_id, "unavailable")
        first._state_changed(
            Event(
                {
                    "entity_id": entity_id,
                    "old_state": old_state,
                    "new_state": unavailable,
                }
            )
        )
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        normal = hass.states.set(entity_id, "ok")
        first._state_changed(
            Event(
                {
                    "entity_id": entity_id,
                    "old_state": unavailable,
                    "new_state": normal,
                }
            )
        )
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        expected_runtime = deepcopy(first._pack_runtime)
        await first.async_unload()

        set_now(start + timedelta(seconds=10))
        hass.state = CoreState.starting
        initial_state = hass.states.set(entity_id, "ok")
        restarted = AlertManager(hass, entry)
        assert await restarted.async_setup() is True
        hass.state = CoreState.running
        restarted._home_assistant_started(Event())
        restarted._immediate_state_save_required = True

        occurrence_calls = 0
        original_handler = PACK.occurrence_batch_handler

        def tracked_handler(*args, **kwargs):
            nonlocal occurrence_calls
            occurrence_calls += 1
            return original_handler(*args, **kwargs)

        monkeypatch.setattr(
            manager_runtime,
            "OCCURRENCE_PACKS",
            (replace(PACK, occurrence_batch_handler=tracked_handler),),
        )

        original_save = restarted.storage.async_save
        first_save_started = asyncio.Event()
        release_first_save = asyncio.Event()
        second_save_started = asyncio.Event()
        release_second_save = asyncio.Event()
        save_calls = 0

        async def blocked_save(*args, **kwargs):
            nonlocal save_calls
            save_calls += 1
            if save_calls == 1:
                first_save_started.set()
                await release_first_save.wait()
            elif save_calls == 2:
                second_save_started.set()
                await release_second_save.wait()
            await original_save(*args, **kwargs)
            if save_calls == 2:
                assert source_alert_id not in hass.stores["alert_manager"]["alerts"]

        restarted.storage.async_save = blocked_save
        fire_startup_reconciliation(hass)
        await first_save_started.wait()

        unavailable_state = hass.states.set(entity_id, "unavailable")
        restarted._state_changed(
            Event(
                {
                    "entity_id": entity_id,
                    "old_state": initial_state,
                    "new_state": unavailable_state,
                }
            )
        )
        release_first_save.set()
        await second_save_started.wait()
        assert source_alert_id in restarted.records

        final_state = hass.states.set(entity_id, "ok")
        restarted._state_changed(
            Event(
                {
                    "entity_id": entity_id,
                    "old_state": unavailable_state,
                    "new_state": final_state,
                }
            )
        )
        release_second_save.set()
        for _index in range(7):
            await asyncio.sleep(0)

        assert restarted._runtime_phase is RuntimePhase.RUNNING
        assert source_alert_id not in restarted.records
        assert not [
            record
            for record in restarted.records.values()
            if record.details.type == "flapping"
        ]
        assert occurrence_calls == 0
        assert restarted._pack_runtime == expected_runtime
        assert hass.stores["alert_manager"]["pack_runtime"] == expected_runtime
        assert restarted._queued_evaluation_collect_occurrences is False

        restarted.storage.async_save = original_save
        await restarted.async_unload()

    run(scenario())


def test_reconciliation_flapping_compound_id_survives_entity_rename(
    hass, entry, set_now
):
    """A startup rename keeps the occurrence source segment in a flapping id."""
    start = datetime(2026, 9, 4, 10, tzinfo=UTC)
    set_now(start)

    async def scenario():
        old_entity_id = "sensor.old_gateway"
        new_entity_id = "sensor.new_gateway"
        old_alert_id = f"flapping:unavailable:{old_entity_id}"
        new_alert_id = f"flapping:unavailable:{new_entity_id}"
        hass.states.set(old_entity_id, "ok")
        first = AlertManager(hass, entry)
        assert await first.async_setup() is True
        await first.async_update_config(
            {
                "automatic": {
                    "flapping": {
                        "enabled": True,
                        "occurrences": 2,
                        "window": 3600,
                        "recovery": 300,
                        "entity_overrides": {
                            old_entity_id: {
                                "enabled": True,
                                "occurrences": 2,
                                "window": 3600,
                                "recovery": 300,
                            }
                        },
                    }
                }
            }
        )

        async def emit_occurrence(when):
            set_now(when)
            old_state = hass.states.get(old_entity_id)
            unavailable = hass.states.set(old_entity_id, "unavailable")
            first._state_changed(
                Event(
                    {
                        "entity_id": old_entity_id,
                        "old_state": old_state,
                        "new_state": unavailable,
                    }
                )
            )
            await asyncio.sleep(0)
            await asyncio.sleep(0)
            normal = hass.states.set(old_entity_id, "ok")
            first._state_changed(
                Event(
                    {
                        "entity_id": old_entity_id,
                        "old_state": unavailable,
                        "new_state": normal,
                    }
                )
            )
            await asyncio.sleep(0)
            await asyncio.sleep(0)

        await emit_occurrence(start)
        await emit_occurrence(start + timedelta(seconds=10))
        await first.async_acknowledge(old_alert_id, "tester")
        original = deepcopy(first.records[old_alert_id])
        await first.async_unload()

        set_now(start + timedelta(seconds=20))
        hass.state = CoreState.starting
        hass.states.set(old_entity_id, "ok")
        restarted = AlertManager(hass, entry)
        assert await restarted.async_setup() is True
        hass.state = CoreState.running
        restarted._home_assistant_started(Event())
        restarted._immediate_state_save_required = True

        original_save = restarted.storage.async_save
        save_started = asyncio.Event()
        release_save = asyncio.Event()

        async def blocked_save(*args, **kwargs):
            save_started.set()
            await release_save.wait()
            await original_save(*args, **kwargs)

        restarted.storage.async_save = blocked_save
        hass.bus.fired.clear()
        fire_startup_reconciliation(hass)
        await save_started.wait()

        hass.states.data.pop(old_entity_id)
        hass.states.set(new_entity_id, "ok")
        restarted._registry_changed(
            Event(
                {
                    "action": "update",
                    "old_entity_id": old_entity_id,
                    "entity_id": new_entity_id,
                }
            )
        )
        release_save.set()
        for _index in range(7):
            await asyncio.sleep(0)

        assert restarted._runtime_phase is RuntimePhase.RUNNING
        assert old_alert_id not in restarted.records
        assert f"flapping:{new_entity_id}" not in restarted.records
        current = restarted.records[new_alert_id]
        assert current.details.entity_id == new_entity_id
        assert current.detected_at == original.detected_at
        assert current.active_since == original.active_since
        assert current.expires_at == original.expires_at
        assert current.acknowledged is True
        assert current.acknowledged_at == original.acknowledged_at
        assert restarted._record_ids_by_entity[new_entity_id] == {new_alert_id}
        assert restarted._pack_runtime["flapping"] == {
            f"unavailable:{new_entity_id}": [
                start.timestamp(),
                (start + timedelta(seconds=10)).timestamp(),
            ]
        }
        assert (
            old_entity_id
            not in restarted.config["automatic"]["flapping"]["entity_overrides"]
        )
        assert (
            restarted.config["automatic"]["flapping"]["entity_overrides"][
                new_entity_id
            ]["occurrences"]
            == 2
        )
        persisted = hass.stores["alert_manager"]["alerts"]
        assert old_alert_id not in persisted
        assert new_alert_id in persisted
        assert not [
            event
            for event, _data in hass.bus.fired
            if event in ("alert_manager_alert_started", "alert_manager_alert_resolved")
        ]

        restarted.storage.async_save = original_save
        await restarted.async_unload()

    run(scenario())


@pytest.mark.parametrize(
    "source_config",
    [
        {"source": "value", "operator": "equals", "value": "on"},
        {
            "source": "value_transition",
            "from_value": "off",
            "to_value": "on",
            "resolve_mode": "state",
        },
        {
            "source": "value_sequence",
            "steps": [
                {"operator": "equals", "value": "off"},
                {"operator": "equals", "value": "on"},
            ],
            "resolve_mode": "duration",
            "auto_resolve": 60,
        },
    ],
    ids=["value", "transition", "sequence"],
)
def test_automatic_exclusion_labels_do_not_block_custom_rule_flapping(
    hass, entry, set_now, source_config
):
    from types import SimpleNamespace

    from homeassistant.helpers import entity_registry as er

    start = datetime(2026, 9, 12, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "off")
    er.async_get(hass).entries["sensor.test"] = SimpleNamespace(
        entity_id="sensor.test",
        device_id=None,
        area_id=None,
        labels={"excluded"},
        disabled_by=None,
        platform="test",
        config_entry_id=None,
    )
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2)
    run(manager.async_update_config({"excluded_labels": ["excluded"]}))
    rule = run(
        manager.async_create_rule(
            {
                "name": "Explicit source",
                "entity_ids": ["sensor.test"],
                "duration": 0,
                "flapping_enabled": True,
                **source_config,
            }
        )
    )
    for offset in (0, 10):
        set_now(start + timedelta(seconds=offset))
        live_state(manager, hass, "sensor.test", "off")
        live_state(manager, hass, "sensor.test", "on")
        live_state(manager, hass, "sensor.test", "off")
    alert_id = f"flapping:rule:{rule['id']}:sensor.test"
    assert alert_id in manager.records
    assert manager.records[alert_id].status is AlertStatus.ACTIVE
    run(manager.async_update_config({"automatic": {"unavailable": {"enabled": False}}}))
    assert alert_id in manager.records


@pytest.mark.parametrize("custom_rule", [False, True])
@pytest.mark.parametrize("chained", [False, True])
def test_flapping_evidence_follows_registry_rename_and_restart(
    hass, entry, registry_entry, set_now, custom_rule, chained
):
    """The next occurrence retains evidence from before a persisted rename."""
    start = datetime(2026, 10, 22, 10, tzinfo=UTC)
    set_now(start)
    old_entity_id = "sensor.old_gateway"
    new_entity_id = "sensor.new_gateway"

    async def scenario():
        hass.states.set(old_entity_id, "ok")
        registered = registry_entry(hass, old_entity_id)
        registered.id = "gateway-id"
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager.async_update_config(
            {"automatic": {"flapping": {"enabled": True, "occurrences": 2}}}
        )
        source_prefix = "unavailable:"
        bad_state = "unavailable"
        if custom_rule:
            rule = await manager.async_create_rule(
                {
                    "name": "Gateway error",
                    "entity_ids": [old_entity_id],
                    "operator": "equals",
                    "value": "bad",
                    "duration": 0,
                    "flapping_enabled": True,
                }
            )
            source_prefix = f"rule:{rule['id']}:"
            bad_state = "bad"

        async def observe(entity_id, value):
            previous = hass.states.get(entity_id)
            current = hass.states.set(entity_id, value)
            manager._state_changed(
                Event(
                    {
                        "entity_id": entity_id,
                        "old_state": previous,
                        "new_state": current,
                    }
                )
            )
            await manager._async_flush_queued_evaluations()

        await observe(old_entity_id, bad_state)
        await observe(old_entity_id, "ok")
        old_source_id = f"{source_prefix}{old_entity_id}"
        new_source_id = f"{source_prefix}{new_entity_id}"
        evidence = list(manager._pack_runtime["flapping"][old_source_id])
        assert evidence == [start.timestamp()]

        current_id = old_entity_id
        targets = ["sensor.intermediate", new_entity_id] if chained else [new_entity_id]
        for target_id in targets:
            hass.entity_registry.entries.pop(current_id)
            registered.entity_id = target_id
            hass.entity_registry.entries[target_id] = registered
            hass.states.data.pop(current_id)
            hass.states.set(target_id, "ok")
            manager._registry_changed(
                Event(
                    {
                        "action": "update",
                        "old_entity_id": current_id,
                        "entity_id": target_id,
                    }
                )
            )
            current_id = target_id
        await manager._async_flush_registry_evaluation()

        assert manager._pack_runtime["flapping"] == {new_source_id: evidence}
        assert hass.stores["alert_manager"]["pack_runtime"]["flapping"] == {
            new_source_id: evidence
        }
        assert not manager.records
        await manager.async_unload()

        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager._async_finish_startup_reconciliation()
        assert manager._pack_runtime["flapping"] == {new_source_id: evidence}
        set_now(start + timedelta(seconds=10))
        await observe(new_entity_id, bad_state)
        alert_id = f"flapping:{new_source_id}"
        assert manager.records[alert_id].status is AlertStatus.ACTIVE
        assert manager._pack_runtime["flapping"][new_source_id] == [
            start.timestamp(),
            (start + timedelta(seconds=10)).timestamp(),
        ]
        await manager.async_unload()

    run(scenario())


def test_flapping_recovery_edit_keeps_occurrence_evidence_and_last_observation(
    hass, entry, set_now
):
    start = datetime(2026, 9, 12, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.test", "ok")
    manager = make_manager(hass, entry)
    configure(manager, occurrences=2, recovery=120)
    occurrence(manager, hass, set_now, start)
    occurrence(manager, hass, set_now, start + timedelta(seconds=10))
    alert_id = "flapping:unavailable:sensor.test"
    previous = deepcopy(manager.records[alert_id])
    set_now(start + timedelta(seconds=20))
    run(manager.async_update_config({"automatic": {"flapping": {"recovery": 300}}}))
    record = manager.records[alert_id]
    assert record.expires_at == start + timedelta(seconds=310)
    assert record.active_since == previous.active_since
    assert (
        record.details.condition_params["occurrences"]
        == previous.details.condition_params["occurrences"]
    )
    run(
        manager.async_update_config(
            {
                "automatic": {
                    "unavailable": {
                        "entity_overrides": {"sensor.test": {"enabled": False}}
                    }
                }
            }
        )
    )
    assert alert_id not in manager.records
    assert "unavailable:sensor.test" not in manager._pack_runtime["flapping"]
    assert (
        manager.history[-1].condition_params["resolution_reason"]
        == "monitoring_disabled"
    )
