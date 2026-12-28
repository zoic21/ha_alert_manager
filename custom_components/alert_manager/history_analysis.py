"""Pure, chronological window analysis shared by monitoring and the rule tester."""

from __future__ import annotations

from bisect import bisect_right
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta, tzinfo
from functools import lru_cache
from itertools import chain
from math import isfinite
from statistics import median
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .models import Rule

HISTORY_SOURCES = ("period", "anomaly")
RAW_METRICS = ("duration", "count", "delta", "sum")
WINDOWS = (300, 600, 900, 1800, 3600, 7200, 10800, 14400, 21600, 28800, 43200, 86400)
PERIOD_WINDOWS = (*WINDOWS, 1200)
# Robust standard deviations and a relative floor, including flat references.
SENSITIVITIES = {"high": (2, 10), "normal": (3, 20), "low": (4, 35)}
DEFAULT_SENSITIVITY = "normal"
SETTLE = timedelta(minutes=5)
DAY = 86400
# Default, minimum and maximum lookback, in periods, days or whole weeks.
REFERENCE_LIMITS = {
    None: (30, 7, 90),
    "time_slot": (14, 7, 90),
    "day_type": (28, 28, 90),
    "same_weekday": (8, 7, 12),
}
type Row = dict[str, Any]
type Band = tuple[float, float, float]


def _integer(value: Any, minimum: int, maximum: int) -> bool:
    return type(value) is int and minimum <= value <= maximum


def migrate_anomaly_sensitivity(config: Row) -> bool:
    """Convert legacy custom settings in stored rules and YAML imports."""
    if config.get("sensitivity") != "custom":
        return False
    # Leave malformed input for normal validation instead of discarding it.
    limits = {"min_percent": 10000, "min_absolute": 1e12, "deviations": 20}
    for key, limit in limits.items():
        value = config.get(key, 0)
        if type(value) not in (int, float) or not 0 <= value <= limit:
            return False
    for key in limits:
        config.pop(key, None)
    config["sensitivity"] = DEFAULT_SENSITIVITY
    return True


def validate_analysis(rule: Rule) -> None:
    """Validate analysis options at every ingress, including restored rules."""
    if rule.source not in HISTORY_SOURCES:
        if rule.analysis is not None:
            raise ValueError("Invalid history settings")
        return
    if rule.condition_template or rule.duration or rule.attribute:
        raise ValueError("History requires complete periods")
    if not isinstance(rule.analysis, dict):
        raise ValueError("Invalid history settings")
    config = rule.analysis.copy()
    allowed = {"window", "metric", "confirmations"}
    anomaly = rule.source == "anomaly"
    metric = config.get("metric")
    window = config.get("window")
    if metric not in (*RAW_METRICS, "change", "mean", "min", "max"):
        raise ValueError("Invalid history metric")
    windows = WINDOWS if anomaly else PERIOD_WINDOWS
    if type(window) is not int or window not in windows:
        raise ValueError("Invalid history window")
    if metric in ("duration", "count"):
        allowed.add("target_state")
        target = config.get("target_state")
        if not isinstance(target, str) or not target.strip() or len(target) > 255:
            raise ValueError("Invalid history target state")
    if not _integer(config.setdefault("confirmations", 2 if anomaly else 1), 1, 12):
        raise ValueError("Invalid history confirmations")
    # Periods are adjacent complete intervals. Only anomalies use rolling windows.
    rule.evaluation_interval = max(300, window // 6) if anomaly else window
    if anomaly and window == DAY:
        # A rolling day compares the same local hours on preceding dates.
        config.setdefault("reference_mode", "time_slot")
    mode = config.get("reference_mode")
    if "reference_mode" in config:
        if not anomaly or not isinstance(mode, str) or mode not in REFERENCE_LIMITS:
            raise ValueError("Invalid history reference mode")
        allowed.add("reference_mode")
    if rule.has_comparison and rule.operator not in (
        "above",
        "below",
        "between",
        "outside",
    ):
        raise ValueError("Invalid history comparison")
    if anomaly and metric == "change":
        allowed.add("parts")
        parts = config.get("parts", 1)
        if not _integer(parts, 1, 12) or window % (300 * parts):
            raise ValueError("Invalid history parts")
    if anomaly:
        allowed.add("direction")
        direction = {"above": "up", "below": "down"}.get(rule.operator, "both")
        if config.setdefault("direction", direction) not in ("both", "up", "down"):
            raise ValueError("Invalid anomaly settings")
        allowed.update({"reference_periods", "sensitivity"})
        migrate_anomaly_sensitivity(config)
        sensitivity = config.setdefault("sensitivity", DEFAULT_SENSITIVITY)
        default, minimum, maximum = REFERENCE_LIMITS[mode]
        if mode == "time_slot" and window == DAY:
            default = 30
        if (
            not _integer(
                config.setdefault("reference_periods", default), minimum, maximum
            )
            or not isinstance(sensitivity, str)
            or sensitivity not in SENSITIVITIES
        ):
            raise ValueError("Invalid anomaly settings")
    if config.keys() - allowed:
        raise ValueError("Invalid history settings")
    rule.analysis = config


@dataclass(frozen=True, slots=True)
class Plan:
    """Fixed-width UTC ranges with optional local-time comparisons."""

    ranges: tuple[tuple[int, int], ...]
    first: int
    next_run: datetime
    resolution: int
    slot_zone: tzinfo | None = None
    reference_stride: int = 1

    @property
    def period(self) -> str:
        return "hour" if self.resolution == 3600 else "5minute"


def analysis_schedule(rule: Rule, now: datetime) -> tuple[int, datetime]:
    """Return the last settled boundary and next deadline without reading history."""
    step = rule.evaluation_interval
    end = int((now.astimezone(UTC) - SETTLE).timestamp())
    end -= end % step
    return end, datetime.fromtimestamp(end + step, UTC) + SETTLE


def make_plan(rule: Rule, now: datetime, days: int = 0) -> Plan:
    """Align the same windows for preview, startup and subsequent evaluations."""
    config = rule.analysis
    width = config["window"]
    step = rule.evaluation_interval
    slot_zone = now.tzinfo if config.get("reference_mode") else None
    reference = 0 if slot_zone else config.get("reference_periods", 0)
    # Replay needs every shifted window. Live checks only need adjacent
    # references ending before the first confirmation.
    stride = width // step if days and reference else 1
    confirmations = config["confirmations"] - 1
    end, next_run = analysis_schedule(rule, now)
    checks = (days * DAY // step or 1) + confirmations
    first = end - (checks - 1) * step
    history = range(first - reference * width, first, step if days else width)
    ranges = tuple(
        (point - width, point) for point in chain(history, range(first, end + 1, step))
    )
    size = (
        3600
        if step % 3600 == 0 and width % (3600 * config.get("parts", 1)) == 0
        else 300
    )
    if ranges[0][0] % size:
        size = 300
    return Plan(
        ranges,
        len(history) + confirmations,
        next_run,
        size,
        slot_zone,
        stride,
    )


def _lookback_days(config: Row) -> int:
    return config["reference_periods"] * (
        7 if config["reference_mode"] == "same_weekday" else 1
    )


def read_ranges(
    rule: Rule, plan: Plan, cutoff: int | None = None
) -> tuple[tuple[int, int], ...]:
    """Bound Recorder reads even for a long-running incident."""
    start, end = plan.ranges[0][0], plan.ranges[-1][1]
    if plan.slot_zone is None:
        return ((start, end),)
    # Include the last complete pre-confirmation window and DST offset changes.
    anchor = min(cutoff, start) if cutoff is not None else start
    lower = anchor - (_lookback_days(rule.analysis) + 1) * DAY - rule.analysis["window"]
    if anchor < start - DAY:
        return ((lower, anchor), (start, end))
    return ((lower, end),)


def number(value: Any) -> float | None:
    """Never turn a missing sample or an invalid float into zero."""
    if isinstance(value, bool):
        return None
    try:
        result = float(value)
    except TypeError, ValueError, OverflowError:
        return None
    return result if isfinite(result) and abs(result) <= 1e100 else None


def _timestamp(value: str) -> float:
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        raise ValueError("Missing Recorder timezone")
    return dt.timestamp()


def _statistics_values(
    config: Row, plan: Plan, rows: list[Row], uneven: set[int]
) -> list[float | None]:
    """Require every statistic bucket. Use Recorder's reset-aware meter change."""
    metric = config["metric"]
    size = plan.resolution
    series = {}
    for row in rows:
        start = _timestamp(row["start"])
        if _timestamp(row["end"]) - start == size:
            series[start] = number(row.get(metric))
    values = []
    for start, end in plan.ranges:
        # Recorder derives a change from the previous *available* sum. A gap
        # can otherwise turn several hours of consumption into a single spike.
        if metric == "change" and series.get(start - size) is None:
            values.append(None)
            continue
        points = [series.get(t) for t in range(start, end, size)]
        value = None
        if None not in points and (end - start) % size == 0:
            if metric == "change":
                value = sum(points)
                parts = config.get("parts", 1)
                if parts > 1:
                    n, remainder = divmod(len(points), parts)
                    if remainder:
                        value = None
                    elif any(
                        sum(points[i : i + n]) <= 0 for i in range(0, len(points), n)
                    ):
                        uneven.add(len(values))
            elif metric == "mean":
                value = sum(points) / len(points)
            elif metric == "min":
                value = min(points)
            else:
                value = max(points)
        values.append(number(value))
    return values


def _raw_values(config: Row, plan: Plan, rows: list[Row]) -> list[float | None]:
    """Intersect Recorder spans with [start, end), counting only real entries."""
    spans = [
        (_timestamp(row["start"]), _timestamp(row["end"]), row["state"]) for row in rows
    ]
    ends = [end for _, end, _ in spans]
    metric = config["metric"]
    target = config.get("target_state")
    values = []
    for start, end in plan.ranges:
        index = bisect_right(ends, start)
        cursor = start
        total = 0.0
        first = None
        if (
            metric in ("count", "sum")
            and (
                not index
                or spans[index - 1][1] != start
                or spans[index - 1][2] in (None, "unavailable", "unknown")
            )
            and index < len(spans)
            and spans[index][0] == start
        ):
            # At the left boundary a transition needs a known preceding state.
            values.append(None)
            continue
        while index < len(spans) and cursor < end:
            left, right, state = spans[index]
            if (
                left > cursor
                or right <= cursor
                or state in (None, "unavailable", "unknown")
            ):
                break
            if metric in ("duration", "count"):
                if state == target:
                    if metric == "duration":
                        total += min(end, right) - cursor
                    elif (
                        left >= start
                        and index
                        and spans[index - 1][1] == left
                        and spans[index - 1][2]
                        not in (target, "unknown", "unavailable")
                    ):
                        total += 1
            else:
                val = number(state)
                if val is None:
                    break
                if first is None:
                    first = val
                if metric == "delta":
                    total = val - first
                elif left >= start and index and state != spans[index - 1][2]:
                    total += val
            cursor = min(right, end)
            index += 1
        values.append(number(total) if cursor == end else None)
    return values


def _band(config: Row, history: list[float]) -> Band:
    middle = median(history)
    mad = median(abs(v - middle) for v in history)
    scale, percent = SENSITIVITIES[config["sensitivity"]]
    distance = max(scale * 1.4826 * mad, abs(middle) * percent / 100)
    return middle, middle - distance, middle + distance


def _side(value: float, band: Band, direction: str) -> int:
    if direction != "down" and value > band[2]:
        return 1
    if direction != "up" and value < band[1]:
        return -1
    return 0


def _measurements(
    config: Row, plan: Plan, rows: list[Row], uneven: set[int]
) -> list[float | None]:
    if config["metric"] in RAW_METRICS:
        return _raw_values(config, plan, rows)
    return _statistics_values(config, plan, rows, uneven)


def _clock(ts: int, zone: tzinfo) -> tuple[int, int]:
    local = datetime.fromtimestamp(ts, zone)
    return local.toordinal(), local.hour * 60 + local.minute


def _clock_change(start: int, end: int, zone: tzinfo) -> bool:
    return (
        datetime.fromtimestamp(start, zone).utcoffset()
        != datetime.fromtimestamp(end, zone).utcoffset()
    )


def _day_group(day: int, mode: str) -> int:
    """Group by local start date. A slot spanning midnight belongs to its first day."""
    if mode == "time_slot":
        return 0
    weekday = date.fromordinal(day).weekday()
    return int(weekday >= 5) if mode == "day_type" else weekday


def _slot_windows(
    rule: Rule, plan: Plan, cutoff: int | None, zone: tzinfo
) -> dict[tuple[int, int], tuple[int, int]]:
    """Build only the local slots being evaluated, even over many weeks."""
    width = rule.analysis["window"]
    mode = rule.analysis["reference_mode"]
    slots: dict[int, set[int]] = {}
    for start, _ in plan.ranges:
        day, minute = _clock(start, zone)
        slots.setdefault(_day_group(day, mode), set()).add(minute)

    windows = {}
    for lower, upper in read_ranges(rule, plan, cutoff):
        first = _clock(lower, zone)[0]
        last = _clock(upper - 1, zone)[0]
        for day in range(first, last + 1):
            if not (minutes := slots.get(_day_group(day, mode))):
                continue
            midnight = datetime.fromordinal(day).replace(tzinfo=zone)
            for minute in minutes:
                local = midnight + timedelta(minutes=minute)
                start = int(local.timestamp())
                # Nonexistent hours do not round-trip. For repeated hours use the
                # second occurrence only if the first window changes UTC offset.
                if _clock(start, zone) != (day, minute):
                    continue
                if width != DAY and _clock_change(start, start + width, zone):
                    start = int(local.replace(fold=1).timestamp())
                    if _clock_change(start, start + width, zone):
                        continue
                if lower <= start and start + width <= upper:
                    windows[day, minute] = (start, start + width)
    return windows


def _slot_measurements(
    rule: Rule, plan: Plan, rows: list[Row], cutoff: int | None, uneven: set[int]
) -> tuple[list[float | None], Callable[[int, int], tuple[Band | None, int]]]:
    """Index comparable local windows once per entity, entirely in the executor."""
    config = rule.analysis
    zone = plan.slot_zone
    assert zone is not None
    width = config["window"]
    mode = config["reference_mode"]
    days = _lookback_days(config)
    windows = _slot_windows(rule, plan, cutoff, zone)
    # Parse Recorder rows once. Keep current windows first for the parts check,
    # even when two distinct UTC ranges share the same local time.
    ranges = tuple(dict.fromkeys((*plan.ranges, *windows.values())))
    values = _measurements(config, replace(plan, ranges=ranges), rows, uneven)
    by_range = dict(zip(ranges, values, strict=True))
    samples = {key: by_range[span] for key, span in windows.items()}

    @lru_cache(maxsize=64)
    def comparable_days(last: int, group: int) -> tuple[int, ...]:
        # All slots in the same group share the calendar, including during replay.
        return tuple(
            d for d in range(last - days + 1, last + 1) if _day_group(d, mode) == group
        )

    @lru_cache(maxsize=512)
    def lookup(minute: int, last: int, group: int) -> tuple[Band | None, int]:
        previous = [
            val
            for d in comparable_days(last, group)
            if (val := samples.get((d, minute))) is not None
        ]
        return (_band(config, previous) if len(previous) >= 7 else None, len(previous))

    def reference(start: int, limit: int) -> tuple[Band | None, int]:
        day, minute = _clock(start, zone)
        # Exclude every window touching the confirmation block or the incident.
        last, latest = _clock(limit - width, zone)
        last -= int(minute > latest)
        return lookup(minute, min(day - 1, last), _day_group(day, mode))

    return values[: len(plan.ranges)], reference


def analyze(
    rule: Rule,
    plan: Plan,
    rows: list[Row],
    frozen: Band | None = None,
    active: bool = False,
    cutoff: int | None = None,
) -> Row:
    """Replay chronologically, never learning from the interval under test."""
    config = rule.analysis
    uneven: set[int] = set()
    slot = None
    if zone := plan.slot_zone:
        if active and cutoff is None:
            cutoff = plan.ranges[0][0]
        values, slot = _slot_measurements(rule, plan, rows, cutoff, uneven)
        if config["window"] != DAY:
            for i, (start, end) in enumerate(plan.ranges):
                if _clock_change(start, end, zone):
                    values[i] = None
    else:
        values = _measurements(config, plan, rows, uneven)
    confirm = config["confirmations"]
    reference = config.get("reference_periods", 0)
    direction = config.get("direction", "both")
    episodes: deque[Row] = deque(maxlen=100)
    episode_count = 0
    valid = learning = missing = 0
    for i in range(plan.first, len(values)):
        start, end = plan.ranges[i]
        value = values[i]
        first = i - confirm + 1
        checks = range(i if active else first, i + 1)
        incomplete = any(values[j] is None for j in checks)
        band = frozen
        count = 0
        match = None
        limit = cutoff if cutoff is not None else plan.ranges[first][0]
        if slot:
            references = [slot(plan.ranges[j][0], limit) for j in checks]
            band, count = references[-1]
            bands = [b for b, _ in references]
        elif reference:
            stride = plan.reference_stride
            previous = [
                n
                for n in values[first - reference * stride : first : stride]
                if n is not None
            ]
            count = len(previous)
            if band is None and count >= 7 and not incomplete:
                band = _band(config, previous)
            bands = [band] * len(checks)
        if incomplete:
            missing += 1
        elif reference and None in bands:
            learning += 1
        else:
            valid += 1
            match = (not uneven or uneven.isdisjoint(checks)) and (
                not rule.has_comparison or all(rule.matches(values[j]) for j in checks)
            )
            if match and reference:
                sides = [
                    _side(values[j], b, direction)
                    for j, b in zip(checks, bands, strict=True)
                ]
                match = bool(sides[0]) and len(set(sides)) == 1
            if match and not active:
                event = {
                    "start": end + int(SETTLE.total_seconds()),
                    "end": None,
                    "value": value,
                    "band": band,
                }
                if confirm > 1:
                    # Preserve only the checks that opened this episode, oldest first.
                    event["confirmation_values"] = values[first : i + 1]
                if slot:
                    event.update(
                        window_start=start, window_end=end, reference_count=count
                    )
                    cutoff = limit
                else:
                    frozen = band
                episode_count += 1
                episodes.append(event)
            elif active and not match:
                if episodes:
                    episodes[-1]["end"] = end + int(SETTLE.total_seconds())
                frozen = None
                cutoff = None
            active = match
    return {
        "start": start,
        "end": end,
        "value": value,
        "match": match,
        "band": band,
        "reference_count": count,
        **(
            {
                "slot_cutoff": cutoff,
                "reference_mode": config["reference_mode"],
                "window": config["window"],
            }
            if slot
            else {}
        ),
        "valid": valid,
        "missing": missing,
        "learning": learning,
        "count": episode_count,
        "episodes": list(reversed(episodes)),
    }
