"""Pure, chronological window analysis shared by monitoring and the rule tester."""

from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from itertools import pairwise
from math import isfinite
from statistics import median
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .models import Rule

HISTORY_SOURCES = ("period", "anomaly")
RAW_METRICS = ("duration", "count", "delta", "sum")
WINDOWS = (300, 600, 900, 1800, 3600, 7200, 10800, 14400, 21600, 28800, 43200, 86400)
# Robust standard deviations and a relative floor, including flat references.
SENSITIVITIES = {"high": (2, 10), "normal": (3, 20), "low": (4, 35)}
SETTLE = timedelta(minutes=5)
DAY = 86400
type Row = dict[str, Any]
type Band = tuple[float, float, float]


def _integer(value: Any, minimum: int, maximum: int) -> bool:
    return type(value) is int and minimum <= value <= maximum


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
    metric = config.get("metric")
    window = config.get("window")
    if metric not in (*RAW_METRICS, "change", "mean", "min", "max"):
        raise ValueError("Invalid history metric")
    if type(window) is not int or window not in WINDOWS:
        raise ValueError("Invalid history window")
    if metric in ("duration", "count"):
        allowed.add("target_state")
        target = config.get("target_state")
        if not isinstance(target, str) or not target.strip() or len(target) > 255:
            raise ValueError("Invalid history target state")
    if not _integer(
        config.setdefault("confirmations", 2 if rule.source == "anomaly" else 1), 1, 12
    ):
        raise ValueError("Invalid history confirmations")
    if rule.source == "period":
        if rule.operator not in ("above", "below", "between", "outside"):
            raise ValueError("Invalid history comparison")
        if rule.evaluation_interval and (
            rule.evaluation_interval not in WINDOWS or window % rule.evaluation_interval
        ):
            raise ValueError("Invalid history interval")
        if metric == "change":
            allowed.add("parts")
            parts = config.get("parts", 1)
            if not _integer(parts, 1, 12) or window % (300 * parts):
                raise ValueError("Invalid history parts")
    else:
        if rule.evaluation_interval:
            raise ValueError("Invalid history interval")
        allowed.update({"reference_periods", "sensitivity", "direction"})
        sensitivity = config.setdefault("sensitivity", "normal")
        if (
            not _integer(config.setdefault("reference_periods", 30), 7, 90)
            or config.setdefault("direction", "both") not in ("both", "up", "down")
            or sensitivity not in (*SENSITIVITIES, "custom")
        ):
            raise ValueError("Invalid anomaly settings")
        if sensitivity == "custom":
            allowed.update({"min_percent", "min_absolute", "deviations"})
            for field, default, limit in (
                ("min_percent", 20, 10000),
                ("min_absolute", 0, 1e12),
                ("deviations", 3, 20),
            ):
                value = config.setdefault(field, default)
                if type(value) not in (int, float) or not 0 <= value <= limit:
                    raise ValueError("Invalid anomaly settings")
    if config.keys() - allowed:
        raise ValueError("Invalid history settings")
    rule.analysis = config


@dataclass(frozen=True, slots=True)
class Plan:
    """Closed UTC ranges. Calendar days follow the configured local timezone."""

    ranges: tuple[tuple[int, int], ...]
    first: int
    next_run: datetime
    resolution: int

    @property
    def period(self) -> str:
        return "hour" if self.resolution == 3600 else "5minute"


def make_plan(rule: Rule, now: datetime, days: int = 0) -> Plan:
    """Align the same windows for preview, startup and subsequent evaluations."""
    config = rule.analysis
    width = config["window"]
    step = rule.evaluation_interval or width
    reference = config.get("reference_periods", 0)
    warmup = reference + config["confirmations"] - 1
    end = int((now.astimezone(UTC) - SETTLE).timestamp())
    if step == DAY:
        local = datetime.fromtimestamp(end, now.tzinfo)
        midnight = local.replace(hour=0, minute=0, second=0, microsecond=0)
        count = (days or 1) + warmup
        edges = [
            int((midnight - timedelta(days=i)).timestamp())
            for i in range(count, -2, -1)
        ]
        ranges = tuple(pairwise(edges[:-1]))
        following = edges[-1]
    else:
        end -= end % step
        count = (days * DAY // step or 1) + warmup
        ranges = tuple(
            (point - width, point)
            for point in range(end - (count - 1) * step, end + 1, step)
        )
        following = end + step
    size = (
        3600
        if step % 3600 == 0 and width % (3600 * config.get("parts", 1)) == 0
        else 300
    )
    if ranges[0][0] % size:
        size = 300
    return Plan(ranges, warmup, datetime.fromtimestamp(following, UTC) + SETTLE, size)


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
                elif left >= start and index:
                    total += val
            cursor = min(right, end)
            index += 1
        values.append(number(total) if cursor == end else None)
    return values


def _band(config: Row, history: list[float]) -> Band:
    middle = median(history)
    mad = median(abs(v - middle) for v in history)
    scale, percent = SENSITIVITIES.get(
        config["sensitivity"], (config.get("deviations"), config.get("min_percent"))
    )
    distance = max(
        scale * 1.4826 * mad, abs(middle) * percent / 100, config.get("min_absolute", 0)
    )
    return middle, middle - distance, middle + distance


def _side(value: float, band: Band, direction: str) -> int:
    if direction != "down" and value > band[2]:
        return 1
    if direction != "up" and value < band[1]:
        return -1
    return 0


def analyze(
    rule: Rule,
    plan: Plan,
    rows: list[Row],
    frozen: Band | None = None,
    active: bool = False,
) -> Row:
    """Replay chronologically, never learning from the interval under test."""
    config = rule.analysis
    uneven: set[int] = set()
    values = (
        _raw_values(config, plan, rows)
        if config["metric"] in RAW_METRICS
        else _statistics_values(config, plan, rows, uneven)
    )
    confirm = config["confirmations"]
    reference = config.get("reference_periods", 0)
    episodes = []
    valid = learning = missing = 0
    for i in range(plan.first, len(values)):
        start, end = plan.ranges[i]
        value = values[i]
        recent = values[i - confirm + 1 : i + 1]
        previous = [
            n
            for n in values[i - confirm + 1 - reference : i - confirm + 1]
            if n is not None
        ]
        band = frozen
        match = None
        if value is None or (not active and None in recent):
            missing += 1
        elif reference and band is None and len(previous) < 7:
            learning += 1
        else:
            valid += 1
            if reference:
                band = band or _band(config, previous)
                sides = [
                    _side(n, band, config["direction"])
                    for n in ([value] if active else recent)
                ]
                match = bool(sides[0]) and len(set(sides)) == 1
            else:
                match = all(
                    j not in uneven and rule.matches(values[j])
                    for j in range(i if active else i - confirm + 1, i + 1)
                )
            if match and not active:
                episodes.append(
                    {
                        "start": end + int(SETTLE.total_seconds()),
                        "end": None,
                        "value": value,
                        "band": band,
                    }
                )
                frozen = band
            elif active and not match:
                if episodes:
                    episodes[-1]["end"] = end + int(SETTLE.total_seconds())
                frozen = None
            active = match
    return {
        "start": start,
        "end": end,
        "value": value,
        "match": match,
        "band": band,
        "reference_count": len(previous),
        "valid": valid,
        "missing": missing,
        "learning": learning,
        "count": len(episodes),
        "episodes": episodes[-100:][::-1],
    }
