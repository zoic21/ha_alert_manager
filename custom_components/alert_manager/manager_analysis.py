"""One deadline for all Recorder rules, isolated from ordinary state events."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT
from homeassistant.core import HomeAssistant, State, callback
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.util import dt as dt_util

from .analysis_recorder import async_analyze
from .history_analysis import HISTORY_SOURCES, Row, analysis_schedule
from .models import AlertRecord, Rule

_LOGGER = logging.getLogger(__name__)


def _unit(rule: Rule, state: State | None) -> str:
    if rule.analysis["metric"] == "duration":
        return "s"
    if rule.analysis["metric"] == "count" or state is None:
        return ""
    return state.attributes.get(ATTR_UNIT_OF_MEASUREMENT) or ""


class HistoryAnalysis:
    """Own Recorder deadlines, serialize reads and discard stale responses."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        *,
        mutation_lock: asyncio.Lock,
        ready: Callable[[], bool],
        rules: Callable[[str | None], Sequence[Rule]],
        record: Callable[[str], AlertRecord | None],
        apply_batch: Callable[[list[tuple[str, str, Row]]], Awaitable[None]],
        apply_single: Callable[[str, str, Row], Awaitable[None]],
    ) -> None:
        """Read current rules and records only under the shared mutation lock."""
        self._hass = hass
        self._entry = entry
        self._mutation_lock = mutation_lock
        self._ready = ready
        self._rules = rules
        self._record = record
        self._apply_batch = apply_batch
        self._apply_single = apply_single
        self._lock = asyncio.Lock()
        self._preview_lock = asyncio.Lock()
        self._cancel: Callable[[], None] | None = None
        self._generation = 0
        self._due: dict[str, datetime] = {}

    def reset(self, previous_rules: list[Rule] | None = None) -> None:
        """Keep unchanged deadlines across edits to unrelated rules."""
        previous = {
            r.id: r for r in previous_rules or () if r.source in HISTORY_SOURCES
        }
        self._generation += 1
        if self._cancel:
            self._cancel()
            self._cancel = None
        if not self._ready():
            self._due.clear()
            return
        now = dt_util.utcnow()
        self._due = {
            rule.id: self._due.get(rule.id, now)
            if rule == previous.get(rule.id)
            else now
            for rule in self._rules(None)
            if rule.enabled and rule.source in HISTORY_SOURCES
        }
        self._schedule()

    def _schedule(self) -> None:
        if not self._due or not self._ready():
            return
        generation = self._generation

        @callback
        def due(_now: datetime) -> None:
            if generation != self._generation:
                return
            self._cancel = None
            self._entry.async_create_task(
                self._hass,
                self._async_run(generation),
                name="alert_manager history analysis",
                eager_start=False,
            )

        self._cancel = async_track_point_in_utc_time(
            self._hass, due, min(self._due.values())
        )

    async def _async_run(self, generation: int) -> None:
        """Serialize reads with manual checks, never with configuration changes."""
        async with self._lock:
            try:
                await self._async_analyze_due_rules(generation)
            except Exception:
                _LOGGER.exception("Unexpected error in scheduled history analysis")
                async with self._mutation_lock:
                    if (
                        generation != self._generation
                        or not self._ready()
                        or self._cancel is not None
                    ):
                        return
                    now = dt_util.utcnow()
                    for key, due in self._due.items():
                        if due <= now:
                            self._due[key] = now + timedelta(minutes=5)
                    self._schedule()

    async def _async_analyze_due_rules(self, generation: int) -> None:
        async with self._mutation_lock:
            if generation != self._generation or not self._ready():
                return
            now = dt_util.now()
            utcnow = now.astimezone(UTC)
            rules = [
                r
                for r in self._rules(None)
                if r.id in self._due and self._due[r.id] <= utcnow
            ]
            active = {}
            for rule in rules:
                for entity_id in rule.entity_ids:
                    key = f"rule:{rule.id}:{entity_id}"
                    record = self._record(key)
                    if record and record.details.source == rule.source:
                        active[key] = record.details.condition_params or {}
        results = await async_analyze(self._hass, rules, now, active=active)
        await self._async_apply(generation, now, rules, results)

    async def _async_apply(
        self, generation: int, now: datetime, rules: list[Rule], results: dict[str, Row]
    ) -> None:
        async with self._mutation_lock:
            if generation != self._generation or not self._ready():
                return
            batch: list[tuple[str, str, Row]] = []
            timestamp = now.timestamp()
            retry = dt_util.utcnow() + timedelta(minutes=5)
            for rule in rules:
                _, next_run = analysis_schedule(rule, now)
                for entity_id in rule.entity_ids:
                    key = f"rule:{rule.id}:{entity_id}"
                    observation = results.get(key)
                    if observation is None or observation.get("error"):
                        _LOGGER.warning(
                            "History analysis deferred for %s: %s", key, observation
                        )
                        if (
                            not observation
                            or observation["error"] != "recorder_history_truncated"
                        ):
                            next_run = min(next_run, retry)
                        continue
                    if observation["value"] is None:
                        # Give late Recorder buckets one extra attempt, not a
                        # five-minute polling loop for an unsupported daily sensor.
                        if timestamp < observation["end"] + 600:
                            next_run = min(next_run, retry)
                        continue
                    if observation["match"] is None:
                        continue
                    batch.append((entity_id, key, observation))
                self._due[rule.id] = next_run
            self._schedule()
            await self._apply_batch(batch)

    @staticmethod
    def condition(rule: Rule, state: State, sample: Row) -> tuple[str, Row]:
        """Build the translation key and parameters for one history alert."""
        unit = _unit(rule, state)
        value = sample["value"]
        params = {
            "value": round(value, 5),
            "unit": unit,
            "window": rule.analysis["window"],
        }
        if band := sample["band"]:
            params.update(reference=band[0], lower=band[1], upper=band[2])
        else:
            params["expected"] = (
                " / ".join(map(str, rule.value))
                if isinstance(rule.value, list)
                else rule.value
            )
        key = f"rule.{rule.source}"
        if mode := sample.get("reference_mode"):
            params["slot_cutoff"] = sample["slot_cutoff"]
            params["reference_count"] = sample["reference_count"]
            key = f"rule.{mode}"
        return key, params

    async def async_recheck(self, key: str, record: AlertRecord) -> bool:
        """Read only the requested target and discard stale manual results."""
        entity_id = record.details.entity_id
        async with self._lock:
            async with self._mutation_lock:
                if self._record(key) is not record or not self._ready():
                    return self._record(key) is not None
                generation = self._generation
                rule = next(
                    r for r in self._rules(entity_id) if r.id == record.details.rule_id
                )
                target = replace(rule, entity_ids=[entity_id])
                active = {key: record.details.condition_params or {}}
            results = await async_analyze(
                self._hass, [target], dt_util.now(), active=active
            )
            async with self._mutation_lock:
                if (
                    generation != self._generation
                    or self._record(key) is not record
                    or not self._ready()
                ):
                    return self._record(key) is not None
                sample = results[key]
                if sample.get("error"):
                    raise ValueError("Recorder history unavailable")
                if sample["match"] is not None:
                    await self._apply_single(entity_id, key, sample)
                return self._record(key) is not None

    async def async_preview(self, rule: Rule, days: int) -> dict[str, Any]:
        """Run an isolated preview. Never touch live timers, records or baselines."""
        if type(days) is not int or days not in (1, 7, 30):
            raise ValueError("Invalid history range")
        # A long multi-entity replay must not delay the next monitoring deadline.
        try:
            async with asyncio.timeout(60), self._preview_lock:
                results = await async_analyze(
                    self._hass, [rule], dt_util.now(), days=days
                )
        except TimeoutError as err:
            raise ValueError("Recorder history unavailable") from err
        return {
            "history_days": days,
            "confirmations": rule.analysis["confirmations"],
            "evaluation_interval": rule.evaluation_interval,
            "results": [
                {
                    "entity_id": entity,
                    "unit": _unit(rule, self._hass.states.get(entity)),
                    **results[f"rule:{rule.id}:{entity}"],
                }
                for entity in rule.entity_ids
            ],
        }
