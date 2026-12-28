"""One deadline for all Recorder rules, isolated from ordinary state events."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT
from homeassistant.core import State, callback
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.util import dt as dt_util

from .analysis_recorder import async_analyze
from .history_analysis import HISTORY_SOURCES, Row, analysis_schedule
from .models import AlertDetails, AlertRecord, Rule
from .transactions import async_finish_non_interruptible

_LOGGER = logging.getLogger(__name__)


def _unit(rule: Rule, state: State | None) -> str:
    if rule.analysis["metric"] == "duration":
        return "s"
    if rule.analysis["metric"] == "count" or state is None:
        return ""
    return state.attributes.get(ATTR_UNIT_OF_MEASUREMENT) or ""


class _AnalysisMixin:
    """Read completed windows once, then use the normal candidate lifecycle."""

    def _reset_analysis_schedule(
        self, previous_rules: list[Rule] | None = None
    ) -> None:
        """Keep unchanged deadlines across edits to unrelated rules."""
        previous = {
            r.id: r for r in previous_rules or () if r.source in HISTORY_SOURCES
        }
        self._analysis_generation += 1
        if self._analysis_cancel:
            self._analysis_cancel()
            self._analysis_cancel = None
        if not self._periodic_check_ready():
            self._analysis_due.clear()
            return
        now = dt_util.utcnow()
        self._analysis_due = {
            rule.id: self._analysis_due.get(rule.id, now)
            if rule == previous.get(rule.id)
            else now
            for rule in self._rules
            if rule.enabled and rule.source in HISTORY_SOURCES
        }
        self._schedule_analysis()

    def _schedule_analysis(self) -> None:
        if not self._analysis_due or not self._periodic_check_ready():
            return
        generation = self._analysis_generation

        @callback
        def due(_now: datetime) -> None:
            if generation != self._analysis_generation:
                return
            self._analysis_cancel = None
            self.entry.async_create_task(
                self.hass,
                self._async_run_analysis(generation),
                name="alert_manager history analysis",
                eager_start=False,
            )

        self._analysis_cancel = async_track_point_in_utc_time(
            self.hass, due, min(self._analysis_due.values())
        )

    async def _async_run_analysis(self, generation: int) -> None:
        """Serialize reads with manual checks, never with configuration changes."""
        async with self._analysis_lock:
            try:
                await self._async_analyze_due_rules(generation)
            except Exception:
                _LOGGER.exception("Unexpected error in scheduled history analysis")
                async with self._config_mutation_lock:
                    if (
                        generation != self._analysis_generation
                        or not self._periodic_check_ready()
                        or self._analysis_cancel is not None
                    ):
                        return
                    now = dt_util.utcnow()
                    for key, due in self._analysis_due.items():
                        if due <= now:
                            self._analysis_due[key] = now + timedelta(minutes=5)
                    self._schedule_analysis()

    async def _async_analyze_due_rules(self, generation: int) -> None:
        async with self._config_mutation_lock:
            if (
                generation != self._analysis_generation
                or not self._periodic_check_ready()
            ):
                return
            now = dt_util.now()
            utcnow = now.astimezone(UTC)
            rules = [
                r
                for r in self._rules
                if r.id in self._analysis_due and self._analysis_due[r.id] <= utcnow
            ]
            active = {}
            for rule in rules:
                for entity_id in rule.entity_ids:
                    key = f"rule:{rule.id}:{entity_id}"
                    record = self.records.get(key)
                    if record and record.details.source == rule.source:
                        active[key] = record.details.condition_params or {}
        results = await async_analyze(self.hass, rules, now, active=active)
        await self._async_apply_analysis(generation, now, rules, results)

    async def _async_apply_analysis(
        self, generation: int, now: datetime, rules: list[Rule], results: dict[str, Row]
    ) -> None:
        async with self._config_mutation_lock:
            if (
                generation != self._analysis_generation
                or not self._periodic_check_ready()
            ):
                return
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
                    self._analysis_ready[key] = observation
                    self._queue_entity_evaluations(
                        (entity_id,), collect_occurrences=True, rule_recheck=key
                    )
                self._analysis_due[rule.id] = next_run
            self._schedule_analysis()
            try:
                await self._async_process_queued_evaluations()
            finally:
                self._analysis_ready.clear()

    def _apply_analysis_candidates(
        self,
        entity_id: str,
        state: State | None,
        existing_ids: set[str],
        candidates: dict[str, tuple[AlertDetails, int]],
    ) -> None:
        """Only a successful new measurement may resolve a historical alert."""
        for rule in self._rules_by_entity.get(entity_id, ()):
            if rule.source not in HISTORY_SOURCES:
                continue
            key = f"rule:{rule.id}:{entity_id}"
            sample = self._analysis_ready.get(key)
            if sample is None or state is None or not self._is_base_eligible(entity_id):
                existing_ids.discard(key)
            elif sample["match"]:
                candidates[key] = (self._analysis_details(rule, state, sample), 0)

    def _analysis_details(self, rule: Rule, state: State, sample: Row) -> AlertDetails:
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
        text = self._localized_pack_condition(key, params)
        details = self._details(
            state,
            f"rule:{rule.id}:{state.entity_id}",
            "rule",
            text,
            value=value,
            condition_key=key,
            condition_params=params,
            rule_id=rule.id,
            rule_name=rule.name,
            labels=rule.label_ids,
            message=self._render_rule_message(rule, state, value),
            source=rule.source,
            operator=rule.operator if rule.has_comparison else None,
            comparison_value=rule.value if rule.has_comparison else None,
        )
        details.unit = unit or None
        return details

    async def _async_recheck_analysis(self, key: str, record: AlertRecord) -> bool:
        """Read only the requested target and discard stale manual results."""
        entity_id = record.details.entity_id
        async with self._analysis_lock:
            async with self._config_mutation_lock:
                if (
                    self.records.get(key) is not record
                    or not self._periodic_check_ready()
                ):
                    return key in self.records
                generation = self._analysis_generation
                rule = next(
                    r
                    for r in self._rules_by_entity[entity_id]
                    if r.id == record.details.rule_id
                )
                target = replace(rule, entity_ids=[entity_id])
                active = {key: record.details.condition_params or {}}
            results = await async_analyze(
                self.hass, [target], dt_util.now(), active=active
            )
            async with self._config_mutation_lock:
                if (
                    generation != self._analysis_generation
                    or self.records.get(key) is not record
                    or not self._periodic_check_ready()
                ):
                    return key in self.records
                sample = results[key]
                if sample.get("error"):
                    raise ValueError("Recorder history unavailable")
                if sample["match"] is not None:
                    self._analysis_ready[key] = sample
                    try:
                        await async_finish_non_interruptible(
                            self.async_evaluate_entity(entity_id, _rule_rechecks={key})
                        )
                    finally:
                        self._analysis_ready.pop(key, None)
                return key in self.records

    async def _async_test_analysis(self, rule: Rule, days: int) -> dict[str, Any]:
        """Run an isolated preview. Never touch live timers, records or baselines."""
        if type(days) is not int or days not in (1, 7, 30):
            raise ValueError("Invalid history range")
        # A long multi-entity replay must not delay the next monitoring deadline.
        try:
            async with asyncio.timeout(60), self._analysis_preview_lock:
                results = await async_analyze(
                    self.hass, [rule], dt_util.now(), days=days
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
                    "unit": _unit(rule, self.hass.states.get(entity)),
                    **results[f"rule:{rule.id}:{entity}"],
                }
                for entity in rule.entity_ids
            ],
        }
