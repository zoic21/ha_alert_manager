"""Local time-of-day references shared by replay and monitoring."""

import asyncio
from datetime import UTC, datetime, timedelta
from itertools import pairwise
from zoneinfo import ZoneInfo

import pytest
from test_history_analysis import HOUR, ID, NOW, payload, row

from custom_components.alert_manager.analysis_recorder import async_analyze
from custom_components.alert_manager.history_analysis import (
    DAY,
    analyze,
    make_plan,
    read_ranges,
)
from custom_components.alert_manager.models import Rule
from custom_components.alert_manager.yaml_io import dump_rule_yaml, parse_rule_yaml

PARIS = ZoneInfo("Europe/Paris")


def slot_rule(metric="mean", **settings):
    return Rule.create(
        payload(metric, anomaly=True, reference_mode="time_slot", **settings)
    )


def series(plan, metric, fn, days=18):
    first = plan.ranges[0][0] - days * DAY
    last = plan.ranges[-1][1]
    return [
        row(
            t,
            t + plan.resolution,
            **{metric: fn(datetime.fromtimestamp(t, plan.slot_zone))},
        )
        for t in range(first, last, plan.resolution)
    ]


@pytest.mark.parametrize("anomaly", [True, False])
def test_mode_is_opt_in_and_round_trips(anomaly):
    regular = Rule.create(payload(anomaly=anomaly))
    assert "reference_mode" not in regular.as_dict()["analysis"]
    plan = make_plan(regular, NOW)
    assert plan.slot_zone is None
    assert len(plan.ranges) == (32 if anomaly else 1)
    if not anomaly:
        with pytest.raises(ValueError, match="Invalid history reference mode"):
            Rule.create(payload(reference_mode="time_slot"))
        return
    rule = slot_rule()
    assert rule.analysis["reference_periods"] == 14
    assert rule.analysis["sensitivity"] == "normal"
    assert parse_rule_yaml(dump_rule_yaml(rule)).analysis == rule.analysis
    assert Rule.from_dict(rule.as_dict()) == rule


@pytest.mark.parametrize(
    "settings",
    [
        {"reference_mode": None},
        {"reference_mode": True},
        {"reference_mode": []},
        {"reference_mode": "weekday"},
        {"reference_mode": "time_slot", "window": DAY, "reference_periods": 0},
        {"reference_mode": "time_slot", "reference_periods": 6},
        {"reference_mode": "time_slot", "reference_periods": 91},
        {"reference_mode": "time_slot", "sensitivity": "custom", "deviations": -1},
        {"reference_mode": "time_slot", "direction": "sideways"},
    ],
)
def test_invalid_anomaly_learning_settings(settings):
    with pytest.raises(ValueError):
        Rule.create(payload(anomaly=True, **settings))


@pytest.mark.parametrize(
    "settings",
    [{"reference_periods": 14}, {"direction": "up"}, {"sensitivity": "normal"}],
)
def test_period_never_learns_a_baseline(settings):
    with pytest.raises(ValueError):
        Rule.create(payload(**settings))


def water_rule(*, confirmations=1):
    return Rule.create(
        {
            **payload(
                "change",
                anomaly=True,
                window=7200,
                parts=4,
                reference_mode="time_slot",
                confirmations=confirmations,
            ),
            "operator": "above",
            "value": 0.0059,
            "evaluation_interval": 600,
        }
    )


@pytest.mark.parametrize(("hour", "expected"), [(21, False), (4, True)])
def test_same_24_litres_normal_in_evening_unusual_at_night(hour, expected):
    rule = water_rule()
    now = datetime(2026, 12, 21, hour, 5, tzinfo=PARIS)
    plan = make_plan(rule, now)
    start, end = plan.ranges[-1]
    assert plan.period == "5minute"
    assert plan.next_run == now + timedelta(minutes=20)
    rows = series(
        plan,
        "change",
        lambda dt: 0.001 if dt.hour in (19, 20) or dt.timestamp() >= start else 0,
    )
    result = analyze(rule, plan, rows)
    assert result["value"] == pytest.approx(0.024)
    assert result["match"] is expected
    assert result["band"][0] == pytest.approx(0 if expected else 0.024)
    assert result["reference_count"] == 14
    if expected:
        event = result["episodes"][0]
        assert event["window_start"] == start and event["window_end"] == end
        assert event["reference_count"] == 14 and event["start"] == now.timestamp()


@pytest.mark.parametrize(
    ("total", "distributed", "expected"),
    [(0.004, True, False), (0.024, False, False), (0.024, True, True)],
)
def test_rolling_anomaly_preserves_threshold_parts_and_confirmation(
    total, distributed, expected
):
    rule = water_rule(confirmations=11)
    plan = make_plan(rule, NOW)
    assert len(plan.ranges) == 11
    first = plan.ranges[0][0]

    def use(dt):
        if dt.timestamp() < first or (
            not distributed and first <= dt.timestamp() < first + 1800
        ):
            return 0
        return total / 24

    sample = analyze(rule, plan, series(plan, "change", use))
    assert sample["match"] is expected


def test_confirmations_each_use_their_own_slot_and_direction():
    rule = slot_rule(confirmations=2, window=300)
    plan = make_plan(rule, NOW)
    replay = make_plan(rule, NOW, days=7)
    rows = series(plan, "mean", lambda dt: 100 if dt.minute == 55 else 10)
    rows[-1]["mean"] = 16
    assert not analyze(rule, plan, rows)["match"]  # first slot normal
    assert not analyze(rule, replay, rows)["episodes"]
    rows[-2]["mean"] = 50
    assert not analyze(rule, plan, rows)["match"]  # down then up
    assert not analyze(rule, replay, rows)["episodes"]
    rows[-2]["mean"] = 130
    assert analyze(rule, plan, rows)["match"]
    (episode,) = analyze(rule, replay, rows)["episodes"]
    assert episode["confirmation_values"] == [130, 16]


def test_earlier_days_only_and_no_fallback_to_unrelated_hours():
    rule = slot_rule(reference_periods=7, confirmations=1, window=300)
    plan = make_plan(rule, NOW, 1)
    rows = series(plan, "mean", lambda dt: 100 if dt.hour == 12 else 10)
    n = DAY // plan.resolution
    rows[-n]["mean"] = 150
    result = analyze(rule, plan, rows)
    assert result["episodes"][0]["band"] == (100, 80, 120)
    assert result["episodes"][0]["end"] == plan.ranges[1][1] + 300
    for sample in rows[1 - n :]:
        sample["mean"] = 2000
    assert analyze(rule, plan, rows)["episodes"][0]["band"] == (100, 80, 120)
    rows[-8 * n]["mean"] = None
    result = analyze(rule, plan, rows)
    assert result["learning"] == 1 and result["missing"] == 0
    assert result["episodes"][0]["start"] == plan.ranges[1][1] + 300


def test_missing_references_are_not_zero_or_a_recovery():
    rule = slot_rule(reference_periods=7, confirmations=1)
    plan = make_plan(rule, NOW)
    rows = series(plan, "mean", lambda dt: 12, days=6)
    result = analyze(rule, plan, rows, active=True, cutoff=plan.ranges[0][0])
    assert result["reference_count"] == 6 and result["learning"] == 1
    assert result["band"] is None and result["match"] is None


@pytest.mark.parametrize(("month", "day"), [(3, 30), (10, 26)])
def test_two_hour_window_follows_paris_clock_after_dst_change(month, day):
    # 20:00 UTC aligns to different local times across the change.
    now = datetime(2026, month, day, 20, 5, tzinfo=UTC).astimezone(PARIS)
    rule = slot_rule(window=2 * HOUR, confirmations=1)
    plan = make_plan(rule, now)
    today = now.hour
    rows = series(plan, "mean", lambda dt: 20 if today - 2 <= dt.hour < today else 100)
    result = analyze(rule, plan, rows)
    assert result["reference_count"] == 14
    assert result["band"] == (20, 16, 24)
    assert result["match"] is False


@pytest.mark.parametrize(("month", "day", "count"), [(3, 30, 13), (10, 26, 14)])
def test_absent_hour_skipped_repeated_hour_counted_once(month, day, count):
    now = datetime(2026, month, day, 3, 5, tzinfo=PARIS)
    rule = slot_rule(confirmations=1)
    plan = make_plan(rule, now)
    result = analyze(rule, plan, series(plan, "mean", lambda dt: 20))
    assert result["reference_count"] == count
    assert result["match"] is False


@pytest.mark.parametrize(("month", "day"), [(3, 29), (10, 25)])
def test_crossing_clock_change_is_indeterminate(month, day):
    now = datetime(2026, month, day, 1, 5, tzinfo=UTC).astimezone(PARIS)
    rule = slot_rule(confirmations=1)
    plan = make_plan(rule, now)
    result = analyze(rule, plan, series(plan, "mean", lambda dt: 20))
    assert result["match"] is None and result["missing"] == 1


def test_midnight_raw_state_spans_use_normal_sensitivity_after_migration():
    rule = slot_rule(
        "duration",
        target_state="on",
        confirmations=1,
        sensitivity="custom",
        min_absolute=300,
    )
    plan = make_plan(rule, datetime(2026, 12, 22, 0, 5, tzinfo=PARIS))
    start, end = plan.ranges[0]
    rows = [
        row(start - 18 * DAY, start, state="off"),
        row(start, start + 240, state="on"),
        row(start + 240, end, state="off"),
    ]
    assert rule.analysis["sensitivity"] == "normal"
    assert "min_absolute" not in rule.analysis
    assert not analyze(rule, plan, [row(start - 18 * DAY, end, state="off")])["match"]
    result = analyze(rule, plan, rows)
    assert result["match"] and result["value"] == 240
    rows = [row(start - 18 * DAY, start, state="off"), row(start, end, state="on")]
    result = analyze(rule, plan, rows)
    assert result["match"] and result["value"] == HOUR


@pytest.mark.parametrize(
    ("mode", "periods"), [("time_slot", 7), ("day_type", 28), ("same_weekday", 8)]
)
def test_replay_matches_live_across_changing_slots_and_long_incident(
    hass, monkeypatch, mode, periods
):
    rule = Rule.create(
        payload(
            anomaly=True,
            window=300,
            reference_mode=mode,
            reference_periods=periods,
            confirmations=1,
            direction="up",
        )
    )
    key = f"rule:{rule.id}:{ID}"
    first = int(NOW.replace(minute=0).timestamp()) - 8 * DAY
    last = first + 6 * DAY
    calls = []

    async def statistics(domain, service, data, **kwargs):
        a, b = (int(data[k].timestamp()) for k in ("start_time", "end_time"))
        calls.append((a, b))
        return {
            "statistics": {
                ID: [
                    row(
                        t,
                        t + 300,
                        mean=80 if first <= t < last else 10 + t // HOUR % 24,
                    )
                    for t in range(a, b, 300)
                ]
            }
        }

    monkeypatch.setattr(hass.services, "async_call", statistics)

    async def scenario():
        preview = (await async_analyze(hass, [rule], NOW, days=30))[key]
        assert len(calls) == 1
        assert preview["count"] == 1
        assert preview["episodes"][0]["start"] == first + 300 + 300
        assert preview["episodes"][0]["end"] == last + 300 + 300
        active = {}
        for t in (first, first + 300, first + 2 * DAY, last - HOUR, last):
            now = datetime.fromtimestamp(t + 300 + 300, UTC)
            calls.clear()
            sample = (await async_analyze(hass, [rule], now, active=active))[key]
            assert sample["match"] is (t < last)
            assert sample["band"][0] == 10 + t // HOUR % 24
            if t < last:
                assert sample["slot_cutoff"] == first
                active[key] = {"slot_cutoff": sample["slot_cutoff"], "reference": 999}
            if t >= first + 2 * DAY:
                assert len(calls) == 2
                assert calls[0][1] == first and calls[1][0] == t

    asyncio.run(scenario())


def test_long_incident_uses_bounded_pre_incident_and_current_ranges():
    rule = water_rule()
    plan = make_plan(rule, NOW)
    start, end = plan.ranges[0]
    cutoff = start - 365 * DAY
    older, recent = read_ranges(rule, plan, cutoff)
    assert older[1] == cutoff and older[1] - older[0] < 16 * DAY
    assert recent == (start, end)


def test_long_confirmation_excludes_every_hour_in_the_confirmation_block():
    rule = slot_rule(window=12 * HOUR, confirmations=8, reference_periods=7)
    plan = make_plan(rule, NOW)
    first = plan.ranges[0][0]
    rows = series(plan, "mean", lambda dt: 30 if dt.timestamp() >= first else 10)
    result = analyze(rule, plan, rows)
    assert result["match"] and result["reference_count"] == 7
    assert result["band"] == (10, 8, 12)
    assert result["slot_cutoff"] == first


@pytest.mark.parametrize(
    ("op", "threshold", "current", "expected"),
    [
        ("below", 30, 20, False),
        ("below", 30, 4, True),
        ("below", 3, 4, False),
        ("between", [0, 9], 4, True),
        ("outside", [5, 12], 4, True),
        ("outside", [0, 5], 11, False),
    ],
)
def test_anomaly_operator_and_expected_side_both_matter(
    op, threshold, current, expected
):
    rule = Rule.create(
        {
            **payload(anomaly=True, confirmations=1, reference_mode="time_slot"),
            "operator": op,
            "value": threshold,
        }
    )
    plan = make_plan(rule, NOW)
    rows = series(plan, "mean", lambda dt: 10)
    for bucket in rows[-12:]:
        bucket["mean"] = current
    assert analyze(rule, plan, rows)["match"] is expected


def test_replay_checks_each_rolling_slot_against_matching_days_only():
    rule = water_rule(confirmations=6)
    plan = make_plan(rule, datetime(2026, 12, 21, 16, 5, tzinfo=PARIS), 7)

    def usage(dt):
        return 0.001 if 17 <= dt.hour < 21 or (dt.day == 19 and dt.hour < 4) else 0

    rows = series(plan, "change", usage)
    replay = analyze(rule, plan, rows)
    assert replay["valid"] == 504
    assert replay["count"] == 1
    incident = replay["episodes"][0]
    assert incident["value"] == pytest.approx(0.024)
    assert incident["band"] == (0, 0, 0)
    assert datetime.fromtimestamp(incident["start"], PARIS) == datetime(
        2026, 12, 19, 3, 25, tzinfo=PARIS
    )
    assert datetime.fromtimestamp(incident["end"], PARIS) == datetime(
        2026, 12, 19, 4, 45, tzinfo=PARIS
    )
    regular = rule.as_dict()
    regular["source"] = "period"
    regular["value"] = 0.0009
    regular["analysis"] = {
        "metric": "change",
        "window": 1200,
        "confirmations": 6,
    }
    baseline = Rule.from_dict(regular)
    assert (
        analyze(
            baseline,
            make_plan(baseline, datetime(2026, 12, 21, 16, 5, tzinfo=PARIS), 7),
            rows,
        )["count"]
        == 8
    )


def test_anomaly_threshold_yaml_and_storage_round_trip():
    rule = water_rule(confirmations=10)
    stored = rule.as_dict()
    assert stored["operator"] == "above" and stored["value"] == 0.0059
    assert stored["analysis"]["direction"] == "up"
    assert Rule.from_dict(stored) == rule
    restored = parse_rule_yaml(dump_rule_yaml(rule))
    assert {**restored.as_dict(), "id": rule.id} == stored


def test_change_distribution_also_applies_without_fixed_threshold():
    rule = slot_rule("change", window=7200, parts=4, confirmations=1)
    plan = make_plan(rule, NOW)
    start, _ = plan.ranges[-1]
    rows = series(plan, "change", lambda dt: 1 if dt.timestamp() >= start else 0)
    assert analyze(rule, plan, rows)["match"] is True
    for bucket in rows[-6:]:
        bucket["change"] = 0
    assert analyze(rule, plan, rows)["match"] is False


@pytest.mark.parametrize(("mode", "count"), [("day_type", 28), ("same_weekday", 8)])
@pytest.mark.parametrize("width", [2 * HOUR, DAY])
def test_calendar_reference_settings_round_trip(mode, count, width):
    data = payload(anomaly=True, reference_mode=mode, window=width)
    rule = Rule.create(data)
    assert rule.analysis["reference_periods"] == count
    assert parse_rule_yaml(dump_rule_yaml(rule)).analysis == rule.analysis
    assert Rule.from_dict(rule.as_dict()) == rule
    with pytest.raises(ValueError, match="Invalid history reference mode"):
        Rule.create(payload(reference_mode=mode, window=width))
    rolling = Rule.create({**data, "evaluation_interval": 600})
    assert rolling.evaluation_interval == max(300, width // 6)
    assert "evaluation_interval" not in dump_rule_yaml(rolling)


@pytest.mark.parametrize(
    ("mode", "count"),
    [("day_type", 27), ("day_type", 91), ("same_weekday", 6), ("same_weekday", 13)],
)
def test_calendar_reference_bounds(mode, count):
    with pytest.raises(ValueError, match="Invalid anomaly settings"):
        Rule.create(payload(anomaly=True, reference_mode=mode, reference_periods=count))


@pytest.mark.parametrize(
    ("mode", "day", "level", "count"),
    [
        ("day_type", 18, 10, 20),
        ("day_type", 19, 40, 8),
        ("day_type", 20, 40, 8),
        ("same_weekday", 18, 10, 8),
        ("same_weekday", 19, 40, 8),
        ("same_weekday", 20, 80, 8),
    ],
)
@pytest.mark.parametrize("width", [HOUR, DAY])
def test_calendar_reference_only_uses_matching_local_days(
    mode, day, level, count, width
):
    rule = Rule.create(
        payload(anomaly=True, reference_mode=mode, window=width, confirmations=1)
    )
    # A 24 h check starts at 01:00 local in winter, shorter slots at midnight.
    offset = int(width == DAY)
    now = datetime(2026, 12, day, offset, 5, tzinfo=PARIS) + timedelta(seconds=width)
    plan = make_plan(rule, now)
    start = plan.ranges[0][0]

    def baseline(dt):
        if dt.timestamp() >= start:
            return 60
        if width < DAY and dt.hour:
            return 999
        dt -= timedelta(hours=offset)
        # Both weekend days have the same baseline unless testing a specific weekday.
        if dt.weekday() == 6 and mode == "same_weekday":
            return 80
        return 40 if dt.weekday() >= 5 else 10

    sample = analyze(rule, plan, series(plan, "mean", baseline, days=65))
    assert sample["reference_mode"] == mode
    assert sample["reference_count"] == count
    assert sample["band"][0] == level
    assert sample["match"] and sample["slot_cutoff"] == start
    assert sample["episodes"][0]["reference_count"] == count


@pytest.mark.parametrize(("mode", "days"), [("same_weekday", 48), ("day_type", 21)])
def test_short_history_never_falls_back_to_other_weekdays(mode, days):
    rule = Rule.create(payload(anomaly=True, reference_mode=mode, confirmations=1))
    plan = make_plan(rule, datetime(2026, 12, 19, 10, 5, tzinfo=PARIS))
    data = series(plan, "mean", lambda dt: 20, days=days)
    data[-1]["mean"] = 100
    for active in (False, True):
        result = analyze(rule, plan, data, active=active)
        assert result["learning"] == 1 and result["reference_count"] == 6
        assert result["match"] is None and result["band"] is None


@pytest.mark.parametrize(("month", "day"), [(3, 29), (10, 25)])
def test_same_weekday_uses_local_start_of_rolling_day_across_dst(month, day):
    rule = Rule.create(
        payload(
            anomaly=True, reference_mode="same_weekday", window=DAY, confirmations=1
        )
    )
    plan = make_plan(
        rule, datetime(2026, month, day, 12, 5, tzinfo=UTC).astimezone(PARIS)
    )
    start, end = plan.ranges[0]
    assert end - start == DAY
    start_hour = datetime.fromtimestamp(start, PARIS).hour

    def level(dt):
        return 10 if (dt - timedelta(hours=start_hour)).weekday() == 5 else 100

    rows = series(plan, "mean", level, days=61)
    sample = analyze(rule, plan, rows)
    assert sample["band"][0] == 10 and sample["reference_count"] == 8
    assert sample["value"] == pytest.approx(
        sum(level(datetime.fromtimestamp(t, PARIS)) for t in range(start, end, HOUR))
        / 24
    )


@pytest.mark.parametrize("mode", ["day_type", "same_weekday"])
def test_confirmation_across_weekend_uses_each_days_own_group(mode):
    rule = Rule.create(
        payload(anomaly=True, reference_mode=mode, window=DAY, confirmations=2)
    )
    plan = make_plan(rule, datetime(2026, 12, 20, 1, 5, tzinfo=PARIS))
    first = plan.ranges[0][0]

    def baseline(dt):
        if dt.timestamp() >= first:
            return 60
        return 60 if (dt - timedelta(hours=1)).weekday() >= 5 else 10

    rows = series(plan, "mean", baseline, days=60)
    assert analyze(rule, plan, rows)["match"] is False
    for bucket in rows[-24:]:
        bucket["mean"] = 100
    result = analyze(rule, plan, rows)
    assert result["match"] is True and result["slot_cutoff"] == first
    assert result["band"][0] == 60


def test_rolling_window_across_midnight_uses_start_weekday():
    data = payload(
        anomaly=True, reference_mode="day_type", window=2 * HOUR, confirmations=1
    )
    rule = Rule.create({**data, "evaluation_interval": HOUR})
    plan = make_plan(rule, datetime(2026, 12, 19, 1, 5, tzinfo=PARIS))

    def baseline(dt):
        return 10 if (dt - timedelta(hours=1)).weekday() < 5 else 100

    result = analyze(rule, plan, series(plan, "mean", baseline, days=35))
    assert result["value"] == 10 and result["band"][0] == 10
    assert result["reference_count"] == 20


@pytest.mark.parametrize("mode", ["time_slot", "same_weekday", "day_type"])
@pytest.mark.parametrize(("month", "day"), [(3, 29), (10, 25)])
def test_rolling_day_keeps_24_hours_and_four_hour_cadence_across_dst(mode, month, day):
    data = payload(anomaly=True, window=DAY, reference_mode=mode, confirmations=1)
    rule = Rule.create(data)
    now = datetime(2026, month, day, 16, 5, tzinfo=PARIS)
    plan = make_plan(rule, now, days=7)
    assert len(plan.ranges) == 42
    assert all(end - start == DAY for start, end in plan.ranges)
    assert all(b[1] - a[1] == 4 * HOUR for a, b in pairwise(plan.ranges))
    assert plan.period == "hour"
    rows = series(plan, "mean", lambda _: 10, days=63)
    result = analyze(rule, plan, rows)
    assert result["valid"] == 42
    assert rule.evaluation_interval == 4 * HOUR
    assert result["match"] is False
    assert result["reference_count"] >= 7
