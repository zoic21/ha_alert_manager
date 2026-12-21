"""Bounded, read-only Recorder access. No SQL or dependency on Recorder internals."""

from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from itertools import batched

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

from .history_analysis import RAW_METRICS, Plan, Row, analyze, make_plan
from .models import Rule

type Request = tuple[Rule, Plan, str]


def _aggregate(
    requests: list[Request], data: dict[str, list[Row] | None], active: dict[str, Row]
) -> dict[str, Row]:
    """CPU work, including long replays, stays off the HA event loop."""
    results = {}
    for rule, plan, entity_id in requests:
        key = f"rule:{rule.id}:{entity_id}"
        rows = data.get(entity_id, [])
        if rows is None:
            results[key] = {"error": "recorder_history_truncated"}
            continue
        params = active.get(key, {})
        frozen = None
        if rule.source == "anomaly" and "reference" in params:
            frozen = (params["reference"], params["lower"], params["upper"])
        results[key] = analyze(rule, plan, rows, frozen, key in active)
    return results


async def _history(
    hass: HomeAssistant, entity: str, start: datetime, end: datetime
) -> list[Row] | None:
    """Page through busy periods without counting a carried state twice."""
    rows: list[Row] = []
    for _ in range(12):
        response = await hass.services.async_call(
            "recorder",
            "get_history",
            {
                "entity_id": [entity],
                "start_time": start,
                "end_time": end,
                "allow_truncation": True,
            },
            blocking=True,
            return_response=True,
        )
        if not isinstance(response, dict) or not isinstance(
            response.get("history"), dict
        ):
            raise ValueError("Recorder history unavailable")
        page = response["history"].get(entity, [])
        if rows:
            # Each page starts just before the cutoff, inside the last span.
            # Require the overlapping state to agree, even during a purge.
            if (
                not page
                or page[0]["state"] != rows[-1]["state"]
                or datetime.fromisoformat(page[0]["start"]) != start
            ):
                return None
            rows[-1]["end"] = page[0]["end"]
            page = page[1:]
        rows.extend(page)
        if entity not in response.get("truncated", ()):
            return rows
        if not rows:
            break
        cutoff = datetime.fromisoformat(rows[-1]["end"])
        following = cutoff - timedelta(microseconds=1)
        if following <= start or cutoff >= end:
            break
        start = following
    # Never evaluate a truncated prefix, including a non-advancing page.
    return None


async def _read(
    hass: HomeAssistant, requests: list[Request], ids: tuple[str, ...]
) -> dict[str, list[Row] | None]:
    """One read per compatible group, including overlapping rule targets."""
    rule, plan, _ = requests[0]
    raw = rule.analysis["metric"] in RAW_METRICS
    # Look behind the first raw window to distinguish a carried state from an entry.
    start = plan.ranges[0][0] - int(raw)
    end = datetime.fromtimestamp(plan.ranges[-1][1], UTC)
    async with asyncio.timeout(30):
        if raw:
            return {
                ids[0]: await _history(
                    hass, ids[0], datetime.fromtimestamp(start, UTC), end
                )
            }
        metrics = sorted({r.analysis["metric"] for r, _, _ in requests})
        if "change" in metrics:
            start -= plan.resolution
        response = await hass.services.async_call(
            "recorder",
            "get_statistics",
            {
                "statistic_ids": list(ids),
                "period": plan.period,
                "types": metrics,
                "start_time": datetime.fromtimestamp(start, UTC),
                "end_time": end,
            },
            blocking=True,
            return_response=True,
        )
    if not isinstance(response, dict) or not isinstance(
        response.get("statistics"), dict
    ):
        raise ValueError("Recorder history unavailable")
    return response["statistics"]


async def async_analyze(
    hass: HomeAssistant,
    rules: list[Rule],
    now: datetime,
    *,
    days: int = 0,
    active: dict[str, Row] | None = None,
) -> dict[str, Row]:
    """Batch shared reads and bound the response in memory for many sensors."""
    groups = defaultdict(list)
    for rule in rules:
        plan = make_plan(rule, now, days)
        group = (
            rule.analysis["metric"] in RAW_METRICS,
            plan.period,
            plan.ranges[0][0],
            plan.ranges[-1][1],
        )
        for entity in rule.entity_ids:
            groups[group].append((rule, plan, entity))
    result = {}
    for (raw, _, start, end), group in groups.items():
        rows = max(1, (end - start) // group[0][1].resolution)
        for ids in batched(
            sorted({s for _, _, s in group}),
            1 if raw else min(50, max(1, 12000 // rows)),
            strict=False,
        ):
            batch = [job for job in group if job[2] in ids]
            try:
                data = await _read(hass, batch, ids)
                result.update(
                    await hass.async_add_executor_job(
                        _aggregate, batch, data, active or {}
                    )
                )
            except (
                HomeAssistantError,
                TimeoutError,
                ValueError,
                TypeError,
                KeyError,
                OverflowError,
            ) as err:
                if days:
                    raise ValueError("Recorder history unavailable") from err
                # A Recorder failure in one group must not starve other rules.
                for rule, _, entity_id in batch:
                    result[f"rule:{rule.id}:{entity_id}"] = {
                        "error": "recorder_history_unavailable"
                    }
    return result
