"""Event-driven evaluation intervals for independent custom rule instances."""

from datetime import timedelta
from unittest.mock import AsyncMock, Mock

import pytest
from homeassistant.core import Event
from homeassistant.util import dt as dt_util
from test_periodic_check import check, state_rule
from test_transitions import expire, run
from test_yaml_io import rule_yaml

from custom_components.alert_manager.models import AlertStatus
from custom_components.alert_manager.yaml_io import (
    dump_config_yaml,
    dump_rule_yaml,
    parse_config_yaml,
    parse_rule_yaml,
)


def change(manager, entity_id, value, *, flush=True):
    """Send an actual source or dependency event through the coalescing worker."""
    states = manager.hass.states
    old = states.get(entity_id)
    new = states.set(entity_id, value)
    manager._evaluation_flush_scheduled = True
    manager._state_changed(
        Event({"entity_id": entity_id, "old_state": old, "new_state": new})
    )
    if flush:
        run(manager._async_flush_queued_evaluations())


def fire(manager, timer, set_now, *, flush=True):
    assert not timer["cancelled"]
    set_now(timer["point"])
    manager._evaluation_flush_scheduled = True
    timer["action"](timer["point"])
    if flush:
        run(manager._async_flush_queued_evaluations())


def test_interval_yaml_and_default(hass, entry):
    assert parse_rule_yaml(rule_yaml()).evaluation_interval == 0
    rule = parse_rule_yaml(rule_yaml() + "evaluation_interval: 600\n")
    assert parse_rule_yaml(dump_rule_yaml(rule)).evaluation_interval == 600
    manager, _ = state_rule(hass, entry, evaluation_interval=600)
    config = parse_config_yaml(dump_config_yaml(manager.config))
    assert config["rules"][0]["evaluation_interval"] == 600


@pytest.mark.parametrize("invalid", ["-1", "31536001", "true", "1.5", '"60"', "null"])
def test_invalid_interval(invalid):
    with pytest.raises(ValueError, match="evaluation interval"):
        parse_rule_yaml(rule_yaml() + f"evaluation_interval: {invalid}\n")


@pytest.mark.parametrize("source", ["value_transition", "value_sequence"])
def test_edges_require_every_event(source):
    with pytest.raises(ValueError, match="event-driven"):
        parse_rule_yaml(f"""name: Edge
entity_ids: [sensor.test]
source: {source}
from_value: A
to_value: B
evaluation_interval: 10
""")


def test_dependency_burst_reads_latest_values_once_per_entity(hass, entry, set_now):
    start = dt_util.utcnow()
    hass.states.set("sensor.other", "0")
    hass.states.set("binary_sensor.gate", "off")
    manager, key = state_rule(
        hass,
        entry,
        entity_ids=["sensor.test", "sensor.other"],
        source="jinja",
        condition_template="{{ is_state('binary_sensor.gate', 'on') }}",
        evaluation_interval=600,
        duration=0,
    )
    manager._evaluate_custom_rule = Mock(wraps=manager._evaluate_custom_rule)
    assert not manager._rule_recheck_timers
    for offset, value in [(1, "on"), (50, "off"), (599, "on")]:
        set_now(start + timedelta(seconds=offset))
        change(manager, "binary_sensor.gate", value)
    check(manager)
    manager._evaluate_custom_rule.assert_not_called()
    assert len(manager._rule_recheck_timers) == 2
    timers = [
        t for t in hass.timers if t.get("point") == start + timedelta(seconds=600)
    ]
    assert len(timers) == 2
    fire(manager, timers[0], set_now, flush=False)
    fire(manager, timers[1], set_now)
    assert manager._evaluate_custom_rule.call_count == 2
    assert set(manager.records) == {key, key.replace("sensor.test", "sensor.other")}
    assert not manager._rule_recheck_timers
    change(manager, "binary_sensor.gate", "off")
    assert len(manager.records) == 2
    assert not manager.history
    assert run(manager.async_reevaluate_alert(key)) is False
    assert key not in manager.records
    assert len(manager.records) == 1
    assert len(manager.history) == 1


def test_independent_rules_never_rearm_each_other(hass, entry, set_now):
    manager, slow = state_rule(hass, entry, evaluation_interval=600, duration=0)
    for seconds in (60, 0):
        run(
            manager.async_create_rule(
                {
                    "name": f"Other {seconds}",
                    "entity_ids": ["sensor.test"],
                    "operator": "above",
                    "value": 10,
                    "duration": 0,
                    "evaluation_interval": seconds,
                }
            )
        )
    change(manager, "sensor.test", "20")
    assert len(manager.records) == 1
    assert slow not in manager.records
    assert len(manager._rule_recheck_timers) == 2
    timers = sorted(
        [
            t
            for t in hass.timers
            if t.get("point")
            and not t["cancelled"]
            and (t["point"] - dt_util.utcnow()).total_seconds() in (60, 600)
        ],
        key=lambda timer: timer["point"],
    )
    manager._evaluate_custom_rule = Mock(wraps=manager._evaluate_custom_rule)
    for count, timer in enumerate(timers, 1):
        fire(manager, timer, set_now)
        assert len(manager.records) == 1 + count
        assert manager._evaluate_custom_rule.call_count == count
    assert slow in manager.records
    assert not manager._rule_recheck_timers


@pytest.mark.parametrize("timer_first", [False, True])
def test_real_event_wins_in_same_batch(hass, entry, set_now, timer_first):
    manager, _ = state_rule(hass, entry, evaluation_interval=600, duration=0)
    run(
        manager.async_create_rule(
            {
                "name": "Immediate",
                "entity_ids": ["sensor.test"],
                "operator": "above",
                "value": 10,
                "duration": 0,
            }
        )
    )
    change(manager, "sensor.test", "5")
    timer = hass.timers[-1]
    if timer_first:
        fire(manager, timer, set_now, flush=False)
    change(manager, "sensor.test", "20", flush=False)
    if not timer_first:
        fire(manager, timer, set_now, flush=False)
    run(manager._async_flush_queued_evaluations())
    assert len(manager.records) == 2
    assert not manager._rule_recheck_timers


@pytest.mark.parametrize("gate", ["off", "on"])
def test_pending_deadline_rechecks_jinja_even_inside_interval(
    hass, entry, set_now, gate
):
    hass.states.set("binary_sensor.gate", "on")
    manager, key = state_rule(
        hass,
        entry,
        source="jinja",
        duration=45,
        evaluation_interval=600,
        condition_template="{{ is_state('binary_sensor.gate', 'on') }}",
    )
    record = manager.records[key]
    change(manager, "binary_sensor.gate", gate)
    assert manager.records[key] is record
    assert record.status is AlertStatus.PENDING
    set_now(record.due_at)
    expire(manager, key)
    if gate == "on":
        assert manager.records[key].status is AlertStatus.ACTIVE
    else:
        assert key not in manager.records
    assert not manager.history
    assert not manager._rule_recheck_timers


def test_edit_rollback_pause_and_unload(hass, entry, monkeypatch):
    manager, key = state_rule(hass, entry, evaluation_interval=600, duration=0)
    rule_id = key.split(":")[1]
    change(manager, "sensor.test", "20")
    previous = hass.timers[-1]
    with monkeypatch.context() as patch:
        patch.setattr(manager.storage, "async_save", AsyncMock(side_effect=OSError))
        with pytest.raises(OSError):
            run(manager.async_update_rule(rule_id, {"evaluation_interval": 0}))
    assert previous["cancelled"]
    assert key in manager._rule_recheck_timers
    assert key not in manager.records
    run(manager.async_set_monitoring(False))
    assert not manager._rule_recheck_timers
    run(manager.async_set_monitoring(True))
    assert key in manager.records
    change(manager, "sensor.test", "0")
    run(manager.async_update_rule(rule_id, {"evaluation_interval": 60}))
    assert key not in manager.records
    assert not manager._rule_recheck_timers
    change(manager, "sensor.test", "20")
    timer = hass.timers[-1]
    run(manager.async_unload())
    assert timer["cancelled"]
    assert not manager._rule_next_evaluation
    assert not manager._rule_recheck_timers


def test_latest_value_and_manual_test_dont_shift_deadline(hass, entry, set_now):
    manager, key = state_rule(hass, entry, duration=0, evaluation_interval=600)
    rule_id = key.split(":")[1]
    change(manager, "sensor.test", "20")
    timer = hass.timers[-1]
    assert run(manager.async_test_rule({}, rule_id=rule_id))["matched_count"] == 1
    assert key not in manager.records
    change(manager, "sensor.test", "0")
    fire(manager, timer, set_now)
    assert not manager.records and not manager.history
    assert not manager._rule_recheck_timers
    set_now(dt_util.utcnow() + timedelta(seconds=601))
    change(manager, "sensor.test", "11")
    assert manager.records[key].status is AlertStatus.ACTIVE
    change(manager, "sensor.test", "0")
    assert key in manager.records
    run(manager.async_update_rule(rule_id, {"evaluation_interval": 0}))
    assert key not in manager.records
    assert not manager._rule_next_evaluation
    change(manager, "sensor.test", "15")
    assert key in manager.records


@pytest.mark.parametrize("delete", [False, True])
def test_removing_rule_cancels_trailing_check(hass, entry, delete):
    manager, key = state_rule(hass, entry, evaluation_interval=600)
    change(manager, "sensor.test", "20")
    timer = hass.timers[-1]
    rule_id = key.split(":")[1]
    if delete:
        run(manager.async_delete_rule(rule_id))
    else:
        run(manager.async_update_rule(rule_id, {"enabled": False}))
    assert timer["cancelled"]
    timer["action"](timer["point"])
    assert not manager._queued_evaluation_entities
    assert not manager._rule_next_evaluation
    assert not manager._rule_recheck_timers
