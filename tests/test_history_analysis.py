"""Closed-window analysis, replay parity, persistence and Recorder isolation."""

import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest
from homeassistant.exceptions import HomeAssistantError
from test_websocket import Connection

from custom_components.alert_manager.analysis_recorder import async_analyze
from custom_components.alert_manager.const import DATA_MANAGER, STORAGE_KEY
from custom_components.alert_manager.history_analysis import Plan, analyze, make_plan
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.models import Rule
from custom_components.alert_manager.storage import _migrate_config_shape
from custom_components.alert_manager.validation import merge_rule_update
from custom_components.alert_manager.websocket import websocket_rule_test
from custom_components.alert_manager.yaml_io import dump_rule_yaml, parse_rule_yaml

NOW = datetime(2026, 1, 1, 12, 10, tzinfo=UTC)
ID = "sensor.meter"
HOUR = 3600


def payload(metric="mean", *, anomaly=False, **settings):
    return {
        "name": "Measurement",
        "source": "anomaly" if anomaly else "period",
        "entity_ids": [ID],
        **({} if anomaly else {"operator": "above", "value": 10}),
        "analysis": {"metric": metric, "window": HOUR, **settings},
    }


def stamp(ts):
    return datetime.fromtimestamp(ts, UTC).isoformat()


def row(start, end, **fields):
    return {"start": stamp(start), "end": stamp(end), **fields}


def evaluate(data, values, *, first=0, active=False, frozen=None):
    rule = Rule.create(data)
    ranges = tuple((i * HOUR, (i + 1) * HOUR) for i in range(len(values)))
    rows = [
        row(a, b, **{rule.analysis["metric"]: value})
        for (a, b), value in zip(ranges, values, strict=True)
    ]
    return analyze(rule, Plan(ranges, first, NOW, HOUR), rows, frozen, active)


@pytest.mark.parametrize(
    "data",
    [
        payload("duration", target_state="on"),
        {**payload("change", window=1200, confirmations=6), "evaluation_interval": 600},
        payload("change", anomaly=True, parts=4),
        payload(
            anomaly=True, direction="down", sensitivity="custom", min_absolute=0.25
        ),
    ],
)
def test_yaml_and_storage_round_trip(data):
    rule = Rule.create(data)
    restored = parse_rule_yaml(dump_rule_yaml(rule))
    assert restored.analysis == rule.analysis
    assert restored.evaluation_interval == rule.evaluation_interval
    assert Rule.from_dict(rule.as_dict()) == rule
    assert "history_days" not in rule.as_dict()


@pytest.mark.parametrize(
    "data",
    [
        payload("bad"),
        payload(window=True),
        payload(window=301),
        payload("duration"),
        payload("count", target_state=" "),
        payload(confirmations=13),
        payload(confirmations=False),
        payload("change", parts=4),
        payload("change", anomaly=True, parts=5),
        payload(anomaly=True, window=1200),
        payload(parts=1),
        payload(anomaly=True, reference_periods=6),
        payload(anomaly=True, reference_periods=91),
        payload(anomaly=True, direction="side"),
        payload(anomaly=True, sensitivity="custom", min_absolute=float("nan")),
        payload(anomaly=True, sensitivity="high", min_percent=0),
        payload(anomaly=True, sensitivity="custom", min_percent="30"),
        payload(anomaly=True, sensitivity="custom", extra=True),
        payload(anomaly=True, sensitivity=["low"]),
        {**payload(), "duration": 10},
        {**payload(), "operator": "equals"},
        {**payload(anomaly=True), "operator": "above"},
        {**payload(anomaly=True), "value": 0},
        {**payload(anomaly=True), "operator": "above", "value": "NaN"},
        {**payload(anomaly=True), "operator": "equals", "value": 1},
        {**payload(anomaly=True), "operator": "outside", "value": [7, 6]},
        {**payload(anomaly=True), "operator": "unchanged"},
        {**payload(), "attribute": "power"},
        {**payload(), "condition_template": "{{true}}"},
        {**payload(), "evaluation_interval": -1},
        {**payload(anomaly=True), "evaluation_interval": True},
        {**payload(), "source": "state", "duration": 0},
    ],
)
def test_reject_incompatible_settings(data):
    with pytest.raises(ValueError):
        Rule.create(data)


@pytest.mark.parametrize(
    ("metric", "expected"), [("change", 12), ("mean", 4), ("min", 1), ("max", 9)]
)
def test_statistics_require_full_buckets(metric, expected):
    rule = Rule.create(payload(metric, window=3 * HOUR))
    plan = Plan(((0, 3 * HOUR),), 0, NOW, HOUR)
    rows = [
        row(i * HOUR, (i + 1) * HOUR, **{metric: v})
        for i, v in enumerate([8, 2, 1, 9], start=-1)
    ]
    assert analyze(rule, plan, rows)["value"] == expected
    for invalid in [None, "nan", "inf", "unknown", False]:
        assert (
            analyze(rule, plan, [*rows[:-1], {**rows[-1], metric: invalid}])["match"]
            is None
        )
    assert analyze(rule, plan, rows[:2] + rows[3:])["match"] is None
    if metric == "change":
        assert analyze(rule, plan, rows[1:])["match"] is None


def test_stored_period_discards_obsolete_parts_without_changing_anomalies():
    period = Rule.create(payload("change", window=7200, confirmations=6)).as_dict()
    period["analysis"]["parts"] = 6
    period["evaluation_interval"] = 1200
    anomaly = Rule.create(payload("change", anomaly=True, parts=4)).as_dict()
    config, changed = _migrate_config_shape({"rules": [period, anomaly]})
    assert changed and _migrate_config_shape(config) == (config, False)
    restored = Rule.from_dict(config["rules"][0])
    assert restored.analysis == {"metric": "change", "window": 7200, "confirmations": 6}
    assert restored.evaluation_interval == 7200 and restored.value == 10
    assert config["rules"][1] == anomaly


def test_custom_sensitivity_migration_preserves_other_rules_and_imports():
    original = Rule.create(
        {
            **payload(
                "change",
                anomaly=True,
                parts=4,
                reference_mode="time_slot",
                reference_periods=14,
                direction="down",
            ),
            "operator": "below",
            "value": 0.015,
        }
    ).as_dict()
    legacy = {
        **original,
        "analysis": {
            **original["analysis"],
            "sensitivity": "custom",
            "min_percent": 30,
            "min_absolute": 1,
            "deviations": 4,
        },
    }
    preserved = [
        Rule.create(payload(anomaly=True, sensitivity=level)).as_dict()
        for level in ("low", "normal", "high")
    ]
    config, changed = _migrate_config_shape(
        {"rules": [legacy, *preserved], "pack_config_version": 2}
    )
    assert changed
    assert config["rules"] == [original, *preserved]
    assert _migrate_config_shape(config) == (config, False)
    assert legacy["analysis"]["sensitivity"] == "custom"
    imported = parse_rule_yaml(dump_rule_yaml(legacy))
    assert imported.analysis == original["analysis"]
    assert imported.operator == "below" and imported.value == 0.015
    assert "min_percent" not in dump_rule_yaml(imported)


def test_migrated_sensitivity_uses_the_same_range_as_a_new_rule():
    default = payload(anomaly=True, reference_periods=7)
    legacy = payload(
        anomaly=True,
        reference_periods=7,
        sensitivity="custom",
        min_percent=30,
        min_absolute=40,
        deviations=5,
    )
    values = [100] * 7 + [125, 125]
    result = evaluate(legacy, values, first=8)
    assert result == evaluate(default, values, first=8)
    assert result["match"] and result["band"] == (100, 80, 120)


def test_custom_sensitivity_is_persisted_as_normal_across_restarts(hass, entry):
    saved = Rule.create(payload(anomaly=True, direction="down")).as_dict()
    saved["analysis"].update(
        sensitivity="custom", min_percent=30, min_absolute=0, deviations=3
    )
    hass.stores[STORAGE_KEY] = {
        "config": {
            "pack_config_version": 2,
            "rules": [saved],
            "monitoring_enabled": False,
        },
        "alerts": {},
    }
    for _ in range(2):
        manager = AlertManager(hass, entry)
        asyncio.run(manager.async_setup())
        assert not manager.recovery_active
        (rule,) = manager.rules
        assert rule.id == saved["id"]
        assert rule.analysis["sensitivity"] == "normal"
        assert rule.analysis["direction"] == "down"
        assert not {"min_percent", "min_absolute", "deviations"} & rule.analysis.keys()
        assert (
            hass.stores[STORAGE_KEY]["config"]["rules"][0]["analysis"] == rule.analysis
        )
        asyncio.run(manager.async_unload())


def test_water_requires_six_separate_twenty_minute_totals_in_live_and_replay():
    rule = Rule.create(
        {**payload("change", window=1200, confirmations=6), "value": 0.0009}
    )
    now = NOW.replace(hour=10, minute=5)
    live = make_plan(rule, now)
    replay = make_plan(rule, now, days=1)
    assert live.period == "5minute" and replay.first == 5
    assert len(replay.ranges) == 72 + 5
    start = int(now.replace(hour=8, minute=0).timestamp())
    end = start + 7200
    assert live.ranges == tuple((t, t + 1200) for t in range(start, end, 1200))
    assert replay.ranges[-6:] == live.ranges
    assert live.next_run == now + timedelta(minutes=20)
    rows = [
        row(t, t + 300, change=0.00025 if t >= start else 0)
        for t in range(start - 1500, end, 300)
    ]
    before = make_plan(rule, now - timedelta(seconds=1))
    assert not analyze(rule, before, rows)["match"]
    result = analyze(rule, live, rows)
    assert result["match"] and result["value"] == pytest.approx(0.001)
    assert result["episodes"] == analyze(rule, replay, rows)["episodes"]
    assert result["episodes"][0]["start"] == now.timestamp()
    assert result["episodes"][0]["confirmation_values"] == pytest.approx([0.001] * 6)
    # A large draw cannot compensate for one interval at or below the threshold.
    rows[5]["change"] = 1
    for value, expected in [(0.000225, False), (0.0001, False), (None, None)]:
        for item in rows[9:13]:
            item["change"] = value
        assert analyze(rule, live, rows)["match"] is expected
        assert not analyze(rule, replay, rows)["episodes"]


@pytest.mark.parametrize(
    ("metric", "expected"), [("duration", 600), ("count", 1), ("delta", 2), ("sum", 4)]
)
def test_raw_periods_check_each_interval_independently(metric, expected):
    settings = {"target_state": "3"} if metric in ("duration", "count") else {}
    rule = Rule.create(
        {**payload(metric, window=1200, confirmations=2, **settings), "value": 0}
    )
    plan = make_plan(rule, NOW)
    start = plan.ranges[0][0]
    rows = [row(start - 300, start, state="0")]
    rows.extend(
        row(t, t + 600, state=state)
        for t, state in zip(
            range(start, start + 2400, 600), ["1", "3", "1", "3"], strict=True
        )
    )
    result = analyze(rule, plan, rows)
    assert result["match"] and result["value"] == expected
    for item in rows[1:3]:
        item["state"] = "0"
    assert not analyze(rule, plan, rows)["match"]


@pytest.mark.parametrize(
    ("metric", "expected"),
    [("duration", 1200), ("count", 1), ("delta", -3), ("sum", 17)],
)
def test_state_intersections_boundaries_and_gaps(metric, expected):
    extra = {"target_state": "8"} if metric in ("duration", "count") else {}
    rule = Rule.create(payload(metric, **extra))
    plan = Plan(((0, 3600),), 0, NOW, HOUR)
    rows = [
        row(-10, 300, state="8"),
        row(300, 600, state="4"),
        row(600, 1500, state="8"),
        row(1500, 3600, state="5"),
        row(3600, 3900, state="8"),
    ]
    assert analyze(rule, plan, rows)["value"] == expected
    assert analyze(rule, plan, rows[1:])["match"] is None
    assert analyze(rule, plan, rows[:-2])["match"] is None
    assert analyze(rule, plan, [rows[0], *rows[2:]])["match"] is None
    rows[1]["state"] = "unavailable"
    assert analyze(rule, plan, rows)["match"] is None


def test_sum_counts_only_changes_including_a_return_to_a_previous_value():
    rule = Rule.create(payload("sum"))
    plan = Plan(((0, HOUR),), 0, NOW, HOUR)
    rows = [
        row(-1, 0, state="4"),
        row(0, 900, state="4"),
        row(900, 1800, state="6"),
        row(1800, 2700, state="6"),
        row(2700, HOUR, state="4"),
    ]
    assert analyze(rule, plan, rows)["value"] == 10


def test_entry_exactly_on_left_edge():
    rule = Rule.create(payload("count", target_state="on"))
    rows = [row(-1, 0, state="off"), row(0, 3600, state="on")]
    assert analyze(rule, Plan(((0, 3600),), 0, NOW, HOUR), rows)["value"] == 1


@pytest.mark.parametrize(("month", "day"), [(3, 29), (10, 25)])
def test_rolling_days_wait_for_statistics_across_dst(month, day):
    tz = ZoneInfo("Europe/Paris")
    rule = Rule.create(payload("change", anomaly=True, window=86400))
    point = datetime(2026, month, day, 12, 5, tzinfo=UTC).astimezone(tz)
    before = make_plan(rule, point - timedelta(seconds=1))
    plan = make_plan(rule, point)
    assert before.next_run == point
    assert before.ranges[-1][1] + 4 * HOUR == plan.ranges[-1][1]
    start, end = plan.ranges[-1]
    assert end - start == 24 * HOUR and end == point.timestamp() - 300


def test_robust_band_excludes_confirmation_and_future_samples():
    data = payload(anomaly=True, reference_periods=7)
    values = [10, 10, 10, 10, 10, 10, 500, 18, 18]
    first = evaluate(data, values, first=8)
    assert first["match"] and first["band"] == (10, 8, 12)
    replay = evaluate(data, values + [18] * 10 + [None, 10], first=8)
    assert replay["count"] == 1 and replay["missing"] == 1
    assert replay["episodes"] == [{**first["episodes"][0], "end": 21 * HOUR + 300}]
    # A long incident cannot become the new normal while the alert is active.
    assert evaluate(data, [18] * 9, first=8, active=True, frozen=first["band"])["match"]
    assert not evaluate(data, [*values[:-1], 2], first=8)["match"]
    assert not evaluate(data, [*values[:-1], 12], first=8)["match"]
    assert evaluate(data, [None, *values[1:]], first=8)["learning"] == 1


@pytest.mark.parametrize(
    ("direction", "value", "expected"),
    [
        ("down", -10, True),
        ("up", -10, False),
        ("both", 0, False),
        ("both", 3, True),
        ("both", 4, True),
    ],
)
def test_migrated_zero_baseline_drops_custom_floor_and_keeps_direction(
    direction, value, expected
):
    data = payload(
        anomaly=True,
        direction=direction,
        sensitivity="custom",
        min_absolute=3,
        confirmations=1,
        reference_periods=7,
    )
    assert evaluate(data, [0] * 7 + [value], first=7)["match"] is expected


def test_confirmation_replay_preserves_alert_over_gaps_and_limits_details():
    data = payload(confirmations=2)
    replay = evaluate(data, [1, 11, 12, None, 13, 9, 11, 13], first=1)
    assert replay["count"] == 2
    latest, previous = replay["episodes"]
    assert previous["confirmation_values"] == [11, 12]
    assert latest["confirmation_values"] == [11, 13]
    assert latest["start"] == 8 * HOUR + 300 and latest["end"] is None
    assert previous["start"] == 3 * HOUR + 300 and previous["end"] == 6 * HOUR + 300
    replay = evaluate(payload(), [12, 0] * 125)
    assert replay["count"] == 125 and len(replay["episodes"]) == 100
    assert "confirmation_values" not in replay["episodes"][0]


@pytest.fixture
def recorder(hass, monkeypatch, set_now):
    set_now(NOW)
    hass.states.set(ID, "10000", {"unit_of_measurement": "W"})
    calls = []
    values = [1, 15, 20, 1, 30]

    async def call(domain, service, data, **kwargs):
        assert (domain, service) == ("recorder", "get_statistics")
        assert kwargs == {"blocking": True, "return_response": True}
        calls.append(data)
        end = int(data["end_time"].timestamp())
        return {
            "statistics": {
                entity: [
                    row(end - i * 300, end - (i - 1) * 300, mean=v)
                    for i, v in enumerate(reversed(values), start=1)
                    if end - i * 300 >= data["start_time"].timestamp()
                ][::-1]
                for entity in data["statistic_ids"]
            }
        }

    monkeypatch.setattr(hass.services, "async_call", call)
    return calls, values


@pytest.mark.parametrize(("options", "days"), [({}, 7), ({"history_days": 1}, 1)])
def test_ws_preview_batches_targets_and_is_read_only(
    hass, entry, recorder, options, days
):
    calls, _ = recorder
    hass.states.set("sensor.other", "0")
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    hass.data[DATA_MANAGER] = manager
    connection = Connection(admin=True)
    data = {**payload(window=300), "entity_ids": [ID, "sensor.other"]}
    before = (len(hass.bus.fired), len(hass.timers), hass.store_save_count)
    asyncio.run(
        websocket_rule_test(hass, connection, {"id": 1, "rule": data, **options})
    )
    assert not connection.errors
    result = connection.results[0][1]
    assert result["history_days"] == days
    assert len(calls) == 1 and calls[0]["statistic_ids"] == data["entity_ids"]
    assert calls[0]["end_time"] - calls[0]["start_time"] == timedelta(days=days)
    assert result["results"][0]["unit"] == "W"
    for item in result["results"]:
        assert (item["count"], item["valid"], item["missing"]) == (2, 5, 288 * days - 5)
        assert item["episodes"][0]["end"] is None
        assert item["episodes"][1]["end"] == item["end"]
    assert before == (len(hass.bus.fired), len(hass.timers), hass.store_save_count)
    assert (
        not manager.records
        and not manager._analysis._due
        and not manager.config["rules"]
    )
    for invalid_days in (0, True, 31):
        with pytest.raises(ValueError, match="Invalid history range"):
            asyncio.run(manager.async_test_rule(data, history_days=invalid_days))


@pytest.mark.parametrize("anomaly", [False, True])
def test_preview_uses_draft_repetitions_and_reports_only_confirming_checks(
    hass, entry, recorder, anomaly
):
    calls, values = recorder
    values[:] = [10] * 30 + [21, 22, 10, 23, 24, None, 25, 26, 27, 10]
    manager = AlertManager(hass, entry)
    run = asyncio.run
    run(manager.async_setup())
    saved = run(manager.async_create_rule(payload(window=300, anomaly=anomaly)))

    def simulate(count):
        data = payload(window=300, anomaly=anomaly, confirmations=count)
        result = run(manager.async_test_rule(data, rule_id=saved["id"]))
        assert result["confirmations"] == count
        assert result["evaluation_interval"] == 300
        return result["results"][0]

    # Neither a normal check nor a missing measurement can bridge two runs.
    assert simulate(4)["count"] == 0
    result = simulate(3)
    assert result["count"] == 1
    (episode,) = result["episodes"]
    assert episode["confirmation_values"] == [25, 26, 27]
    assert episode["value"] == 27
    assert episode["start"] == NOW.timestamp() - 300
    assert episode["end"] == NOW.timestamp()
    assert simulate(1)["count"] == 2
    assert len(calls) == 3
    assert manager.rules[0].analysis == saved["analysis"]
    assert not manager.records
    run(manager.async_unload())


async def tick(manager, hass):
    due = min(manager._analysis._due.values())
    timer = next(
        t for t in reversed(hass.timers) if t.get("point") == due and not t["cancelled"]
    )
    timer["action"](due)
    await asyncio.gather(
        *(
            task
            for task in asyncio.all_tasks()
            if task.get_name() == "alert_manager history analysis"
        )
    )


def test_mean_rebuilds_consecutive_intervals_after_restart(
    hass, entry, recorder, set_now
):
    calls, values = recorder
    values[:] = [1] * 4 + [11] * 8
    manager = AlertManager(hass, entry)
    run = asyncio.run
    run(manager.async_setup())
    data = payload(window=1200, confirmations=3)
    rule = run(manager.async_create_rule(data))
    alert = f"rule:{rule['id']}:{ID}"
    run(tick(manager, hass))
    assert alert not in manager.records
    due = NOW.replace(minute=25)
    assert manager._analysis._due[rule["id"]] == due
    run(manager.async_unload())
    values.extend([12] * 4)
    set_now(due)
    manager = AlertManager(hass, entry)
    run(manager.async_setup())
    run(manager._async_finish_startup_reconciliation())
    run(tick(manager, hass))
    assert manager.records[alert].details.value == 12
    assert calls[-1]["end_time"] - calls[-1]["start_time"] == timedelta(hours=1)
    replay = run(manager.async_test_rule(data))["results"][0]
    assert replay["count"] == 1 and replay["episodes"][0]["start"] == due.timestamp()
    values.extend([10] * 4)
    set_now(due + timedelta(minutes=20))
    run(tick(manager, hass))
    assert alert not in manager.records
    run(manager.async_unload())


def test_live_lifecycle_manual_checks_and_recorder_outage(
    hass, entry, recorder, set_now, monkeypatch
):
    calls, values = recorder
    manager = AlertManager(hass, entry)
    run = asyncio.run
    run(manager.async_setup())
    rule = run(manager.async_create_rule(payload(window=300)))
    alert = f"rule:{rule['id']}:{ID}"
    run(tick(manager, hass))
    assert manager.records[alert].details.value == 30
    assert manager._analysis._due[rule["id"]] == NOW + timedelta(minutes=5)
    hass.states.set(ID, "0")
    run(manager.async_evaluate_entity(ID))
    assert alert in manager.records and len(calls) == 1
    values.append(None)
    set_now(NOW + timedelta(hours=1))
    run(tick(manager, hass))
    assert alert in manager.records

    async def failed(*args, **kwargs):
        raise HomeAssistantError("Recorder stopped")

    with monkeypatch.context() as m:
        m.setattr(hass.services, "async_call", failed)
        set_now(NOW + timedelta(hours=2))
        run(tick(manager, hass))
        assert alert in manager.records
        with pytest.raises(ValueError, match="Recorder history unavailable"):
            run(manager.async_test_rule(payload(window=300)))
    values.append(1)
    assert not run(manager.async_reevaluate_alert(alert))
    assert alert not in manager.records
    run(manager.async_set_monitoring(False))
    assert not manager._analysis._due
    run(manager.async_set_monitoring(True))
    assert manager._analysis._due
    run(manager.async_unload())
    assert manager._analysis._cancel is None


def test_manual_history_check_is_targeted_and_does_not_block_edits(
    hass, entry, recorder, monkeypatch
):
    calls, values = recorder
    hass.states.set("sensor.other", "0")
    manager = AlertManager(hass, entry)
    original = hass.services.async_call

    async def scenario():
        await manager.async_setup()
        rule = await manager.async_create_rule(
            {**payload(window=300), "entity_ids": [ID, "sensor.other"]}
        )
        key = f"rule:{rule['id']}:{ID}"
        other = f"rule:{rule['id']}:sensor.other"
        await tick(manager, hass)
        assert key in manager.records and other in manager.records
        values.append(1)
        assert not await manager.async_reevaluate_alert(key)
        assert calls[-1]["statistic_ids"] == [ID]
        assert other in manager.records

        async def delete_while_reading(*args, **kwargs):
            await manager.async_delete_rule(rule["id"])
            return await original(*args, **kwargs)

        values.append(30)
        monkeypatch.setattr(hass.services, "async_call", delete_while_reading)
        apply = AsyncMock(wraps=manager._analysis._apply_single)
        monkeypatch.setattr(manager._analysis, "_apply_single", apply)
        assert not await asyncio.wait_for(
            manager.async_reevaluate_alert(other), timeout=2
        )
        assert calls[-1]["statistic_ids"] == ["sensor.other"]
        apply.assert_not_awaited()
        assert not manager.records and not manager._analysis._due

    asyncio.run(scenario())


def test_scheduled_history_merges_state_events_but_manual_check_keeps_them_queued(
    hass, entry, recorder, monkeypatch
):
    """A pending state change must win over a scheduled targeted recheck."""
    calls, values = recorder
    hass.states.set(ID, "0")
    manager = AlertManager(hass, entry)

    async def scenario():
        await manager.async_setup()
        history = await manager.async_create_rule(payload(window=300))
        live = await manager.async_create_rule(
            {
                "name": "Live",
                "duration": 0,
                "source": "value",
                "entity_ids": [ID],
                "operator": "above",
                "value": 10,
            }
        )
        historical_key = f"rule:{history['id']}:{ID}"
        live_key = f"rule:{live['id']}:{ID}"

        # Hold the worker so the timer meets a pending state change for this entity.
        monkeypatch.setattr(manager, "_schedule_evaluation_flush", lambda: None)
        hass.states.set(ID, "42")
        manager._queue_entity_evaluations((ID,))
        await tick(manager, hass)
        assert manager.records[historical_key].details.value == 30
        assert manager.records[live_key].details.value == "42"
        assert not manager._queued_evaluation_entities

        hass.states.set(ID, "0")
        manager._queue_entity_evaluations((ID,))
        values.append(1)
        assert not await manager.async_reevaluate_alert(historical_key)
        assert historical_key not in manager.records and live_key in manager.records
        assert manager._queued_evaluation_entities == {ID}
        await manager._async_flush_queued_evaluations()
        assert live_key not in manager.records and len(calls) == 2

    asyncio.run(scenario())


def test_history_sample_is_local_to_one_evaluation_even_on_failure(
    hass, entry, recorder, set_now, monkeypatch
):
    """A nested ordinary evaluation must never see the in-flight measurement."""
    manager = AlertManager(hass, entry)

    async def scenario():
        await manager.async_setup()
        rule = await manager.async_create_rule(payload(window=300))
        key = f"rule:{rule['id']}:{ID}"
        evaluate = manager.async_evaluate_entity
        nested = []

        async def fail_after_nested_evaluation(entity_id, **kwargs):
            await evaluate(entity_id)
            nested.append(key in manager.records)
            raise RuntimeError("evaluation interrupted")

        with monkeypatch.context() as patch:
            patch.setattr(
                manager, "async_evaluate_entity", fail_after_nested_evaluation
            )
            await tick(manager, hass)
        assert nested == [False]
        await evaluate(ID)
        assert key not in manager.records
        set_now(NOW + timedelta(minutes=5))
        await tick(manager, hass)
        assert manager.records[key].details.value == 30

    asyncio.run(scenario())


def test_overlapping_history_rules_share_reads_across_batches(hass, recorder):
    calls, _ = recorder
    targets = [f"sensor.meter_{i:02}" for i in range(51)]
    rules = [
        Rule.create({**payload(window=300), "entity_ids": targets[:50]}),
        Rule.create({**payload(window=300), "entity_ids": targets[49:]}),
    ]
    results = asyncio.run(async_analyze(hass, rules, NOW))
    assert [call["statistic_ids"] for call in calls] == [targets[:50], targets[50:]]
    assert len(results) == 52
    for rule in rules:
        assert results[f"rule:{rule.id}:{targets[49]}"]["match"]


def test_raw_history_shares_matching_windows_across_metrics(hass, monkeypatch):
    calls = []

    async def history(domain, service, data, **kwargs):
        assert service == "get_history"
        calls.append(data)
        start = data["start_time"].timestamp()
        end = data["end_time"].timestamp()
        return {
            "history": {
                ID: [row(start, end - 60, state="3"), row(end - 60, end, state="5")]
            }
        }

    monkeypatch.setattr(hass.services, "async_call", history)
    total = Rule.create(payload("sum"))
    delta = Rule.create({**payload("delta"), "evaluation_interval": 300})
    results = asyncio.run(async_analyze(hass, [total, delta], NOW.replace(minute=6)))
    assert len(calls) == 1
    assert results[f"rule:{total.id}:{ID}"]["value"] == 5
    assert results[f"rule:{delta.id}:{ID}"]["value"] == 2


def test_edit_during_recorder_read_invalidates_match_for_the_same_rule_id(
    hass, entry, recorder, monkeypatch
):
    """The old threshold matched, but a response after the edit must be discarded."""
    manager = AlertManager(hass, entry)
    original = hass.services.async_call
    calls, _ = recorder

    async def scenario():
        await manager.async_setup()
        rule = await manager.async_create_rule(payload(window=300))

        async def edit_while_reading(*args, **kwargs):
            await manager.async_update_rule(rule["id"], {"value": 50})
            return await original(*args, **kwargs)

        with monkeypatch.context() as patch:
            patch.setattr(hass.services, "async_call", edit_while_reading)
            await asyncio.wait_for(tick(manager, hass), timeout=2)
        assert not manager.records and len(calls) == 1
        assert manager._analysis._due[rule["id"]] == NOW
        await tick(manager, hass)
        assert not manager.records and len(calls) == 2
        assert manager._analysis._due[rule["id"]] == NOW + timedelta(minutes=5)

    asyncio.run(scenario())


def test_stale_query_cannot_activate_a_deleted_rule(hass, entry, recorder, monkeypatch):
    manager = AlertManager(hass, entry)
    original = hass.services.async_call

    async def scenario():
        await manager.async_setup()
        rule = await manager.async_create_rule(payload(window=300))

        async def delete_while_reading(*args, **kwargs):
            await manager.async_delete_rule(rule["id"])
            return await original(*args, **kwargs)

        monkeypatch.setattr(hass.services, "async_call", delete_while_reading)
        await asyncio.wait_for(tick(manager, hass), timeout=2)
        assert not manager.records and not manager._analysis._due

    asyncio.run(scenario())


@pytest.mark.parametrize("always_truncated", [True, False])
def test_bounded_truncated_history_never_counts_a_carried_value(
    hass, monkeypatch, always_truncated
):
    rule = Rule.create(payload("sum"))
    calls = []

    async def history(domain, service, data, **kwargs):
        assert service == "get_history" and data["allow_truncation"]
        calls.append(data)
        start, end = data["start_time"].timestamp(), data["end_time"].timestamp()
        if always_truncated or len(calls) == 1:
            end = start + 60
        return {
            "history": {ID: [row(start, end, state="25")]},
            "truncated": [ID] if always_truncated or len(calls) == 1 else [],
        }

    monkeypatch.setattr(hass.services, "async_call", history)
    result = asyncio.run(async_analyze(hass, [rule], NOW))[f"rule:{rule.id}:{ID}"]
    if always_truncated:
        assert result["error"] == "recorder_history_truncated" and len(calls) == 12
    else:
        assert result["value"] == 0 and len(calls) == 2


def test_restart_freezes_band_until_recovery_then_edit_discards_it(
    hass, entry, recorder, set_now
):
    _, values = recorder
    values[:] = [10] * 7 + [25, 25]
    run = asyncio.run
    manager = AlertManager(hass, entry)
    run(manager.async_setup())
    rule = run(
        manager.async_create_rule(
            payload(window=300, anomaly=True, reference_periods=7)
        )
    )
    key = f"rule:{rule['id']}:{ID}"
    run(tick(manager, hass))
    assert manager.records[key].details.condition_params["reference"] == 10
    run(manager.async_unload())
    values[:] = [25] * 9
    set_now(NOW + timedelta(days=1))
    restored = AlertManager(hass, entry)
    run(restored.async_setup())
    run(restored._async_finish_startup_reconciliation())
    run(tick(restored, hass))
    assert restored.records[key].details.condition_params["upper"] == 12
    values.append(10)
    assert not run(restored.async_reevaluate_alert(key))
    values[:] = [10] * 7 + [30, 30]
    set_now(NOW + timedelta(days=2))
    run(tick(restored, hass))
    assert key in restored.records
    run(
        restored.async_update_rule(
            rule["id"], {"analysis": {**rule["analysis"], "direction": "down"}}
        )
    )
    assert key not in restored.records
    run(tick(restored, hass))
    assert key not in restored.records
    updated = run(
        restored.async_update_rule(
            rule["id"], {"source": "value", "operator": "above", "value": 10}
        )
    )
    assert "analysis" not in updated and not restored._analysis._due
    assert restored.records[key].details.source == "value"


def test_replay_matches_live_decisions_including_active_and_missing_windows(
    hass, recorder
):
    _, values = recorder
    rule = Rule.create(payload(window=300, anomaly=True, reference_periods=7))
    key = f"rule:{rule.id}:{ID}"
    series = (
        [10] * 12 + [20, 20, None] + [20] * 8 + [10, 20, 20, 20, 20, 20, 20, 10, 10]
    )
    values[:] = series
    replay = asyncio.run(async_analyze(hass, [rule], NOW, days=1))[key]
    active = {}
    observed = []
    for index in range(len(series) - 24, len(series)):
        values[:] = series[: index + 1]
        point = NOW - timedelta(minutes=5 * (len(series) - 1 - index))
        live = asyncio.run(async_analyze(hass, [rule], point, active=active))[key]
        if live["match"] is None:
            continue
        if live["match"] and not active:
            middle, lower, upper = live["band"]
            active[key] = {"reference": middle, "lower": lower, "upper": upper}
            observed.append(
                {
                    "start": live["end"] + 300,
                    "end": None,
                    "value": live["value"],
                    "band": live["band"],
                    "confirmation_values": series[index - 1 : index + 1],
                }
            )
        elif active and not live["match"]:
            active.clear()
            observed[-1]["end"] = live["end"] + 300
    assert replay["episodes"] == observed[::-1]
    assert replay["count"] == len(observed) > 0


def test_busy_history_continues_at_the_first_omitted_transition(hass, monkeypatch):
    rule = Rule.create(payload("count", target_state="on"))
    end = make_plan(rule, NOW).ranges[-1][1]
    cut = end - 10
    calls = []

    async def history(domain, service, data, **kwargs):
        calls.append(data)
        start = data["start_time"].timestamp()
        if len(calls) == 1:
            return {
                "history": {
                    ID: [
                        row(start, cut - 5, state="off"),
                        row(cut - 5, cut, state="on"),
                    ]
                },
                "truncated": [ID],
            }
        assert start < cut
        return {
            "history": {
                ID: [
                    row(start, cut, state="on"),
                    row(cut, cut + 1, state="off"),
                    row(cut + 1, end, state="on"),
                ]
            }
        }

    monkeypatch.setattr(hass.services, "async_call", history)
    result = asyncio.run(async_analyze(hass, [rule], NOW, days=1))[
        f"rule:{rule.id}:{ID}"
    ]
    assert result["value"] == 2 and result["valid"] == 24


def test_preview_never_delays_live_checks_or_updates_alerts(
    hass, entry, recorder, monkeypatch
):
    manager = AlertManager(hass, entry)
    service = hass.services.async_call
    started, release = asyncio.Event(), asyncio.Event()

    async def waiting_preview(domain, operation, data, **kwargs):
        if data["end_time"] - data["start_time"] > timedelta(days=1):
            started.set()
            await release.wait()
        return await service(domain, operation, data, **kwargs)

    async def scenario():
        await manager.async_setup()
        rule = await manager.async_create_rule(payload(window=300))
        preview = asyncio.create_task(manager.async_test_rule(payload(window=300)))
        await started.wait()
        await tick(manager, hass)
        key = f"rule:{rule['id']}:{ID}"
        assert key in manager.records and not preview.done()
        due = manager._analysis._due.copy()
        await manager.async_create_rule(
            {
                **payload(window=300),
                "source": "value",
                "analysis": None,
                "duration": 0,
                "value": 20000,
            }
        )
        assert due == manager._analysis._due
        saved = hass.store_save_count
        release.set()
        result = await preview
        assert result["results"][0]["count"] == 2
        assert hass.store_save_count == saved and manager._analysis._due == due

    monkeypatch.setattr(hass.services, "async_call", waiting_preview)
    asyncio.run(asyncio.wait_for(scenario(), timeout=3))


@pytest.mark.parametrize(
    ("mode", "count"), [("time_slot", 14), ("day_type", 20), ("same_weekday", 8)]
)
def test_slot_reference_restored_and_preview_cannot_change_active_rule(
    hass, entry, recorder, set_now, mode, count
):
    calls, values = recorder
    values[:] = [10] * 288 * 60 + [25]
    data = payload(window=300, anomaly=True, reference_mode=mode, confirmations=1)
    run = asyncio.run
    manager = AlertManager(hass, entry)
    run(manager.async_setup())
    rule = run(manager.async_create_rule(data))
    key = f"rule:{rule['id']}:{ID}"
    run(tick(manager, hass))
    params = manager.records[key].details.condition_params
    assert params["reference_count"] == count and params["reference"] == 10
    cutoff = params["slot_cutoff"]
    assert manager.records[key].details.condition_key == f"rule.{mode}"
    run(manager.async_unload())
    restored = AlertManager(hass, entry)
    set_now(NOW + timedelta(hours=1))
    values.append(30)
    run(restored.async_setup())
    run(restored._async_finish_startup_reconciliation())
    run(tick(restored, hass))
    assert restored.records[key].details.condition_params["slot_cutoff"] == cutoff
    due = restored._analysis._due.copy()
    run(restored.async_test_rule(data, history_days=7))
    assert restored.records[key].details.condition_params["slot_cutoff"] == cutoff
    assert restored._analysis._due == due
    assert len(calls) == 3


def test_toggle_threshold_on_existing_anomaly_in_yaml_and_live_monitoring(
    hass, entry, recorder
):
    manager = AlertManager(hass, entry)
    calls, values = recorder
    values[:] = [10] * 8 + [20]

    async def scenario():
        await manager.async_setup()
        data = payload(window=300, anomaly=True, confirmations=1, reference_periods=7)
        rule = await manager.async_create_rule(
            {**data, "operator": "above", "value": 25}
        )
        key = f"rule:{rule['id']}:{ID}"
        await tick(manager, hass)
        assert calls and key not in manager.records
        updated = await manager.async_update_rule(rule["id"], {"value": 15})
        assert updated["operator"] == "above"
        await tick(manager, hass)
        assert manager.records[key].details.comparison_value == 15
        plain = await manager.async_update_rule_yaml(
            rule["id"], dump_rule_yaml(Rule.create(data))
        )
        assert "operator" not in plain and "value" not in plain
        await tick(manager, hass)
        assert manager.records[key].details.operator is None
        assert manager.records[key].details.comparison_value is None

    asyncio.run(scenario())


@pytest.mark.parametrize(
    ("width", "step"),
    [
        (300, 300),
        (600, 300),
        (900, 300),
        (1800, 300),
        (3600, 600),
        (7200, 1200),
        (10800, 1800),
        (14400, 2400),
        (21600, 3600),
        (28800, 4800),
        (43200, 7200),
        (86400, 14400),
    ],
)
@pytest.mark.parametrize("anomaly", [False, True])
def test_automatic_history_intervals_use_the_same_clock_in_replay(width, step, anomaly):
    data = payload(window=width, anomaly=anomaly, confirmations=2)
    if not anomaly:
        step = width
    rule = Rule.create(data)
    assert rule.evaluation_interval == step
    assert parse_rule_yaml(dump_rule_yaml(rule)).evaluation_interval == step
    assert Rule.from_dict(rule.as_dict()) == rule
    live = make_plan(rule, NOW)
    replay = make_plan(rule, NOW, days=7)
    assert len(replay.ranges) - replay.first == 7 * 86400 // step
    assert live.ranges[-2:] == replay.ranges[-2:]
    assert live.ranges[-1][1] - live.ranges[-2][1] == step
    assert live.ranges[-1][1] - live.ranges[-1][0] == width
    assert live.next_run == replay.next_run
    assert NOW < live.next_run <= NOW + timedelta(seconds=step)
    assert make_plan(rule, live.next_run).ranges[-1][1] == live.ranges[-1][1] + step


def test_rolling_previous_references_are_complete_and_exclude_confirmations():
    data = payload(anomaly=True, window=7200, reference_periods=7, confirmations=3)
    rule = Rule.create(data)
    live = make_plan(rule, NOW)
    replay = make_plan(rule, NOW, days=1)
    # Live reads seven reference values, not all 42 intermediate windows.
    assert len(live.ranges) == 10
    assert live.ranges[6][1] == live.ranges[7][0]
    assert all(live.ranges[i][1] == live.ranges[i + 1][0] for i in range(7))
    assert replay.reference_stride == 6
    assert replay.ranges[-45:-3:6] == live.ranges[:7]
    cutoff = live.ranges[7][0]
    # Seven unequal past readings expose any accidental overlap or stride error.
    rows = [
        row(t, t + 300, mean=100 if t >= cutoff else 7 - (cutoff - t - 1) // 7200)
        for t in range(live.ranges[0][0], live.ranges[-1][1], 300)
    ]
    for plan in (live, replay):
        result = analyze(rule, plan, rows)
        assert result["reference_count"] == 7
        assert result["band"][0] == 4
        assert result["match"] is True


def test_only_the_window_controls_the_history_interval():
    old = Rule.create({**payload(window=7200), "evaluation_interval": 600}).as_dict()
    assert (
        Rule.from_dict(merge_rule_update(old, {"name": "Meter"})).evaluation_interval
        == 7200
    )
    edit = {"analysis": {"window": 14400, "metric": "mean"}}
    assert Rule.from_dict(merge_rule_update(old, edit)).evaluation_interval == 14400
    edit["evaluation_interval"] = 0
    assert Rule.from_dict(merge_rule_update(old, edit)).evaluation_interval == 14400
    assert "evaluation_interval" not in dump_rule_yaml(Rule.from_dict(old))
    changed = {"source": "value", "operator": "above", "value": 2}
    assert Rule.from_dict(merge_rule_update(old, changed)).evaluation_interval == 0


def test_recorder_io_failure_isolated_per_batch_and_retried(
    hass, entry, recorder, monkeypatch, set_now
):
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    first = asyncio.run(manager.async_create_rule(payload(window=600)))
    second = asyncio.run(
        manager.async_create_rule({**payload(window=300), "name": "Second"})
    )
    original = hass.services.async_call
    calls = 0

    async def fail_once(*args, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            raise OSError("Recorder temporarily unavailable")
        return await original(*args, **kwargs)

    monkeypatch.setattr(hass.services, "async_call", fail_once)
    asyncio.run(tick(manager, hass))
    assert calls == 2
    assert f"rule:{second['id']}:{ID}" in manager.records
    assert f"rule:{first['id']}:{ID}" not in manager.records
    assert manager._analysis._due[first["id"]] == NOW + timedelta(minutes=5)
    assert manager._analysis._cancel is not None
    set_now(NOW + timedelta(minutes=5))
    asyncio.run(tick(manager, hass))
    assert f"rule:{first['id']}:{ID}" in manager.records


@pytest.mark.parametrize("change", ["none", "pause", "edit", "stop"])
def test_failed_automatic_analysis_respects_generation_and_future_deadlines(
    hass, entry, recorder, set_now, monkeypatch, change
):
    manager = AlertManager(hass, entry)

    async def scenario():
        await manager.async_setup()
        rule = await manager.async_create_rule(payload(window=300))
        late = await manager.async_create_rule({**payload(window=600), "name": "Later"})
        future = NOW + timedelta(hours=2)
        manager._analysis._due[late["id"]] = future

        async def unexpected(*args, **kwargs):
            if change == "pause":
                await manager.async_set_monitoring(False)
            if change == "edit":
                await manager.async_delete_rule(rule["id"])
            if change == "stop":
                await manager.async_unload()
            raise RuntimeError("unexpected failure")

        with monkeypatch.context() as patch:
            patch.setattr(hass.services, "async_call", unexpected)
            await asyncio.wait_for(tick(manager, hass), timeout=2)
        if change in ("pause", "stop"):
            assert manager._analysis._cancel is None
            return
        assert manager._analysis._due[late["id"]] == future
        assert manager._analysis._cancel is not None
        if change == "edit":
            assert rule["id"] not in manager._analysis._due
            return
        assert manager._analysis._due[rule["id"]] == NOW + timedelta(minutes=5)
        set_now(NOW + timedelta(minutes=5))
        await tick(manager, hass)
        assert f"rule:{rule['id']}:{ID}" in manager.records

    asyncio.run(scenario())
