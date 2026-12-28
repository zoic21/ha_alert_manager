"""Automation and script execution error pack behavior tests."""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from homeassistant.components.automation import DATA_COMPONENT
from homeassistant.components.trace.const import DATA_TRACE
from homeassistant.core import Event
from homeassistant.util import dt as dt_util
from test_notification_runtime import _profile
from test_websocket import Connection

from custom_components.alert_manager.const import (
    DATA_MANAGER,
    EVENT_ALERT_STARTED,
    HISTORY_STORAGE_KEY,
)
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.models import AlertDetails, AlertHistoryEntry
from custom_components.alert_manager.notification_runtime import (
    _NotificationItem,
    _RuntimeEntry,
)
from custom_components.alert_manager.packs import execution_errors
from custom_components.alert_manager.sensor import _compact_alert
from custom_components.alert_manager.websocket import (
    websocket_alerts_list,
    websocket_history_list,
)

_NO_ERROR = object()


def test_shared_load_error_keeps_its_label_without_mutating_the_record(hass, entry):
    manager = AlertManager(hass, entry)
    details = AlertDetails(
        id="execution_errors:script.test",
        type="execution_errors",
        entity_id="script.test",
        name="Test",
        value="Private detail",
        condition="Private detail",
        condition_key=execution_errors.LOAD_ERROR,
        condition_params={"error": "Private detail", "resolution_reason": "disabled"},
    )
    shared = manager._shared_details(details)
    assert shared.condition_key == execution_errors.LOAD_ERROR
    assert shared.condition_params == {"resolution_reason": "disabled"}
    assert "Private detail" not in str(shared)
    assert details.condition_params["error"] == details.value == "Private detail"


class _Trace:
    """Mutable in-memory short trace with a forbidden full-trace API."""

    def __init__(self, run_id: str) -> None:
        self.run_id = run_id
        self.state = "running"
        self.error: object = _NO_ERROR
        self.finish_at = None
        self.short_reads = 0

    def finish(self, error: object = _NO_ERROR) -> None:
        self.state = "stopped"
        self.error = error
        self.finish_at = datetime.now(UTC)

    def as_short_dict(self):
        self.short_reads += 1
        result = {
            "run_id": self.run_id,
            "state": self.state,
            "script_execution": "error" if self.error is not _NO_ERROR else "finished",
            "timestamp": {
                "start": datetime.now(UTC),
                "finish": self.finish_at,
            },
        }
        if self.error is not _NO_ERROR:
            result["error"] = self.error
        return result

    def as_extended_dict(self):  # pragma: no cover - a call must fail the test
        raise AssertionError("Alert Manager must never load a complete trace")


class _EntityComponent:
    def __init__(self, entity_id: str, unique_id: str) -> None:
        self.entity_id = entity_id
        self.entity = SimpleNamespace(unique_id=unique_id)

    def get_entity(self, entity_id: str):
        return self.entity if entity_id == self.entity_id else None


class _Scenario:
    entity_id = "automation.test"
    unique_id = "stable-automation-id"
    component_key = DATA_COMPONENT

    def __init__(self, hass, manager, *, trace_limit=5) -> None:
        self.hass = hass
        self.manager = manager
        self.trace_limit = trace_limit
        self.runs = OrderedDict()
        self.current = 0

    @classmethod
    async def create(cls, hass, entry, *, trace_limit=5):
        hass.states.set(cls.entity_id, "on", {"current": 0})
        hass.data[cls.component_key] = _EntityComponent(cls.entity_id, cls.unique_id)
        bucket = SimpleNamespace(runs=OrderedDict())
        domain = cls.entity_id.partition(".")[0]
        hass.data[DATA_TRACE] = {f"{domain}.{cls.unique_id}": bucket}
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        manager.config["automatic"]["execution_errors"]["delay"] = 0
        scenario = cls(hass, manager, trace_limit=trace_limit)
        scenario.runs = bucket.runs
        return scenario

    def _state_change(self, current: int) -> None:
        old_state = self.hass.states.get(self.entity_id)
        new_state = self.hass.states.set(
            self.entity_id,
            "on",
            {"current": current},
        )
        self.current = current
        self.manager._state_changed(
            Event(
                {
                    "entity_id": self.entity_id,
                    "old_state": old_state,
                    "new_state": new_state,
                }
            )
        )

    def start(self, run_id: str) -> _Trace:
        trace = _Trace(run_id)
        self.runs[run_id] = trace
        while len(self.runs) > self.trace_limit:
            self.runs.popitem(last=False)
        self._state_change(self.current + 1)
        return trace

    def finish(self, trace: _Trace, error: object = _NO_ERROR) -> None:
        self._state_change(self.current - 1)
        # Home Assistant finalizes the trace after writing the lower current state.
        trace.finish(error)

    async def flush(self) -> None:
        await asyncio.sleep(0)
        await asyncio.sleep(0)


class _ScriptScenario(_Scenario):
    entity_id = "script.test"
    unique_id = "stable-script-id"
    component_key = "script"


@pytest.fixture(params=[_Scenario, _ScriptScenario], ids=["automation", "script"])
def scenario_cls(request):
    """Exercise the same execution-cycle behavior for both HA domains."""
    return request.param


async def _expire_pending_cycle(runtime: _Scenario) -> None:
    """Run every bounded trace recheck until the incomplete cycle is discarded."""
    await runtime.flush()
    key = ("execution_errors", runtime.entity_id)
    for _ in range(execution_errors._TRACE_RECHECK_LIMIT):
        assert key in runtime.manager._pack_recheck_timers
        timer = runtime.hass.timers[-1]
        timer["action"](timer["point"])
        await runtime.flush()
    assert key not in runtime.manager._pack_recheck_timers


def test_pack_ignores_other_domains(hass):
    """Entities other than automations and scripts do not participate."""
    state = hass.states.set("sensor.other", "on", {"current": 0})

    assert not execution_errors.PACK.applies(hass, state)
    assert execution_errors.PACK.evaluate(hass, state, {}) is None


def test_pack_applies_to_scripts(hass):
    """Script entities participate in the same automatic pack."""
    state = hass.states.set("script.test", "off", {"current": 0})

    assert execution_errors.PACK.applies(hass, state)


def test_start_and_long_running_execution_are_neutral(hass, entry, scenario_cls):
    """A 0->1 transition and later updates while current stays positive do not alert."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        trace = runtime.start("long")
        await runtime.flush()
        assert runtime.manager.records == {}

        old_state = hass.states.get(runtime.entity_id)
        new_state = hass.states.set(runtime.entity_id, "on", {"current": 1, "x": 1})
        runtime.manager._state_changed(
            Event(
                {
                    "entity_id": runtime.entity_id,
                    "old_state": old_state,
                    "new_state": new_state,
                }
            )
        )
        await runtime.flush()
        assert trace.state == "running"
        assert runtime.manager.records == {}

    asyncio.run(scenario())


def test_single_success_does_not_alert(hass, entry, scenario_cls):
    """A complete error-free 1->0 cycle resolves to no occurrence."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        run = runtime.start("success")
        runtime.finish(run)
        await runtime.flush()
        assert runtime.manager.records == {}

    asyncio.run(scenario())


def test_single_error_creates_alert_with_trace_message(hass, entry, scenario_cls):
    """A trace finalized after current=0 becomes the alert condition and value."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        run = runtime.start("failed")
        runtime.finish(run, "Light service unavailable")
        assert entry.created_task_eager_starts[-1] is False
        await runtime.flush()

        record = runtime.manager.records[f"execution_errors:{runtime.entity_id}"]
        assert record.status.value == "active"
        assert record.details.value == "Light service unavailable"
        assert record.details.condition.endswith("Light service unavailable")

    asyncio.run(scenario())


def test_error_then_success_resolves_only_after_complete_cycle(
    hass, entry, scenario_cls
):
    """An error survives while running and resolves after a successful cycle."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        failed = runtime.start("failed")
        runtime.finish(failed, "First failure")
        await runtime.flush()
        alert_id = f"execution_errors:{runtime.entity_id}"
        assert alert_id in runtime.manager.records

        success = runtime.start("success")
        await runtime.flush()
        assert alert_id in runtime.manager.records
        runtime.finish(success)
        await runtime.flush()
        assert alert_id not in runtime.manager.records
        assert any(item.id == alert_id for item in runtime.manager.history)

    asyncio.run(scenario())


def test_late_success_trace_is_rechecked_and_resolves_alert(hass, entry, scenario_cls):
    """A trace finalized after the first evaluation resolves without another run."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        failed = runtime.start("failed")
        runtime.finish(failed, "First failure")
        await runtime.flush()
        alert_id = f"execution_errors:{runtime.entity_id}"
        assert alert_id in runtime.manager.records

        success = runtime.start("late-success")
        await runtime.flush()
        runtime._state_change(0)
        await runtime.flush()

        key = ("execution_errors", runtime.entity_id)
        assert alert_id in runtime.manager.records
        assert key in runtime.manager._pack_recheck_timers
        recheck_timer = hass.timers[-1]

        success.finish()
        recheck_timer["action"](recheck_timer["point"])
        await runtime.flush()

        assert key not in runtime.manager._pack_recheck_timers
        assert alert_id not in runtime.manager.records

    asyncio.run(scenario())


def test_late_trace_rechecks_are_deduplicated(hass, entry, scenario_cls):
    """Repeated neutral evaluations keep a single delayed recheck."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        run = runtime.start("late")
        runtime._state_change(0)
        await runtime.flush()
        timer_count = len(hass.timers)

        await runtime.manager.async_evaluate_entity(runtime.entity_id)

        assert len(hass.timers) == timer_count
        run.finish()

    asyncio.run(scenario())


def test_late_error_trace_counts_toward_flapping(hass, entry, scenario_cls):
    """A real execution outcome counts even when the bounded recheck confirms it."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        await runtime.manager.async_update_config(
            {
                "automatic": {
                    "flapping": {
                        "enabled": True,
                        "source_packs": {
                            "execution_errors": {
                                "enabled": True,
                                "occurrences": 2,
                                "window": 3600,
                                "recovery": 1800,
                            }
                        },
                    }
                }
            }
        )
        for index in range(2):
            trace = runtime.start(f"late-error-{index}")
            await runtime.flush()
            runtime._state_change(0)
            await runtime.flush()
            assert (
                "execution_errors",
                runtime.entity_id,
            ) in runtime.manager._pack_recheck_timers
            timer = hass.timers[-1]
            trace.finish("Delayed error")
            timer["action"](timer["point"])
            await runtime.flush()
            assert f"execution_errors:{runtime.entity_id}" in runtime.manager.records
            if index == 0:
                success = runtime.start("success")
                runtime.finish(success)
                await runtime.flush()
                assert (
                    f"execution_errors:{runtime.entity_id}"
                    not in runtime.manager.records
                )
        assert (
            f"flapping:execution_errors:{runtime.entity_id}" in runtime.manager.records
        )

    asyncio.run(scenario())


def test_error_then_error_keeps_and_updates_alert(hass, entry, scenario_cls):
    """A later failed cycle retains the stable occurrence with its new message."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        first = runtime.start("first")
        runtime.finish(first, "First failure")
        await runtime.flush()
        alert_id = f"execution_errors:{runtime.entity_id}"
        record = runtime.manager.records[alert_id]

        second = runtime.start("second")
        runtime.finish(second, "Second failure")
        await runtime.flush()

        assert runtime.manager.records[alert_id] is record
        assert record.details.condition.endswith("Second failure")

    asyncio.run(scenario())


def test_per_entity_consecutive_failure_threshold(hass, entry, scenario_cls):
    """A configured automation or script alerts after enough failed cycles."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        runtime.manager.config["automatic"]["execution_errors"]["entity_overrides"] = {
            runtime.entity_id: {"failure_threshold": 3}
        }
        alert_id = f"execution_errors:{runtime.entity_id}"

        for index in range(2):
            failed = runtime.start(f"failed-{index}")
            runtime.finish(failed, f"Failure {index}")
            await runtime.flush()
            assert alert_id not in runtime.manager.records

        failed = runtime.start("failed-2")
        runtime.finish(failed, "Third consecutive failure")
        await runtime.flush()
        assert runtime.manager.records[alert_id].details.condition.endswith(
            "Third consecutive failure"
        )

        success = runtime.start("success")
        runtime.finish(success)
        await runtime.flush()
        assert alert_id not in runtime.manager.records

        failed = runtime.start("failed-after-success")
        runtime.finish(failed, "Counter restarted")
        await runtime.flush()
        assert alert_id not in runtime.manager.records

    asyncio.run(scenario())


def test_back_to_back_failures_survive_the_deferred_evaluation(
    hass, entry, scenario_cls
):
    """A new run cannot erase the completed cycle awaiting the asyncio worker."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        runtime.manager.config["automatic"]["execution_errors"]["entity_overrides"] = {
            runtime.entity_id: {"failure_threshold": 2}
        }

        first = runtime.start("failed-1")
        runtime.finish(first, "First failure")
        second = runtime.start("failed-2")
        runtime.finish(second, "Second failure")
        assert entry.created_task_eager_starts[-1] is False
        await runtime.flush()

        record = runtime.manager.records[f"execution_errors:{runtime.entity_id}"]
        assert record.details.condition.endswith("Second failure")

    asyncio.run(scenario())


def test_parallel_cycle_accumulates_error_beyond_ha_trace_limit(
    hass, entry, scenario_cls
):
    """Each decrease is accumulated even after HA evicts an older run trace."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry, trace_limit=2)
        runs = [runtime.start(f"run-{index}") for index in range(6)]
        assert "run-0" not in runtime.runs

        runtime.finish(runs[0], "Evicted trace failed")
        for run in runs[1:]:
            runtime.finish(run)
        await runtime.flush()

        record = runtime.manager.records[f"execution_errors:{runtime.entity_id}"]
        assert record.details.condition.endswith("Evicted trace failed")
        assert all(run.short_reads > 0 for run in runs)

    asyncio.run(scenario())


def test_parallel_success_resolves_existing_error(hass, entry, scenario_cls):
    """Every run in a parallel cycle must succeed before resolution."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        failed = runtime.start("failed")
        runtime.finish(failed, "Failure")
        await runtime.flush()
        alert_id = f"execution_errors:{runtime.entity_id}"

        runs = [runtime.start(f"ok-{index}") for index in range(3)]
        for run in (runs[1], runs[0], runs[2]):
            runtime.finish(run)
        await runtime.flush()
        assert alert_id not in runtime.manager.records

    asyncio.run(scenario())


def test_old_error_trace_is_not_part_of_new_cycle(hass, entry, scenario_cls):
    """A stopped trace present before cycle start cannot create a new alert."""

    async def scenario():
        old = _Trace("old-error")
        old.finish("Old failure")
        runtime = await scenario_cls.create(hass, entry)
        runtime.runs[old.run_id] = old

        success = runtime.start("new-success")
        runtime.finish(success)
        await runtime.flush()
        assert runtime.manager.records == {}

    asyncio.run(scenario())


def test_running_trace_is_never_interpreted_as_finished(hass, entry, scenario_cls):
    """A current=0 state cannot finalize a cycle while its trace still runs."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        run = runtime.start("late-trace")
        runtime._state_change(0)
        await runtime.flush()
        assert runtime.manager.records == {}

        run.finish("Late failure")
        await runtime.manager.async_evaluate_entity(runtime.entity_id)
        assert f"execution_errors:{runtime.entity_id}" in runtime.manager.records

    asyncio.run(scenario())


def test_monitoring_disabled_ignores_cycles_and_freezes_existing_alert(
    hass, entry, scenario_cls
):
    """Monitoring off keeps existing records but does not observe new executions."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        failed = runtime.start("initial-error")
        runtime.finish(failed, "Initial failure")
        await runtime.flush()
        alert_id = f"execution_errors:{runtime.entity_id}"

        await runtime.manager.async_set_monitoring(False)
        success = runtime.start("ignored-success")
        runtime.finish(success)
        await runtime.flush()
        assert alert_id in runtime.manager.records

        await runtime.manager.async_set_monitoring(True)
        assert alert_id in runtime.manager.records

    asyncio.run(scenario())


def test_excluded_execution_cycle_is_not_replayed_later(hass, entry, scenario_cls):
    """Generic entity exclusions prevent observation as well as alert creation."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        await runtime.manager.async_update_config(
            {
                "automatic": {
                    "execution_errors": {
                        "entity_overrides": {runtime.entity_id: {"enabled": False}}
                    }
                }
            }
        )
        failed = runtime.start("excluded-error")
        runtime.finish(failed, "Excluded failure")
        await runtime.flush()
        assert runtime.manager.records == {}

        await runtime.manager.async_update_config(
            {"automatic": {"execution_errors": {"entity_overrides": {}}}}
        )
        assert runtime.manager.records == {}

    asyncio.run(scenario())


def test_missing_trace_expires_and_later_failure_is_detected(hass, entry, scenario_cls):
    """A missing trace cannot survive its retry budget or block a later failure."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        runtime._state_change(1)
        runtime._state_change(0)

        await _expire_pending_cycle(runtime)

        tracker = execution_errors._cycles(hass)[runtime.entity_id]
        assert tracker.active is None
        assert tracker.completed == []

        failed = runtime.start("valid-after-missing")
        runtime.finish(failed, "Detected after missing trace")
        await runtime.flush()

        record = runtime.manager.records[f"execution_errors:{runtime.entity_id}"]
        assert record.details.condition.endswith("Detected after missing trace")

    asyncio.run(scenario())


def test_new_cycle_discards_incomplete_predecessor_without_waiting(
    hass, entry, scenario_cls
):
    """A new execution bypasses an incomplete cycle still inside its retry window."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        runtime._state_change(1)
        runtime._state_change(0)
        await runtime.flush()

        failed = runtime.start("valid-before-timeout")
        runtime.finish(failed, "Detected before old timeout")
        await runtime.flush()

        tracker = execution_errors._cycles(hass)[runtime.entity_id]
        assert tracker.completed == []
        record = runtime.manager.records[f"execution_errors:{runtime.entity_id}"]
        assert record.details.condition.endswith("Detected before old timeout")

    asyncio.run(scenario())


def test_malformed_summary_expires_without_blocking_next_cycle(
    hass, entry, scenario_cls
):
    """A malformed finalized summary is bounded like a missing trace."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        malformed = runtime.start("malformed")
        malformed.as_short_dict = lambda: {
            "run_id": malformed.run_id,
            "state": "stopped",
            "timestamp": "invalid",
        }
        runtime._state_change(0)

        await _expire_pending_cycle(runtime)

        failed = runtime.start("valid-after-malformed")
        runtime.finish(failed, "Detected after malformed trace")
        await runtime.flush()

        record = runtime.manager.records[f"execution_errors:{runtime.entity_id}"]
        assert record.details.condition.endswith("Detected after malformed trace")

    asyncio.run(scenario())


def test_incomplete_cycle_breaks_consecutive_failure_sequence(
    hass, entry, scenario_cls
):
    """An unverifiable cycle cannot count as part of a consecutive failure run."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        runtime.manager.config["automatic"]["execution_errors"]["entity_overrides"] = {
            runtime.entity_id: {"failure_threshold": 2}
        }
        alert_id = f"execution_errors:{runtime.entity_id}"

        first = runtime.start("first-failure")
        runtime.finish(first, "First failure")

        runtime._state_change(1)
        runtime._state_change(0)
        await _expire_pending_cycle(runtime)
        assert alert_id not in runtime.manager.records

        after_gap = runtime.start("failure-after-gap")
        runtime.finish(after_gap, "Failure after gap")
        await runtime.flush()
        assert alert_id not in runtime.manager.records

        consecutive = runtime.start("second-consecutive-failure")
        runtime.finish(consecutive, "Second consecutive failure")
        await runtime.flush()
        assert alert_id in runtime.manager.records

    asyncio.run(scenario())


def test_completed_failure_before_incomplete_cycle_is_not_lost(
    hass, entry, scenario_cls
):
    """A later incomplete cycle preserves an earlier authoritative failure."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        failed = runtime.start("failure-before-gap")
        runtime.finish(failed, "Failure before gap")

        runtime._state_change(1)
        runtime._state_change(0)
        await _expire_pending_cycle(runtime)

        record = runtime.manager.records[f"execution_errors:{runtime.entity_id}"]
        assert record.details.condition.endswith("Failure before gap")

    asyncio.run(scenario())


def test_runtime_cycle_storage_is_bounded_and_cleared(hass, entry, scenario_cls):
    """Cycle queues and trace references stay bounded and monitoring clears them."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry, trace_limit=1000)

        for index in range(execution_errors._MAX_TRACE_REFERENCES + 5):
            runtime.start(f"parallel-{index}")
        tracker = execution_errors._cycles(hass)[runtime.entity_id]
        assert tracker.active is not None
        assert len(tracker.active.traces) == execution_errors._MAX_TRACE_REFERENCES

        await runtime.manager.async_set_monitoring(False)
        assert execution_errors._DATA_CYCLES not in hass.data

    asyncio.run(scenario())


def test_completed_cycle_queue_is_bounded(hass, entry, scenario_cls):
    """Back-to-back completed runs cannot grow the deferred queue without limit."""

    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        for index in range(execution_errors._MAX_COMPLETED_CYCLES + 5):
            run = runtime.start(f"queued-{index}")
            runtime.finish(run, f"Failure {index}")

        tracker = execution_errors._cycles(hass)[runtime.entity_id]
        assert len(tracker.completed) == execution_errors._MAX_COMPLETED_CYCLES
        assert all(not cycle.traces for cycle in tracker.completed)

        await runtime.manager.async_set_monitoring(False)

    asyncio.run(scenario())


def test_trace_text_stays_private_across_shared_channels(hass, entry, scenario_cls):
    async def scenario():
        runtime = await scenario_cls.create(hass, entry)
        manager = runtime.manager
        hass.data[DATA_MANAGER] = manager
        connection = Connection(admin=False)
        marker = "Private trace detail 742"
        key = f"execution_errors:{runtime.entity_id}"
        runtime.finish(runtime.start("failure"), marker)
        await runtime.flush()
        assert manager.records[key].details.value == marker

        await websocket_alerts_list(hass, connection, {"id": 1})
        alert = connection.results[0][1]["alerts"][0]
        assert alert["id"] == key
        assert alert["entity_id"] == runtime.entity_id
        assert alert["condition_key"] == "automatic.execution_errors"
        assert marker not in str(_compact_alert(alert))
        event = next(
            data for name, data in hass.bus.fired if name == EVENT_ALERT_STARTED
        )
        notifications = manager.notification_runtime
        item = _NotificationItem.from_event(event)
        assert marker not in str(notifications._render_batch("started", [item]))

        manager.config["notification_profiles"] = [_profile(reminder_interval=60)]
        notifications._runtime = {
            "profile": {key: _RuntimeEntry(next_reminder=dt_util.now())}
        }
        [(_, items)] = await notifications._async_collect_due_reminders_locked()
        assert items[0].alert_id == key
        assert marker not in str(notifications._render_batch("reminder", items))
        manager.config["notification_profiles"] = []
        await manager.async_set_acknowledgements([key], True, "Test")
        await manager.async_set_acknowledgements([key], False, "Test")
        runtime.finish(runtime.start("recovery"))
        await runtime.flush()
        await websocket_history_list(hass, connection, {"id": 2, "statistics_days": 7})
        history = connection.results[1][1]["events"][0]
        assert history["id"] == key
        assert len(history["acknowledgement_history"]) == 2
        assert marker not in str(connection.results)
        assert marker not in str(hass.bus.fired)
        assert marker not in str(hass.stores[HISTORY_STORAGE_KEY])

    asyncio.run(scenario())


def test_legacy_execution_and_flapping_diagnostics_are_hidden_on_reload(hass, entry):
    async def scenario():
        runtime = await _Scenario.create(hass, entry)
        manager = runtime.manager
        await manager.async_update_config(
            {
                "automatic": {
                    "flapping": {
                        "enabled": True,
                        "source_packs": {"execution_errors": {"occurrences": 2}},
                    }
                }
            }
        )
        marker = "Private diagnostic from an earlier version"
        runtime.finish(runtime.start("first"), marker)
        await runtime.flush()
        runtime.finish(runtime.start("recovered"))
        await runtime.flush()
        runtime.finish(runtime.start("second"), marker)
        await runtime.flush()
        key = f"execution_errors:{runtime.entity_id}"
        flapping = f"flapping:{key}"
        assert set(manager.records) == {key, flapping}
        assert marker not in str(manager.public_snapshot())
        assert marker not in str(hass.bus.fired)
        # Recreate the unfiltered history format used by earlier versions.
        legacy = [
            AlertHistoryEntry.resolved(record, dt_util.now())
            for record in manager.records.values()
        ]
        assert all(marker in str(item.as_dict()) for item in legacy)
        await manager.history_storage.async_save(legacy)
        await manager.async_unload()
        restored = AlertManager(hass, entry)
        await restored.async_setup()
        snapshot = restored.public_snapshot()
        assert {item["id"] for item in snapshot["alerts"]} == {key, flapping}
        assert marker not in str(snapshot)
        history = await restored.async_history_snapshot()
        assert {item["id"] for item in history["events"]} == {key, flapping}
        assert marker not in str(history)
        assert marker not in str(await restored.async_history_statistics_snapshot(7))

    asyncio.run(scenario())
