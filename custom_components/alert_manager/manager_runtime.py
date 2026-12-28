"""Runtime evaluation pipeline for Alert Manager."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from time import perf_counter_ns
from typing import TYPE_CHECKING, Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryChange
from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    STATE_OFF,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import CoreState, Event, State, callback
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.helpers.translation import async_get_translations
from homeassistant.util import dt as dt_util

from .coherence_alert import (
    COHERENCE_ALERT_ID,
    COHERENCE_ENTITY_ID,
    alert_details,
    report_observation,
)
from .const import (
    CATEGORY_BATTERY,
    CATEGORY_FLAPPING,
    CATEGORY_UNAVAILABLE,
    DATA_COHERENCE_RESULT,
    DOMAIN,
    HISTORY_SOURCES,
    STARTUP_RECONCILIATION_DELAY_SECONDS,
    TRANSITION_SOURCES,
    VARIATION_SOURCES,
)
from .health import VIRTUAL_PREFIXES
from .models import (
    AlertDetails,
    AlertRecord,
    AlertStatus,
    Rule,
    calculate_due_at,
    safe_float,
)
from .pack_settings import resolve_settings
from .packs import (
    OCCURRENCE_PACKS,
    PACKS,
    PACKS_BY_ID,
    AutomaticPack,
    PackNeutral,
    PackOccurrence,
    PackRecheck,
    backups,
    battery,
    execution_errors,
    flapping,
    integration_errors,
    state_packs,
    system_health,
)
from .packs.unavailable import DeviceThreshold
from .registry_metadata import device_area_id, device_parent_id, entity_display_name
from .rule_evaluation import RuleEvaluation, evaluate_rule, rule_current_value
from .runtime_phase import RuntimePhase
from .storage import StorageWriteError
from .transactions import (
    RuleRuntimeSnapshot,
    StartupReconciliationTransaction,
    async_finish_non_interruptible,
    select_alert_collision,
)

if TYPE_CHECKING:
    from .manager_api import _ConfigurationSnapshot

_LOGGER = logging.getLogger(__name__)

_EVALUATION_BATCH_SIZE = 50

_PACK_CONDITION_FALLBACKS = {
    "coherence.issues": "{count} configuration coherence issues",
    "coherence.name": "Configuration coherence",
    "automatic.integration_reauth": "Sign in again to restore the integration",
    "automatic.execution_load_error": (
        "Home Assistant could not load this automation or script"
    ),
    "automatic.backup_name": "Home Assistant backups",
    "automatic.backup_failed": "Automatic backup creation failed",
    "automatic.backup_upload": "Automatic backup could not be sent to all destinations",
    "automatic.backup_partial": "Automatic backup is incomplete",
    "automatic.backup_partial_upload": (
        "Automatic backup is incomplete and some transfers failed"
    ),
    "automatic.backup_overdue": "The last successful automatic backup is too old",
    "automatic.backup_local_only": "Automatic backups are only stored locally",
    "automatic.system_name": "System health",
    "automatic.system_disk_space": "Low disk space",
    "automatic.system_disk_wear": "Storage device nearing end of life",
    "automatic.system_clock": "System clock synchronization failed",
    "automatic.system_storage": "Home Assistant detected corrupt storage",
    "automatic.system_supervisor": "Supervisor reports an unhealthy system",
    "automatic.system_app_start": "Application failed to start",
    "automatic.system_app_stopped": "Application stopped",
    "automatic.system_database": "Critical Recorder database error",
    "automatic.system_restart": "Home Assistant still needs a restart",
    "automatic.system_reboot": "The host still needs a reboot",
    "automatic.execution_errors": "Execution ended with an error",
    "automatic.execution_errors_detail": ("Execution ended with an error: {error}"),
    "automatic.flapping": (
        "Instability detected: {count} occurrences within {duration}. "
        "Source: {source}. Last occurrence: {last_occurrence}"
    ),
    "automatic.battery": "Battery less than or equal to {threshold}%",
    "automatic.battery_low": "The device reports a low battery",
    "automatic.integration_setup_error": "Integration setup failed",
    "automatic.integration_migration_error": "Integration migration failed",
    "automatic.integration_setup_retry": "Integration is retrying setup",
    "automatic.integration_failed_unload": "Integration failed to unload",
    "automatic.connectivity": "Connectivity is off",
    "automatic.unavailable": "State is unavailable",
    "automatic.unifi": "UniFi device is away",
}


@dataclass(slots=True)
class _StartupReconciliationAttempt:
    """Own all mutable bookkeeping for one startup reconciliation attempt."""

    snapshot: _ConfigurationSnapshot
    transaction: StartupReconciliationTransaction
    initial_immediate_save_required: bool
    initial_pack_availability: dict[str, bool]
    consumed_registry_dirty: bool = False
    consumed_pack_dirty: bool = False
    consumed_entity_renames: dict[str, str] = field(default_factory=dict)
    store_write_attempted: bool = False
    committed: bool = False


class _RuntimeMixin:
    """Handle Home Assistant events and turn current states into alerts."""

    @callback
    def _home_assistant_started(self, _event: Event) -> None:
        """Start one bounded grace period after Home Assistant startup."""
        self._begin_startup_grace()

    @callback
    def _begin_startup_grace(self) -> None:
        """Freeze restored state until integrations have published stable values."""
        if self._runtime_phase is RuntimePhase.STOPPING:
            return
        if self._runtime_phase is RuntimePhase.RECONCILING:
            return
        if self._runtime_phase is not RuntimePhase.STARTUP_GRACE:
            self._runtime_phase = RuntimePhase.STARTUP_GRACE
        if (
            self._startup_reconciliation_timer is None
            and not self._startup_reconciliation_scheduled
        ):
            self._schedule_startup_reconciliation()

    @callback
    def _schedule_startup_reconciliation(self) -> None:
        """Schedule one authoritative scan at the end of startup grace."""
        self._cancel_startup_reconciliation()

        @callback
        def timer_due(_now: datetime) -> None:
            self._startup_reconciliation_timer = None
            self._startup_reconciliation_deadline = None
            if (
                self._runtime_phase is not RuntimePhase.STARTUP_GRACE
                or self._startup_reconciliation_scheduled
            ):
                return
            self._startup_reconciliation_scheduled = True
            self.entry.async_create_task(
                self.hass,
                self._async_finish_startup_reconciliation(),
                name=f"{DOMAIN} startup reconciliation",
                eager_start=False,
            )
            self._refresh_startup_status()

        self._startup_reconciliation_deadline = calculate_due_at(
            dt_util.now(), STARTUP_RECONCILIATION_DELAY_SECONDS
        )
        self._startup_reconciliation_timer = async_track_point_in_utc_time(
            self.hass,
            timer_due,
            self._startup_reconciliation_deadline,
        )
        self._refresh_startup_status()

    def _cancel_startup_reconciliation(self) -> None:
        """Cancel the one-shot post-start reconciliation timer."""
        if self._startup_reconciliation_timer is not None:
            self._startup_reconciliation_timer()
            self._startup_reconciliation_timer = None
        self._startup_reconciliation_deadline = None

    async def _async_finish_startup_reconciliation(self) -> None:
        """Admit one startup reconciliation transaction under the mutation lock."""
        try:
            async with self._config_mutation_lock:
                if (
                    self._runtime_phase is not RuntimePhase.STARTUP_GRACE
                    or self.hass.state is not CoreState.running
                ):
                    return
                await async_finish_non_interruptible(
                    self._async_run_startup_reconciliation()
                )
        finally:
            self._startup_reconciliation_scheduled = False
            if (
                not self._unloading
                and self._runtime_phase is RuntimePhase.STARTUP_GRACE
                and self.hass.state is CoreState.running
            ):
                self._schedule_startup_reconciliation()

    async def _async_run_startup_reconciliation(self) -> None:
        """Run one admitted startup transaction through its explicit phases."""
        attempt: _StartupReconciliationAttempt | None = None
        try:
            attempt = self._begin_startup_reconciliation_attempt()
            if not await self._async_reconcile_startup_until_stable(attempt):
                return
            previous_records = self._commit_startup_reconciliation(attempt)
            if previous_records is None:
                return
            await self._async_postcommit_startup_reconciliation(previous_records)
        except asyncio.CancelledError:
            raise
        except Exception:  # pragma: no cover - defensive lifecycle boundary
            _LOGGER.exception("Unable to reconcile Alert Manager startup state")
        finally:
            if attempt is not None and not attempt.committed:
                try:
                    await self._async_rollback_startup_reconciliation(attempt)
                except asyncio.CancelledError:
                    raise
                except Exception:  # pragma: no cover - cleanup guard
                    _LOGGER.exception("Unable to roll back startup reconciliation")

    def _begin_startup_reconciliation_attempt(
        self,
    ) -> _StartupReconciliationAttempt:
        """Capture rollback state and expose one immutable restored ledger."""
        snapshot = self._configuration_snapshot()
        transaction = StartupReconciliationTransaction.capture(
            self.records, self._unverified_restored_alert_ids
        )
        attempt = _StartupReconciliationAttempt(
            snapshot,
            transaction,
            self._immediate_state_save_required,
            dict(self._pack_availability),
        )
        self._startup_reconciliation_snapshot = snapshot
        self._startup_reconciliation_transaction = transaction
        self._runtime_phase = RuntimePhase.RECONCILING
        return attempt

    async def _async_reconcile_startup_until_stable(
        self, attempt: _StartupReconciliationAttempt
    ) -> bool:
        """Repeat scans and durable writes until no observation can be stale."""
        changed = False
        full_scan_required = True
        while self._startup_reconciliation_can_continue():
            observed_at = dt_util.now()
            changed |= await self._async_reconcile_startup_pass(
                attempt, full_scan_required
            )
            full_scan_required = False
            if not self._startup_reconciliation_can_continue():
                return False
            if self._startup_reconciliation_has_pending_work():
                continue
            boundary = self._next_reconciliation_time_boundary(observed_at)
            if self._reconciliation_time_boundary_reached(boundary):
                full_scan_required = True
                continue
            if not changed and not self._immediate_state_save_required:
                return True
            attempt.store_write_attempted = True
            await self._async_save_state()
            changed = False
            if not self._startup_reconciliation_can_continue():
                return False
            if self._startup_reconciliation_has_pending_work():
                continue
            if self._reconciliation_time_boundary_reached(boundary):
                full_scan_required = True
                continue
            return True
        return False

    async def _async_reconcile_startup_pass(
        self,
        attempt: _StartupReconciliationAttempt,
        full_scan_required: bool,
    ) -> bool:
        """Consume one coherent batch of registry, pack and state work."""
        registry_dirty = self._registry_evaluation_dirty
        attempt.consumed_registry_dirty |= registry_dirty
        self._registry_evaluation_dirty = False
        attempt.consumed_entity_renames.update(self._pending_entity_renames)
        renamed = self._apply_pending_entity_renames()
        pack_dirty = self._pack_refresh_dirty
        attempt.consumed_pack_dirty |= pack_dirty
        self._pack_refresh_dirty = False
        if pack_dirty:
            self._replace_pack_availability_snapshot()
        changed = renamed
        if full_scan_required or registry_dirty or pack_dirty or renamed:
            changed |= await self.async_evaluate_all(
                save=False,
                publish=False,
                emit_events=False,
                archive_resolutions=False,
            )
        changed |= await self._async_drain_startup_state_events()
        changed |= self._resolve_reconciliation_expirations()
        return changed

    def _resolve_reconciliation_expirations(self) -> bool:
        """Fold elapsed active deadlines into the private candidate state."""
        return self._resolve_expired_alerts(
            dt_util.now(),
            alert_ids=(
                alert_id
                for alert_id, record in self.records.items()
                if record.status is AlertStatus.ACTIVE and record.expires_at is not None
            ),
            emit_events=False,
            archive_resolutions=False,
        )

    def _startup_reconciliation_can_continue(self) -> bool:
        """Return whether the admitted attempt still owns a live startup."""
        return (
            self._runtime_phase is RuntimePhase.RECONCILING
            and self.hass.state is CoreState.running
        )

    def _startup_reconciliation_has_pending_work(self) -> bool:
        """Return whether events invalidated the most recent private scan."""
        return bool(
            self._queued_evaluation_entities
            or self._registry_evaluation_dirty
            or self._pack_refresh_dirty
        )

    def _commit_startup_reconciliation(
        self, attempt: _StartupReconciliationAttempt
    ) -> dict[str, AlertRecord] | None:
        """Cross the irreversible boundary and start authoritative timers."""
        self._queued_public_refresh = False
        self._unverified_restored_alert_ids = (
            attempt.transaction.committed_unverified_alert_ids(self.records)
        )
        self._startup_reconciliation_transaction = None
        self._runtime_phase = RuntimePhase.RUNNING
        self._reschedule_record_timers()
        if not self._runtime_running or self.hass.state is not CoreState.running:
            return None
        self._refresh_pending_persistence_timer()
        attempt.committed = True
        self._startup_reconciliation_snapshot = None
        return attempt.transaction.reconciled_original_records()

    async def _async_postcommit_startup_reconciliation(
        self,
        previous_records: dict[str, AlertRecord],
    ) -> None:
        """Publish lifecycle and refresh external consumers after commit."""
        self._initialize_startup_sequences()
        self._commit_reconciliation_lifecycle(previous_records)
        self._publish_if_changed(force=True)
        self._schedule_deferred_runtime_work()
        self._analysis.reset()
        # Restored reminders must use the committed records, even when no
        # registry event was received during startup.
        await self._async_refresh_notification_runtime()
        await self._async_flush_history()

    async def _async_rollback_startup_reconciliation(
        self, attempt: _StartupReconciliationAttempt
    ) -> None:
        """Restore memory and compensate Store before the owner may retry."""
        pending_renames = dict(attempt.consumed_entity_renames)
        pending_renames.update(self._pending_entity_renames)
        registry_dirty = (
            attempt.consumed_registry_dirty
            or self._registry_evaluation_dirty
            or bool(pending_renames)
        )
        pack_dirty = attempt.consumed_pack_dirty or self._pack_refresh_dirty
        stopping = (
            self._runtime_phase is RuntimePhase.STOPPING
            or self.hass.state is not CoreState.running
        )
        if not stopping:
            self._runtime_phase = RuntimePhase.STARTUP_GRACE
        try:
            restored = False
            try:
                restored = self._restore_startup_reconciliation_snapshot(attempt)
            finally:
                self._restore_startup_side_work(
                    stopping, pending_renames, registry_dirty, pack_dirty
                )
            if self._startup_store_needs_compensation(attempt, restored):
                await self._async_compensate_startup_store()
        finally:
            self._startup_reconciliation_snapshot = None
            self._startup_reconciliation_transaction = None

    def _restore_startup_reconciliation_snapshot(
        self, attempt: _StartupReconciliationAttempt
    ) -> bool:
        """Restore the pre-attempt memory snapshot, logging defensive failures."""
        self._immediate_state_save_required = attempt.initial_immediate_save_required
        self._pack_availability = attempt.initial_pack_availability
        try:
            self._restore_configuration_snapshot(attempt.snapshot)
        except asyncio.CancelledError:
            raise
        except Exception:  # pragma: no cover - defensive rollback
            _LOGGER.exception("Unable to restore failed startup reconciliation")
            return False
        return True

    def _restore_startup_side_work(
        self,
        stopping: bool,
        pending_renames: dict[str, str],
        registry_dirty: bool,
        pack_dirty: bool,
    ) -> None:
        """Restore deferred work without leaving speculative timers alive."""
        if stopping:
            self._begin_shutdown()
            return
        self._cancel_all_pack_rechecks()
        self._cancel_template_dependency_timers()
        self._cancel_pending_persistence_timer()
        self._cancel_live_message_flush()
        self._pending_entity_renames = pending_renames
        self._registry_evaluation_dirty = registry_dirty
        self._pack_refresh_dirty = pack_dirty
        self._clear_queued_evaluations()

    def _startup_store_needs_compensation(
        self, attempt: _StartupReconciliationAttempt, restored: bool
    ) -> bool:
        """Return whether Store may contain state from a failed attempt."""
        return (
            attempt.store_write_attempted
            and restored
            and self._persistence_ready
            and not self.recovery_active
        )

    async def _async_compensate_startup_store(self) -> None:
        """Rewrite the restored snapshot after a failed speculative write."""
        try:
            await self._async_save_state()
        except asyncio.CancelledError:
            raise
        except Exception:  # pragma: no cover - storage retry boundary
            _LOGGER.exception("Unable to compensate failed startup reconciliation")

    def _next_reconciliation_time_boundary(
        self, observed_at: datetime
    ) -> datetime | None:
        """Return the first clock edge that can invalidate this observation."""
        if not self.monitoring_enabled:
            return None
        boundaries = [
            record.due_at.astimezone(UTC)
            for record in self.records.values()
            if record.status is AlertStatus.PENDING and record.paused_at is None
        ]
        boundaries.extend(
            record.expires_at.astimezone(UTC)
            for record in self.records.values()
            if record.status is AlertStatus.ACTIVE and record.expires_at is not None
        )
        if next_tick := self._next_template_tick(observed_at):
            boundaries.append(next_tick)
        return min(boundaries) if boundaries else None

    @staticmethod
    def _reconciliation_time_boundary_reached(boundary: datetime | None) -> bool:
        """Return whether a scan became stale while reconciliation yielded."""
        return boundary is not None and dt_util.now().astimezone(UTC) >= boundary

    @callback
    def _schedule_deferred_runtime_work(self) -> None:
        """Resume side work that arrived during the committed Store write."""
        if not self._runtime_running or self.hass.state is not CoreState.running:
            return
        if (
            self._queued_evaluation_entities
            or self._queued_public_refresh
            or self._queued_expired_alert_ids
        ):
            self._schedule_evaluation_flush()
        self._schedule_registry_evaluation()
        if self._pack_refresh_dirty:
            self._schedule_pack_availability_refresh()
        if self.monitoring_enabled:
            self._schedule_template_time_tick()

    def _commit_reconciliation_lifecycle(
        self,
        previous_records: dict[str, AlertRecord],
    ) -> None:
        """Emit and archive only lifecycle changes in the committed snapshot."""
        now = dt_util.now()
        for alert_id, previous in previous_records.items():
            current = self.records.get(alert_id)
            if current is None:
                if alert_id == COHERENCE_ALERT_ID and not self.config.get(
                    "coherence_alert_enabled"
                ):
                    continue
                if previous.status is not AlertStatus.ACTIVE:
                    continue
                if (
                    previous.details.source in TRANSITION_SOURCES
                    and previous.expires_at is not None
                    and now.astimezone(UTC) >= previous.expires_at.astimezone(UTC)
                ):
                    previous.details.condition_params = {
                        **(previous.details.condition_params or {}),
                        "resolution_reason": "automatic",
                    }
                self._record_resolution(
                    previous,
                    now,
                    monitoring_enabled=self._record_monitoring_enabled(previous),
                )
            elif (
                previous.status is AlertStatus.PENDING
                and current.status is AlertStatus.ACTIVE
            ):
                self._fire_started(current)
        for alert_id, current in self.records.items():
            previous = previous_records.get(alert_id)
            self._count_pending_transition(
                current, previous.status if previous is not None else None
            )
            if (
                alert_id not in previous_records
                and current.status is AlertStatus.ACTIVE
            ):
                self._fire_started(current)

    async def _async_drain_startup_state_events(self) -> bool:
        """Re-evaluate state changes that landed while the startup scan awaited."""
        changed = False
        while self._queued_evaluation_entities:
            entity_ids = sorted(self._queued_evaluation_entities)
            self._queued_evaluation_entities.clear()
            self._queued_evaluation_collect_occurrences = False
            self._queued_public_refresh = False
            for index, entity_id in enumerate(entity_ids, 1):
                changed |= await self.async_evaluate_entity(
                    entity_id,
                    save=False,
                    publish=False,
                    emit_events=False,
                    archive_resolutions=False,
                )
                if index % _EVALUATION_BATCH_SIZE == 0:
                    await asyncio.sleep(0)
                if self._runtime_phase is not RuntimePhase.RECONCILING:
                    return changed
        self._queued_expired_alert_ids.clear()
        self._queued_public_refresh = False
        return changed

    @callback
    def _clear_queued_evaluations(self) -> None:
        """Discard every deferred runtime mutation at a lifecycle boundary."""
        self._interrupted_pending.clear()
        self._queued_rule_rechecks.clear()
        self._queued_evaluation_entities.clear()
        self._queued_evaluation_collect_occurrences = False
        self._queued_expired_alert_ids.clear()
        self._queued_public_refresh = False

    @callback
    def _begin_shutdown(self) -> None:
        """Make the runtime read-only before integrations unload their entities."""
        if self._runtime_phase is RuntimePhase.STOPPING:
            self.notification_runtime.begin_shutdown()
            return
        self._runtime_phase = RuntimePhase.STOPPING
        self._analysis.reset()
        self.notification_runtime.begin_shutdown()
        if self._periodic_check_unsubscribe is not None:
            self._periodic_check_unsubscribe()
            self._periodic_check_unsubscribe = None
        self._cancel_startup_reconciliation()
        self._cancel_all_timers()
        self._clear_rule_intervals()
        self._cancel_all_pack_rechecks()
        self._cancel_template_dependency_timers()
        self._cancel_pending_persistence_timer()
        self._cancel_live_message_flush()
        self._recovery.cancel()
        if self._coherence_schedule_unsubscribe is not None:
            self._coherence_schedule_unsubscribe()
            self._coherence_schedule_unsubscribe = None
        self._clear_sequences()
        self._clear_queued_evaluations()
        self._registry_evaluation_dirty = False
        self._pending_entity_renames.clear()
        self._pack_refresh_dirty = False

    @callback
    def _state_changed(self, event: Event) -> None:
        """Queue only sources affected by a state or entity lifecycle event."""
        if (
            not self.monitoring_enabled
            or not self._runtime_phase.can_evaluate
            or self.hass.state is not CoreState.running
        ):
            return
        entity_id = event.data.get("entity_id")
        if not entity_id or not self._is_allowed_rule_source(entity_id):
            return

        if entity_id in self._record_ids_by_entity and "new_state" in event.data:
            self._observe_pending_values(entity_id, event.data["new_state"])
        self._observe_transitions(
            entity_id, event.data.get("old_state"), event.data.get("new_state")
        )

        lifecycle = (
            event.data.get("old_state") is None or event.data.get("new_state") is None
        ) and ("old_state" in event.data or "new_state" in event.data)
        affected_entities = self._template_targets(entity_id, lifecycle=lifecycle)
        if (
            entity_id.startswith(
                ("sensor.", "binary_sensor.", "vacuum.", "lawn_mower.")
            )
            and self.config["automatic"][CATEGORY_BATTERY]["enabled"]
            and battery.affects_peers(
                entity_id, event.data.get("old_state"), event.data.get("new_state")
            )
        ):
            affected_entities.update(self._related_batteries(entity_id))
        state = event.data.get("new_state")
        if self._unavailable_threshold is not None:
            old = event.data.get("old_state")
            if lifecycle or (
                isinstance(old, State)
                and isinstance(state, State)
                and (old.state == STATE_UNAVAILABLE)
                != (state.state == STATE_UNAVAILABLE)
            ):
                affected_entities.update(self._unavailable_changes(entity_id, state))
        if source := self._track_app_sensor(entity_id, state):
            affected_entities.add(source)
            # A brief recovery can interrupt a pending delay within one batch.
            if (
                (state is None or state.state != STATE_OFF)
                and (record := self.records.get(source))
                and record.status is AlertStatus.PENDING
            ):
                self._interrupted_pending.add(source)
        if self._state_event_affects_source(event, entity_id):
            affected_entities.add(entity_id)
        self._queue_entity_evaluations(affected_entities, collect_occurrences=True)

    def _observe_pending_values(self, entity_id: str, state: State | None) -> None:
        """Remember broken comparisons even if the batch ends on a matching value."""
        if not self._runtime_running:
            return
        if entity_id.startswith(("sensor.", "binary_sensor.")):
            key = f"{CATEGORY_BATTERY}:{entity_id}"
            record = self.records.get(key)
            if (
                record
                and record.status is AlertStatus.PENDING
                and (
                    state is None
                    or battery.PACK.evaluate(
                        self.hass,
                        state,
                        self._pack_settings(CATEGORY_BATTERY, entity_id),
                    )
                    is None
                )
            ):
                self._interrupted_pending.add(key)
        for rule in self._rules_by_entity.get(entity_id, ()):
            if rule.source != "value" or not rule.duration:
                continue
            alert_id = f"rule:{rule.id}:{entity_id}"
            record = self.records.get(alert_id)
            if record is None or record.status is not AlertStatus.PENDING:
                continue
            if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                self._interrupted_pending.add(alert_id)
                continue
            found, current = rule_current_value(rule, state)
            matches = (
                current == record.details.value
                if rule.operator == "unchanged"
                else rule.matches(current)
            )
            if not found or not matches:
                self._interrupted_pending.add(alert_id)

    def _state_event_affects_source(self, event: Event, entity_id: str) -> bool:
        """Update source membership and filter the event in a single pack pass."""
        if "old_state" not in event.data or "new_state" not in event.data:
            return self._is_relevant_entity_id(entity_id)
        old_state = event.data.get("old_state")
        new_state = event.data.get("new_state")
        if (old_state is not None and not isinstance(old_state, State)) or (
            new_state is not None and not isinstance(new_state, State)
        ):
            return self._is_relevant_entity_id(entity_id)
        has_rule_or_record = (
            entity_id in self._rules_by_entity
            or entity_id in self._record_ids_by_entity
        )
        if (
            old_state is not None
            and new_state is not None
            and old_state.state == new_state.state
            and old_state.attributes == new_state.attributes
        ):
            return has_rule_or_record

        was_tracked = entity_id in self._automatic_tracked_entities
        applicable = relevant = False
        eligible = None
        for pack, config in self._applicable_pack_settings(new_state):
            applicable = True
            # Stateful execution filters must never ingest excluded cycles.
            if pack.reset_entity_handler is not None:
                eligible = self._is_eligible_automatic_source(entity_id)
                if not eligible:
                    pack.reset_entity_handler(self.hass, entity_id)
                    continue
            if pack.should_evaluate is None or pack.should_evaluate(
                self.hass, old_state, new_state, config
            ):
                relevant = True

        # A tracked sensor with an ordinary value change needs no registry checks.
        if eligible is None and (relevant or (applicable and not was_tracked)):
            eligible = self._is_eligible_automatic_source(entity_id)
        tracked = applicable and eligible is not False
        if was_tracked != tracked:
            self._set_automatic_tracking(entity_id, tracked)
            self._queued_public_refresh = True
        return has_rule_or_record or (relevant and eligible is True)

    def _queue_expiration(self, record: AlertRecord) -> None:
        """Process expiry after same-batch transitions have been evaluated."""
        self._queued_expired_alert_ids.add(record.details.id)
        self._queue_entity_evaluations(
            (record.details.entity_id,)
            if record.details.source in TRANSITION_SOURCES
            else ()
        )

    def _take_expired_alerts(self, alert_ids: Iterable[str] | None) -> set[str]:
        """Drain all expirations, or only those covered by a targeted scan."""
        if alert_ids is None:
            selected_ids = set(self._queued_expired_alert_ids)
            self._queued_expired_alert_ids.clear()
        else:
            selected_ids = set(alert_ids)
            self._queued_expired_alert_ids.difference_update(selected_ids)
        return selected_ids

    def _queue_public_refresh(self) -> None:
        """Refresh visible progress with the next batch of entity evaluations."""
        self._invalidate_public_snapshot()
        self._queued_public_refresh = True

    @callback
    def _queue_entity_evaluations(
        self,
        entity_ids: Iterable[str],
        *,
        collect_occurrences: bool = False,
        rule_recheck: str | None = None,
    ) -> None:
        """Coalesce state bursts into one evaluation task and one Store write."""
        if not self._evaluation_allowed:
            return
        for entity_id in entity_ids:
            if not entity_id or not self._is_allowed_rule_source(entity_id):
                continue
            # A real event wins over a targeted recheck in the same batch.
            if rule_recheck is None:
                self._queued_rule_rechecks.pop(entity_id, None)
            elif (
                entity_id not in self._queued_evaluation_entities
                or entity_id in self._queued_rule_rechecks
            ):
                self._queued_rule_rechecks.setdefault(entity_id, set()).add(
                    rule_recheck
                )
            self._queued_evaluation_entities.add(entity_id)
        if (
            not self._queued_evaluation_entities
            and not self._queued_public_refresh
            and not self._queued_expired_alert_ids
        ):
            return
        self._queued_evaluation_collect_occurrences |= collect_occurrences
        if self._runtime_phase is RuntimePhase.RECONCILING:
            return
        self._schedule_evaluation_flush()

    @callback
    def _schedule_evaluation_flush(self) -> None:
        """Schedule exactly one worker for the current state-change burst."""
        if self._evaluation_flush_scheduled or not self._runtime_running:
            return
        self._evaluation_flush_scheduled = True
        self.entry.async_create_task(
            self.hass,
            self._async_flush_queued_evaluations(),
            name=f"{DOMAIN} state-change batch",
            eager_start=False,
        )

    async def _async_flush_queued_evaluations(self) -> None:
        """Evaluate the latest states and persist/publish the whole batch once."""
        try:
            async with self._config_mutation_lock:
                await self._async_process_queued_evaluations()
        finally:
            self._evaluation_flush_scheduled = False
            if (
                self._queued_evaluation_entities
                or self._queued_public_refresh
                or self._queued_expired_alert_ids
            ) and self._monitoring_live:
                self._schedule_evaluation_flush()

    async def _async_apply_history_batch(
        self, batch: list[tuple[str, str, dict[str, Any]]]
    ) -> None:
        """Merge scheduled measurements into the batch under the mutation lock."""
        samples = {}
        for entity_id, key, observation in batch:
            samples[key] = observation
            self._queue_entity_evaluations(
                (entity_id,), collect_occurrences=True, rule_recheck=key
            )
        await self._async_process_queued_evaluations(samples)

    async def _async_apply_history_single(
        self, entity_id: str, key: str, sample: dict[str, Any]
    ) -> None:
        """Apply a manual recheck without draining queued state events."""
        await async_finish_non_interruptible(
            self.async_evaluate_entity(
                entity_id, _rule_rechecks={key}, _history_samples={key: sample}
            )
        )

    async def _async_process_queued_evaluations(
        self, history_samples: dict[str, dict[str, Any]] | None = None
    ) -> None:
        """Apply one queued batch while holding the mutation lock."""
        if not self._monitoring_live:
            self._clear_queued_evaluations()
            return
        entity_ids = sorted(self._queued_evaluation_entities)
        self._queued_evaluation_entities.clear()
        rechecks, self._queued_rule_rechecks = self._queued_rule_rechecks, {}
        collect_occurrences = self._queued_evaluation_collect_occurrences
        self._queued_evaluation_collect_occurrences = False
        public_refresh = self._queued_public_refresh
        self._queued_public_refresh = False
        tracked_count_before = self._tracked_count()
        occurrence_packs = (
            tuple(
                pack
                for pack in OCCURRENCE_PACKS
                if self.config["automatic"][pack.id]["enabled"]
                and self._pack_is_available(pack.id)
            )
            if collect_occurrences
            else ()
        )
        new_occurrences: list[PackOccurrence] | None = [] if occurrence_packs else None
        for index, entity_id in enumerate(entity_ids, 1):
            try:
                await self.async_evaluate_entity(
                    entity_id,
                    _new_occurrences=new_occurrences,
                    _rule_rechecks=rechecks.get(entity_id),
                    _history_samples=history_samples,
                    save=False,
                    publish=False,
                )
            except Exception:  # pragma: no cover - isolate one bad source
                _LOGGER.exception("Unable to evaluate %s", entity_id)
            if index % _EVALUATION_BATCH_SIZE == 0:
                await asyncio.sleep(0)
                if (
                    not self._runtime_running
                    or self.hass.state is not CoreState.running
                ):
                    return
        if new_occurrences:
            # Freeze once after source evaluation, before any pack adds records.
            active_alert_ids = frozenset(self.records)
            batch = tuple(
                replace(occurrence, active_alert_ids=active_alert_ids)
                for occurrence in new_occurrences
            )
            for pack in occurrence_packs:
                for generated in pack.occurrence_batch_handler(
                    self.hass,
                    batch,
                    self.config,
                    self._pack_runtime.setdefault(pack.id, {}),
                ):
                    self._apply_generated_alert(pack.id, generated)
        self._resolve_expired_alerts(dt_util.now())
        immediate_save_required = self._immediate_state_save_required
        if immediate_save_required:
            try:
                await self._async_save_state()
            except StorageWriteError:
                _LOGGER.exception("Unable to persist alert state")
                self._schedule_persistence_retry()
        if (
            immediate_save_required
            or public_refresh
            or self._tracked_count() != tracked_count_before
        ):
            self._publish_if_changed()

    @callback
    def _registry_changed(self, event: Event) -> None:
        """Coalesce registry changes and preserve references across entity renames."""
        if self._stopping:
            return
        # Effective labels also come from registries, outside stored details.
        self._invalidate_public_snapshot()
        self.notification_runtime.registry_changed()
        old_entity_id = event.data.get("old_entity_id")
        new_entity_id = event.data.get("entity_id")
        is_rename = (
            event.data.get("action") == "update"
            and isinstance(old_entity_id, str)
            and isinstance(new_entity_id, str)
            and old_entity_id != new_entity_id
        )
        if is_rename:
            entry = self._entity_registry.async_get(new_entity_id)
            self.entity_rename_history.record(
                old_entity_id,
                new_entity_id,
                getattr(entry, "id", None),
                dt_util.utcnow(),
            )
            self._pending_entity_renames[old_entity_id] = new_entity_id
        elif not self.monitoring_enabled:
            return
        # Templates can depend on registry metadata without an entity dependency.
        # Renames and broad registry events retain the complete reconciliation path.
        targets = None
        if (
            not is_rename
            and isinstance(new_entity_id, str)
            and self._runtime_running
            and not self._has_nonstatic_templates
        ):
            targets = {new_entity_id}
            if source := self._track_app_sensor(
                new_entity_id, self.hass.states.get(new_entity_id)
            ):
                targets.add(source)
            if self.config["automatic"][CATEGORY_BATTERY]["enabled"]:
                targets.update(self._related_batteries(new_entity_id))
            if self._unavailable_threshold is not None:
                targets.update(
                    self._unavailable_changes(
                        new_entity_id, self.hass.states.get(new_entity_id)
                    )
                )
        if not self._registry_evaluation_dirty:
            self._registry_evaluation_entities = targets
        elif self._registry_evaluation_entities is not None:
            if targets is None:
                self._registry_evaluation_entities = None
            else:
                self._registry_evaluation_entities.update(targets)
        self._registry_evaluation_dirty = True
        self._schedule_registry_evaluation()

    @callback
    def _schedule_registry_evaluation(self) -> None:
        """Schedule the registry worker once the runtime is authoritative."""
        if (
            not self._registry_evaluation_dirty
            or not self._runtime_running
            or self.hass.state is not CoreState.running
            or self._unloading
        ):
            return
        if self._registry_evaluation_scheduled:
            return
        self._registry_evaluation_scheduled = True
        self.entry.async_create_task(
            self.hass,
            self._async_flush_registry_evaluation(),
            name=f"{DOMAIN} registry batch",
        )

    def _apply_pending_entity_renames(self) -> bool:
        """Migrate configured references and live records after entity renames."""
        if not self._pending_entity_renames:
            return False
        renames = dict(self._pending_entity_renames)
        self._pending_entity_renames.clear()

        def final_target(entity_id: str) -> str:
            seen: set[str] = set()
            while entity_id in renames and entity_id not in seen:
                seen.add(entity_id)
                entity_id = renames[entity_id]
            return entity_id

        reconciliation_transaction = self._startup_reconciliation_transaction
        durable_alert_ids = (
            set(self.storage.effective_durable_alert_ids)
            if reconciliation_transaction is None
            else None
        )
        durable_identity_changed = False
        changed = False
        for old_entity_id in tuple(renames):
            new_entity_id = final_target(old_entity_id)
            if old_entity_id == new_entity_id:
                continue

            for raw_rule in self.config.get("rules", []):
                entity_ids = raw_rule.get("entity_ids")
                if not isinstance(entity_ids, list) or old_entity_id not in entity_ids:
                    continue
                raw_rule["entity_ids"] = list(
                    dict.fromkeys(
                        new_entity_id if item == old_entity_id else item
                        for item in entity_ids
                    )
                )
                changed = True

            for pack_config in self.config["automatic"].values():
                for scope in (
                    pack_config,
                    *pack_config.get("source_packs", {}).values(),
                ):
                    overrides = scope.get("entity_overrides", {})
                    if old_entity_id in overrides:
                        if (
                            new_entity_id in overrides
                            and overrides[new_entity_id] != overrides[old_entity_id]
                        ):
                            _LOGGER.warning(
                                "Retaining conflicting monitoring exceptions for %s "
                                "and %s after entity rename",
                                old_entity_id,
                                new_entity_id,
                            )
                            continue
                        overrides[new_entity_id] = overrides.pop(old_entity_id)
                        changed = True

            changed |= self._rename_flapping_sources(old_entity_id, new_entity_id)

            retained_renamed_rules: set[str] = set()
            for alert_id in tuple(self._record_ids_by_entity.get(old_entity_id, ())):
                if alert_id == COHERENCE_ALERT_ID:
                    continue
                original_origin = (
                    reconciliation_transaction.live_origin(alert_id)
                    if reconciliation_transaction is not None
                    else None
                )
                was_unverified = alert_id in self._unverified_restored_alert_ids
                original_record = self._pop_record(alert_id)
                if original_record is None:
                    continue
                self._cancel_timer(alert_id)
                if alert_id.endswith(f":{old_entity_id}"):
                    new_alert_id = f"{alert_id[: -len(old_entity_id)]}{new_entity_id}"
                elif (
                    original_record.details.type == "rule"
                    and original_record.details.rule_id
                ):
                    new_alert_id = (
                        f"rule:{original_record.details.rule_id}:{new_entity_id}"
                    )
                else:
                    new_alert_id = f"{original_record.details.type}:{new_entity_id}"
                original_was_durable = (
                    durable_alert_ids is not None and alert_id in durable_alert_ids
                )
                existing_was_durable = (
                    durable_alert_ids is not None and new_alert_id in durable_alert_ids
                )
                existing_origin = (
                    reconciliation_transaction.live_origin(new_alert_id)
                    if reconciliation_transaction is not None
                    else None
                )
                existing_was_unverified = (
                    new_alert_id in self._unverified_restored_alert_ids
                )
                existing_record = self._pop_record(new_alert_id)
                if existing_record is not None:
                    self._cancel_timer(new_alert_id)
                if existing_record is None:
                    record, retained_origin = original_record, original_origin
                elif reconciliation_transaction is not None:
                    record, retained_origin = (
                        reconciliation_transaction.preferred_collision_record(
                            (
                                (original_record, original_origin),
                                (existing_record, existing_origin),
                            )
                        )
                    )
                else:
                    record, _retained_id = select_alert_collision(
                        (
                            (original_record, alert_id),
                            (existing_record, new_alert_id),
                        )
                    )
                    retained_origin = None
                if durable_alert_ids is not None:
                    durable_alert_ids.discard(alert_id)
                    durable_alert_ids.discard(new_alert_id)
                    retained_was_durable = (
                        original_was_durable
                        if record is original_record
                        else existing_was_durable
                    )
                    if retained_was_durable:
                        durable_alert_ids.add(new_alert_id)
                    durable_identity_changed = True
                if record is original_record and record.details.rule_id is not None:
                    retained_renamed_rules.add(record.details.rule_id)
                record.details.entity_id = new_entity_id
                record.details.id = new_alert_id
                self._set_record(record)
                if reconciliation_transaction is not None:
                    reconciliation_transaction.record_stored(
                        new_alert_id,
                        retained_origin,
                    )
                retained_was_unverified = (
                    was_unverified
                    if record is original_record
                    else existing_was_unverified
                )
                if retained_was_unverified:
                    self._unverified_restored_alert_ids.add(new_alert_id)
                changed = True

            for rule in self._rules_by_entity.get(old_entity_id, ()):
                old_key = self._variation_key(rule, old_entity_id)
                baseline = self._variation_baselines.pop(old_key, None)
                if baseline is None:
                    continue
                new_key = self._variation_key(rule, new_entity_id)
                # Keep the baseline belonging to the retained occurrence. With
                # no live collision winner, preserve an existing target window.
                if (
                    new_key not in self._variation_baselines
                    or rule.id in retained_renamed_rules
                ):
                    self._variation_baselines[new_key] = baseline
                self._variation_baselines_dirty = True
                changed = True

            if old_entity_id in self._queued_evaluation_entities:
                self._queued_evaluation_entities.discard(old_entity_id)
                self._queued_evaluation_entities.add(new_entity_id)

        if changed:
            self._rebuild_rule_index()
            self._refresh_tracking()
            self._cancel_all_timers()
            self._reschedule_record_timers()
        if reconciliation_transaction is not None:
            reconciliation_transaction.record_entity_renames(renames)
        elif durable_identity_changed and durable_alert_ids is not None:
            self.storage.stage_durable_alert_ids(durable_alert_ids)
        return changed

    def _rename_flapping_sources(self, old_entity_id: str, new_entity_id: str) -> bool:
        """Move indexed source evidence without combining different entity windows."""
        return flapping.rename_sources(
            self._pack_runtime.get(CATEGORY_FLAPPING, {}),
            old_entity_id,
            new_entity_id,
            PACKS_BY_ID,
            (rule.id for rule in self._rules_by_entity.get(old_entity_id, ())),
        )

    async def _async_flush_registry_evaluation(self) -> None:
        """Apply renames and run one durable scan for each registry burst."""
        async with self._config_mutation_lock:
            processed_registry_change = False
            try:
                while (
                    self._registry_evaluation_dirty
                    and self._runtime_running
                    and self.hass.state is CoreState.running
                ):
                    targets = self._registry_evaluation_entities
                    self._registry_evaluation_entities = None
                    self._registry_evaluation_dirty = False
                    processed_registry_change = True
                    renamed = self._apply_pending_entity_renames()
                    # Registry bursts already use a bounded/coalesced worker. No
                    # flapping memory scans are added to ordinary state events.
                    self._reconcile_flapping_settings()
                    evaluated = False
                    if self.monitoring_enabled:
                        if targets is None or renamed:
                            evaluated = await self.async_evaluate_all(
                                save=False, publish=False
                            )
                        else:
                            self._refresh_custom_tracking()
                            for index, entity_id in enumerate(targets, 1):
                                evaluated |= await self.async_evaluate_entity(
                                    entity_id, save=False, publish=False
                                )
                                if index % _EVALUATION_BATCH_SIZE == 0:
                                    await asyncio.sleep(0)
                    if renamed or evaluated:
                        await self._async_save_state()
                    if self.monitoring_enabled and self._runtime_running:
                        self._publish_if_changed()
                if (
                    processed_registry_change
                    and self._runtime_running
                    and self.hass.state is CoreState.running
                ):
                    await self._async_refresh_notification_runtime()
            finally:
                self._registry_evaluation_scheduled = False
                if (
                    self._registry_evaluation_dirty
                    and self._runtime_running
                    and self.hass.state is CoreState.running
                ):
                    self._schedule_registry_evaluation()

    def _track_app_sensor(self, entity_id: str, state: State | None) -> str | None:
        if not entity_id.startswith("binary_sensor."):
            return None
        config = self.config["automatic"][system_health.PACK_ID]
        if not config["enabled"] or not config["monitor_stopped_apps"]:
            return None
        return self._health.track_app_sensor(entity_id, state)

    def _health_enabled(self, source: str) -> bool:
        pack_id = (
            source.partition(":")[0]
            if source.startswith(VIRTUAL_PREFIXES)
            else execution_errors.PACK_ID
        )
        return self.config["automatic"][pack_id]["enabled"]

    @callback
    def _health_changed(self, source: str) -> None:
        """Queue just the affected source, including sources without HA states."""
        if not (
            self.monitoring_enabled
            and self._runtime_phase.can_evaluate
            and self._health_enabled(source)
        ):
            return
        if source in (system_health.RESTART, system_health.REBOOT):
            if (
                (record := self.records.get(source))
                and record.status is AlertStatus.PENDING
                and not self._health.restart_requested(source)
            ):
                self._interrupted_pending.add(source)
        elif not source.startswith(VIRTUAL_PREFIXES):
            key = f"{execution_errors.PACK_ID}:{source}"
            if (
                (record := self.records.get(key))
                and record.status is AlertStatus.PENDING
                and record.details.condition_key == execution_errors.LOAD_ERROR
                and not self._health.issue(source)
            ):
                self._interrupted_pending.add(key)
        self._queue_entity_evaluations((source,))

    @callback
    def _config_entry_changed(
        self, change: ConfigEntryChange, changed_entry: ConfigEntry
    ) -> None:
        """Route config-entry changes and HA state notifications by entry ID."""
        if self._runtime_phase is RuntimePhase.STOPPING:
            return
        if (
            self.monitoring_enabled
            and self.config["automatic"][integration_errors.PACK_ID]["enabled"]
            and self._runtime_phase.can_evaluate
        ):
            key = integration_errors.PREFIX + changed_entry.entry_id
            record = self.records.get(key)
            failure = integration_errors.failing(changed_entry) or (
                integration_errors.eligible(changed_entry)
                and self._health.issue(key) is not None
            )
            if record or failure:
                if (
                    record
                    and record.status is AlertStatus.PENDING
                    and not failure
                    and (
                        change is ConfigEntryChange.REMOVED
                        or not integration_errors.eligible(changed_entry)
                        or changed_entry.state not in integration_errors.TRANSIENT
                    )
                ):
                    self._interrupted_pending.add(key)
                self._queue_entity_evaluations((key,), collect_occurrences=True)
        if changed_entry.domain not in self._pack_prerequisite_domains():
            return
        self._refresh_pack_entry_listeners()
        self._schedule_pack_availability_refresh()

    @callback
    def _pack_entry_state_changed(self) -> None:
        """Re-evaluate packs when a prerequisite entry loads or unloads."""
        self._schedule_pack_availability_refresh()

    @callback
    def _schedule_pack_availability_refresh(self) -> None:
        """Coalesce repeated config-entry state transitions."""
        if self._stopping:
            return
        self._pack_refresh_dirty = True
        if not self._runtime_running or self.hass.state is not CoreState.running:
            return
        if self._pack_refresh_scheduled:
            return
        self._pack_refresh_scheduled = True
        self.entry.async_create_task(
            self.hass,
            self._async_flush_pack_availability_refresh(),
            name=f"{DOMAIN} pack-availability batch",
        )

    async def _async_flush_pack_availability_refresh(self) -> None:
        """Refresh pack availability once per config-entry burst."""
        try:
            while (
                self._pack_refresh_dirty
                and self._runtime_running
                and self.hass.state is CoreState.running
            ):
                self._pack_refresh_dirty = False
                await self.async_refresh_pack_availability()
        finally:
            self._pack_refresh_scheduled = False
            if (
                self._pack_refresh_dirty
                and self._runtime_running
                and self.hass.state is CoreState.running
            ):
                self._schedule_pack_availability_refresh()

    async def async_refresh_pack_availability(self) -> bool:
        """Apply a changed availability snapshot and clean affected records."""
        async with self._config_mutation_lock:
            if not self._runtime_running or self.hass.state is not CoreState.running:
                return False
            if not self._replace_pack_availability_snapshot():
                return False
            if self.monitoring_enabled:
                await self.async_evaluate_all()
            return True

    def _replace_pack_availability_snapshot(self) -> bool:
        """Refresh prerequisite listeners and replace a changed pack snapshot."""
        self._refresh_pack_entry_listeners()
        availability = self._current_pack_availability()
        if availability == self._pack_availability:
            return False
        self._pack_availability = availability
        return True

    def _pack_prerequisite_domains(self) -> set[str]:
        """Return every integration domain used as a pack prerequisite."""
        return {domain for pack in PACKS for domain in pack.prerequisites}

    def _refresh_pack_entry_listeners(self) -> None:
        """Subscribe to state changes of current prerequisite config entries."""
        current_entries = {
            entry.entry_id: entry
            for domain in self._pack_prerequisite_domains()
            for entry in self.hass.config_entries.async_entries(domain)
        }
        for entry_id in self._pack_entry_unsubscribers.keys() - current_entries.keys():
            self._pack_entry_unsubscribers.pop(entry_id)()
        for entry_id, config_entry in current_entries.items():
            if entry_id not in self._pack_entry_unsubscribers:
                self._pack_entry_unsubscribers[entry_id] = (
                    config_entry.async_on_state_change(self._pack_entry_state_changed)
                )

    def _current_pack_availability(self) -> dict[str, bool]:
        """Return current availability keyed by stable pack id."""
        return {pack.id: pack.available(self.hass) for pack in PACKS}

    def _pack_is_available(self, pack_id: str) -> bool:
        """Read the cached availability used by the state-change hot path."""
        return self._pack_availability.get(pack_id, False)

    def _periodic_check_ready(self) -> bool:
        return self._monitoring_live and not self.recovery_active

    def _entity_lifecycle_snapshot(self, entity_id: str) -> dict[str, tuple]:
        """Compare episodes without counting message/metadata refreshes as repairs."""
        return {
            alert_id: (record.status, record.detected_at, record.active_since)
            for alert_id in self._record_ids_by_entity.get(entity_id, ())
            if (record := self.records.get(alert_id)) is not None
        }

    async def _async_periodic_check(self, _now: datetime) -> None:
        """Reconcile indexed sources, never reconstructing unobserved edges."""
        if self._periodic_check_running or not self._periodic_check_ready():
            return
        self._periodic_check_running = True
        try:
            async with self._config_mutation_lock:
                if not self._periodic_check_ready():
                    return
                # Real events retain their occurrence semantics and take precedence.
                await self._async_process_queued_evaluations()
                entity_ids = sorted(self._evaluation_entity_ids())
            recovered = 0
            for offset in range(0, len(entity_ids), _EVALUATION_BATCH_SIZE):
                async with self._config_mutation_lock:
                    if not self._periodic_check_ready():
                        break
                    batch_recovered = 0
                    for entity_id in entity_ids[
                        offset : offset + _EVALUATION_BATCH_SIZE
                    ]:
                        if not self._periodic_check_ready():
                            break
                        # Read current indexes/config after each lock admission:
                        # a rule or source may have disappeared between batches.
                        if (
                            entity_id not in self._automatic_tracked_entities
                            and entity_id not in self._rules_by_entity
                            and entity_id not in self._record_ids_by_entity
                        ):
                            continue
                        # Real events retain flapping/execution evidence and
                        # belong to the normal worker, not this safety check.
                        if entity_id in self._queued_evaluation_entities:
                            continue
                        before = self._entity_lifecycle_snapshot(entity_id)
                        changed = self._reconcile_sequence_timers(entity_id)
                        await self.async_evaluate_entity(
                            entity_id,
                            save=False,
                            publish=False,
                            reconciliation=True,
                        )
                        records = tuple(
                            self.records[alert_id]
                            for alert_id in self._record_ids_by_entity.get(
                                entity_id, ()
                            )
                        )
                        now = dt_util.now()
                        self._resolve_expired_alerts(
                            now,
                            alert_ids=(
                                record.details.id
                                for record in records
                                if record.expires_at is not None
                                and record.expires_at.astimezone(UTC)
                                <= now.astimezone(UTC)
                            ),
                        )
                        for record in records:
                            if record.details.id in self.records:
                                self._ensure_record_timer(record)
                        if changed or before != self._entity_lifecycle_snapshot(
                            entity_id
                        ):
                            batch_recovered += 1
                            self.statistics.record_recovery()
                    # Commit completed repairs before another mutation can take
                    # a snapshot or the next batch can be interrupted.
                    save_required = self._immediate_state_save_required
                    if save_required:
                        await self._async_save_state()
                    if batch_recovered or save_required:
                        self._publish_if_changed()
                    recovered += batch_recovered
                await asyncio.sleep(0)
            if recovered:
                _LOGGER.debug("Periodic check reconciled %s entities", recovered)
        finally:
            self._periodic_check_running = False

    async def async_evaluate_all(
        self,
        *,
        save: bool = True,
        publish: bool = True,
        emit_events: bool = True,
        archive_resolutions: bool = True,
    ) -> bool:
        """Evaluate all current and persisted relevant entities."""
        if not self._evaluation_allowed:
            return False
        self._reset_tracking()
        for index, state in enumerate(self.hass.states.async_all(), 1):
            # Read the current state after each yield, including removals.
            self._index_state(state.entity_id, self.hass.states.get(state.entity_id))
            if index % _EVALUATION_BATCH_SIZE == 0:
                await asyncio.sleep(0)
                if self._unloading or not self._runtime_phase.can_evaluate:
                    return False
        entity_ids = self._evaluation_entity_ids()
        entity_ids.update(
            key for key in self._health.sources() if self._health_enabled(key)
        )
        if not self._health_enabled(backups.AUTOMATIC):
            self._cancel_pack_recheck(backups.PACK_ID, backups.AUTOMATIC)
        if self.config["automatic"][integration_errors.PACK_ID]["enabled"]:
            entity_ids.update(integration_errors.failure_sources(self.hass))
        if self.config.get("coherence_alert_enabled"):
            entity_ids.add(COHERENCE_ENTITY_ID)
        if self._startup_reconciliation_transaction is not None:
            entity_ids.update(self._startup_reconciliation_transaction.entity_ids)
        persisted_changed = False
        for index, entity_id in enumerate(entity_ids, 1):
            persisted_changed |= await self.async_evaluate_entity(
                entity_id,
                save=False,
                publish=False,
                emit_events=emit_events,
                archive_resolutions=archive_resolutions,
            )
            if index % _EVALUATION_BATCH_SIZE == 0:
                await asyncio.sleep(0)
                if self._unloading or not self._runtime_phase.can_evaluate:
                    return persisted_changed
        for record in self.records.values():
            if record.expires_at is not None or record.acknowledged_until is not None:
                self._ensure_record_timer(record)
        immediate_save_required = self._immediate_state_save_required
        if save and immediate_save_required:
            await self._async_save_state()
        if publish and (not persisted_changed or immediate_save_required):
            self._publish_if_changed()
        return persisted_changed

    def _apply_analysis_candidates(
        self,
        entity_id: str,
        state: State | None,
        existing_ids: set[str],
        candidates: dict[str, tuple[AlertDetails, int]],
        samples: dict[str, dict[str, Any]] | None,
    ) -> None:
        """Only a successful new measurement may resolve a historical alert."""
        for rule in self._rules_by_entity.get(entity_id, ()):
            if rule.source not in HISTORY_SOURCES:
                continue
            key = f"rule:{rule.id}:{entity_id}"
            sample = samples.get(key) if samples else None
            if sample is None or state is None or not self._is_base_eligible(entity_id):
                existing_ids.discard(key)
            elif sample["match"]:
                candidates[key] = (self._analysis_details(rule, state, sample), 0)

    def _analysis_details(
        self, rule: Rule, state: State, sample: dict[str, Any]
    ) -> AlertDetails:
        key, params = self._analysis.condition(rule, state, sample)
        value = sample["value"]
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
        details.unit = params["unit"] or None
        return details

    async def async_evaluate_entity(
        self,
        entity_id: str,
        *,
        save: bool = True,
        publish: bool = True,
        emit_events: bool = True,
        archive_resolutions: bool = True,
        _new_occurrences: list[PackOccurrence] | None = None,
        _rule_rechecks: set[str] | None = None,
        _history_samples: dict[str, dict[str, Any]] | None = None,
        reconciliation: bool = False,
    ) -> bool:
        """Evaluate every automatic category and rule for one entity."""
        if not self._evaluation_allowed:
            return False
        restored_injected = self._inject_restored_entity_for_reconciliation(entity_id)
        now = dt_util.now()
        virtual = entity_id.startswith(VIRTUAL_PREFIXES)
        state = None if virtual else self.hass.states.get(entity_id)
        self._update_automatic_tracking_for_entity(entity_id, state)
        persisted_changed = restored_injected
        immediate_changed = restored_injected
        if _rule_rechecks is None:
            if state is not None and state.state not in (
                STATE_UNAVAILABLE,
                STATE_UNKNOWN,
            ):
                inactivity_changed = self._reset_inactivity_records_after_update(
                    state,
                    now,
                    emit_events=emit_events,
                    archive_resolutions=archive_resolutions,
                )
                persisted_changed |= inactivity_changed
                immediate_changed |= inactivity_changed
            elif self._variation_baselines and self._is_base_eligible(entity_id):
                for rule in self._rules_by_entity.get(entity_id, ()):
                    if rule.source in VARIATION_SOURCES:
                        self._check_variation_gate_during_gap(rule, entity_id, state)
            transition_changed = self._evaluate_transitions(
                entity_id,
                now,
                emit_events=emit_events,
                new_occurrences=_new_occurrences,
            )
            persisted_changed |= transition_changed
            immediate_changed |= transition_changed
        existing_ids = set(self._record_ids_by_entity.get(entity_id, ()))
        if _rule_rechecks is not None:
            # Sibling alerts retain their own lifecycle and confirmation timers.
            existing_ids.intersection_update(_rule_rechecks)
        # Apply interruptions under the mutation lock, before reusing prior details.
        if self._interrupted_pending:
            for alert_id in existing_ids & self._interrupted_pending:
                self._interrupted_pending.discard(alert_id)
                if self.records[alert_id].status is AlertStatus.PENDING:
                    self._pop_record(alert_id)
                    self._cancel_timer(alert_id)
                    existing_ids.remove(alert_id)
                    persisted_changed = immediate_changed = True
        candidates, indeterminate_candidate_ids = (
            self._build_candidates(
                state, reconciliation=reconciliation, rule_rechecks=_rule_rechecks
            )
            if state is not None
            else ({}, set())
        )
        load_key = None
        if virtual:
            self._add_health_candidate(entity_id, candidates, now)
        elif _rule_rechecks is None and entity_id.startswith(
            ("automation.", "script.")
        ):
            load_key = self._apply_load_error(entity_id, state, candidates)
            if load_key:
                indeterminate_candidate_ids.discard(load_key)
        if existing_ids or _history_samples:
            self._apply_analysis_candidates(
                entity_id, state, existing_ids, candidates, _history_samples
            )
        coherence_preserved = self._add_coherence_candidate(entity_id, candidates)
        preserved_ids = self._preserved_record_ids_for_observation(
            entity_id,
            state,
            existing_ids,
            candidates.keys() - indeterminate_candidate_ids,
            indeterminate_candidate_ids,
        )
        preserved_ids = {
            alert_id
            for alert_id in preserved_ids
            if self._record_monitoring_enabled(self.records[alert_id])
        }
        # Registry issues can be resolved even when no HA state exists.
        if virtual:
            preserved_ids.discard(entity_id)
        if load_key:
            preserved_ids.discard(load_key)
        preserved_ids.discard(COHERENCE_ALERT_ID)
        preserved_ids.update(coherence_preserved)
        persisted_changed |= self._variation_baselines_dirty
        immediate_changed |= self._variation_baselines_dirty
        collect_occurrences = _new_occurrences is not None and not virtual

        for alert_id, (details, delay) in candidates.items():
            record = self.records.get(alert_id)
            previous_status = record.status if record is not None else None
            if record is None:
                detected_at = (
                    self._inactivity_detected_at(details.rule_id, state, now)
                    if not reconciliation
                    and (
                        details.source == "unchanged" or details.operator == "unchanged"
                    )
                    else now
                )
                record = AlertRecord.pending(details, delay, detected_at)
                record.visible_at = calculate_due_at(
                    detected_at,
                    min(self.config["pending_display_delay"], delay),
                )
                self._set_record(record)
                persisted_changed = True
                immediate_changed = True
                if (
                    collect_occurrences
                    and details.condition_key != execution_errors.LOAD_ERROR
                ):
                    _new_occurrences.append(
                        PackOccurrence(
                            source=details,
                            occurred_at=now,
                        )
                    )
            else:
                record_changed, record_immediate_changed = self._update_existing_record(
                    record, details, delay, now
                )
                persisted_changed |= record_changed
                immediate_changed |= record_immediate_changed

            became_active = self._advance_record(record, now)
            if emit_events:
                self._count_pending_transition(record, previous_status)
            self._finalize_record_timer(record, became_active, emit_events)
            persisted_changed |= became_active
            immediate_changed |= became_active

        for alert_id in preserved_ids - candidates.keys():
            record = self.records.get(alert_id)
            if record is None:
                continue
            became_active = self._advance_record(record, now)
            self._finalize_record_timer(record, became_active, emit_events)
            persisted_changed |= became_active
            immediate_changed |= became_active

        removed = self._remove_missing_candidates(
            existing_ids - candidates.keys() - preserved_ids,
            now,
            emit_events=emit_events,
            archive_resolutions=archive_resolutions,
        )
        persisted_changed |= removed
        immediate_changed |= removed
        if immediate_changed:
            self._immediate_state_save_required = True
        state_save_required = self._immediate_state_save_required
        if save and state_save_required:
            await self._async_save_state()
        if publish and (
            not persisted_changed or immediate_changed or state_save_required
        ):
            self._publish_if_changed()
        return persisted_changed

    def _finalize_record_timer(
        self, record: AlertRecord, became_active: bool, emit_events: bool
    ) -> None:
        """Schedule the next deadline or announce an activation after advancement."""
        alert_id = record.details.id
        if became_active:
            self._cancel_timer(alert_id)
            if emit_events:
                self._fire_started(record)
        elif (
            record.status is AlertStatus.PENDING
            or record.acknowledged_until is not None
        ):
            self._ensure_record_timer(record)

    def _update_existing_record(
        self, record: AlertRecord, details: AlertDetails, delay: int, now: datetime
    ) -> tuple[bool, bool]:
        """Update details/delay; return (persisted_changed, immediate_changed).

        Live-message-only edits keep their deferred flush. Delay edits can move
        an active occurrence back to pending before the caller advances it.
        """
        alert_id = record.details.id
        persisted_changed = False
        immediate_changed = False
        if alert_id != COHERENCE_ALERT_ID:
            details.value = record.details.value
        if record.details != details:
            live_message_only = self._is_live_message_only_change(record, details)
            record.details = details
            self._invalidate_public_snapshot()
            persisted_changed = True
            if live_message_only:
                self._schedule_live_message_flush()
            else:
                immediate_changed = True
        if record.delay != delay and (
            record.status is AlertStatus.PENDING
            or record.details.type not in PACKS_BY_ID
        ):
            pending_was_visible = self._pending_is_visible(record, now)
            record.delay = delay
            self._invalidate_public_snapshot()
            record.due_at = calculate_due_at(
                record.detected_at, delay + record.paused_seconds
            )
            self._cancel_timer(alert_id)
            if record.status is AlertStatus.ACTIVE and now.astimezone(
                UTC
            ) < record.due_at.astimezone(UTC):
                record.status = AlertStatus.PENDING
                record.active_since = None
                record.visible_at = record.detected_at
                if record.acknowledged:
                    record.record_acknowledgement(False, now, None)
                record.clear_acknowledgement()
            elif not pending_was_visible:
                self._recalculate_hidden_pending_visibility(record, now)
            persisted_changed = True
            immediate_changed = True

        return persisted_changed, immediate_changed

    def _remove_missing_candidates(
        self,
        missing_candidate_ids: set[str],
        now: datetime,
        *,
        emit_events: bool,
        archive_resolutions: bool,
    ) -> bool:
        """Remove unmatched occurrences, preserving transitions and deadlines.

        Pending removals stay out of history; administrative removals suppress
        resolution events. Any removal requires an immediate durable write.
        """
        changed = False
        for alert_id in missing_candidate_ids:
            if self._preserve_transition_record(alert_id):
                continue
            record = self.records.get(alert_id)
            if (
                record is not None
                and record.expires_at is not None
                and self._record_monitoring_enabled(record)
            ):
                continue
            record = self._pop_record(alert_id)
            if record is None:
                continue
            self._cancel_timer(alert_id)
            changed = True
            if alert_id == COHERENCE_ALERT_ID and not self.config.get(
                "coherence_alert_enabled"
            ):
                continue
            self._record_resolution(
                record,
                now,
                monitoring_enabled=self._record_monitoring_enabled(record),
                archive=archive_resolutions,
                emit_events=emit_events,
            )
        return changed

    def _load_error_monitored(self, entity_id: str) -> bool:
        """Core marks invalid automations and scripts unavailable as well."""
        return (
            self._health.has_issue(entity_id)
            and execution_errors.supports_entity(entity_id)
            and self._pack_settings(execution_errors.PACK_ID, entity_id)["enabled"]
            and self._is_eligible_automatic_source(entity_id)
        )

    def _apply_load_error(
        self,
        entity_id: str,
        state: State | None,
        candidates: dict[str, tuple[AlertDetails, int]],
    ) -> str | None:
        """An explicit validation issue takes precedence over past executions."""
        key = f"{execution_errors.PACK_ID}:{entity_id}"
        issue = None
        if self._load_error_monitored(entity_id):
            candidates.pop(f"{CATEGORY_UNAVAILABLE}:{entity_id}", None)
            issue = self._health.issue(entity_id)
        if issue is None:
            previous = self.records.get(key)
            if (
                not previous
                or previous.details.condition_key != execution_errors.LOAD_ERROR
            ):
                return None
            # A neutral trace observation may have copied the old load error.
            if (
                key in candidates
                and candidates[key][0].condition_key == execution_errors.LOAD_ERROR
            ):
                del candidates[key]
            return key
        config = self._pack_settings(execution_errors.PACK_ID, entity_id)
        self._cancel_pack_recheck(execution_errors.PACK_ID, entity_id)
        # Discard incomplete runs from before the failed reload.
        if reset := PACKS_BY_ID[execution_errors.PACK_ID].reset_entity_handler:
            reset(self.hass, entity_id)
        message = self._localized_pack_condition(execution_errors.LOAD_ERROR, {})
        if state is not None:
            details = self._details(
                state,
                key,
                execution_errors.PACK_ID,
                message,
                value=message,
                condition_key=execution_errors.LOAD_ERROR,
                message=message,
            )
        else:
            details = AlertDetails(
                id=key,
                type=execution_errors.PACK_ID,
                entity_id=entity_id,
                name=(issue.translation_placeholders or {}).get("name") or entity_id,
                integration=issue.domain,
                value=message,
                condition=message,
                condition_key=execution_errors.LOAD_ERROR,
                message=message,
            )
        candidates[key] = details, config["delay"]
        return key

    def _app_monitored(
        self, config: dict[str, Any], sensor: str | None, *, stopped: bool
    ) -> bool:
        """Respect exclusions for both signals, even with stop detection off."""
        if sensor and (
            sensor in config["entity_overrides"]
            or not self._is_automatic_eligible(sensor)
        ):
            return False
        return not stopped or bool(
            config["monitor_stopped_apps"] and sensor and self._is_base_eligible(sensor)
        )

    def _add_health_candidate(
        self, key: str, candidates: dict[str, tuple[AlertDetails, int]], now: datetime
    ) -> None:
        """Use the shared lifecycle for entry, backup and system faults."""
        pack_id, _, source = key.partition(":")
        config = self.config["automatic"][pack_id]
        if pack_id == backups.PACK_ID:
            self._cancel_pack_recheck(pack_id, key)
        if not config["enabled"]:
            return
        issue = self._health.issue(key)
        delay = 0
        if pack_id == integration_errors.PACK_ID:
            entry = self.hass.config_entries.async_get_entry(source)
            if (
                not integration_errors.eligible(entry)
                or source in config["excluded_entries"]
            ):
                return
            name, domain, value = (
                entry.title or entry.domain,
                entry.domain,
                entry.state.value,
            )
            if issue:
                condition_key = "automatic.integration_reauth"
                value = "reauth"
            elif entry.state in integration_errors.TRANSIENT:
                if record := self.records.get(key):
                    candidates[key] = record.details, record.delay
                return
            elif integration_errors.failing(entry):
                condition_key, delay = integration_errors.failure(entry, config)
            else:
                return
        elif pack_id == backups.PACK_ID:
            if self._health.ignored(key):
                return
            result = backups.check(key, self._health.backup_manager, issue, config, now)
            if isinstance(result, PackRecheck):
                self._schedule_pack_recheck(pack_id, key, result.delay)
                return
            if isinstance(result, PackNeutral):
                if (
                    record := self.records.get(key)
                ) and record.details.condition_key in (
                    "automatic.backup_overdue",
                    "automatic.backup_local_only",
                ):
                    candidates[key] = record.details, record.delay
                return
            if result is None:
                return
            name = self._localized_pack_condition("automatic.backup_name", {})
            domain, condition_key = "backup", result.condition_key
            value = condition_key.removeprefix("automatic.")
        elif key.startswith(system_health.APP_PREFIX):
            entity_id = self._health.app_sensor(key)
            if self._health.ignored(key) or not self._app_monitored(
                config, entity_id, stopped=issue is None
            ):
                return
            state = self.hass.states.get(entity_id) if entity_id else None
            result = system_health.app_condition(issue, state, config)
            if result is None:
                return
            if isinstance(result, PackNeutral):
                # An uncertain state cannot start or complete a pending delay.
                record = self.records.get(key)
                if record and record.status is AlertStatus.ACTIVE:
                    candidates[key] = record.details, record.delay
                return
            condition_key, delay = result
            domain = "hassio"
            value = condition_key.removeprefix("automatic.system_")
            if entity_id:
                entry = self._entity_registry.async_get(entity_id)
                device = (
                    self._device_registry.async_get(entry.device_id)
                    if entry and entry.device_id
                    else None
                )
                name = (
                    device and (device.name_by_user or device.name)
                ) or entity_display_name(self.hass, entity_id, state=state)
            else:
                fields = issue.translation_placeholders or {}
                name = (
                    fields.get("addon")
                    or fields.get("reference")
                    or self._localized_pack_condition("automatic.system_name", {})
                )
        else:
            if key in (system_health.RESTART, system_health.REBOOT):
                if not self._health.restart_requested(key):
                    return
            elif issue is None:
                return
            condition_key, delay = system_health.condition(key, config)
            name = self._localized_pack_condition("automatic.system_name", {})
            domain = issue.domain if issue else "homeassistant"
            value = source.partition(":")[0]
        message = self._localized_pack_condition(condition_key, {})
        candidates[key] = (
            AlertDetails(
                id=key,
                type=pack_id,
                entity_id=key,
                name=name,
                integration=domain,
                value=value,
                condition=message,
                condition_key=condition_key,
                message=message,
                labels=list(config["label_ids"]),
            ),
            delay,
        )

    def _add_coherence_candidate(
        self, entity_id: str, candidates: dict[str, tuple[AlertDetails, int]]
    ) -> set[str]:
        """Feed one aggregate source into the shared lifecycle, even without a state."""
        if entity_id != COHERENCE_ENTITY_ID or not self.config.get(
            "coherence_alert_enabled"
        ):
            return set()
        observation = report_observation(self.hass.data.get(DATA_COHERENCE_RESULT))
        if observation is None or (observation[0] == 0 and not observation[1]):
            return {COHERENCE_ALERT_ID} & self.records.keys()
        count, _complete = observation
        if count:
            message = self._localized_pack_condition(
                "coherence.issues", {"count": count}
            )
            name = self._localized_pack_condition("coherence.name", {})
            candidates[COHERENCE_ALERT_ID] = (alert_details(count, message, name), 0)
        return set()

    def _inject_restored_entity_for_reconciliation(self, entity_id: str) -> bool:
        """Revive missing restored identities without replacing live records."""
        transaction = self._startup_reconciliation_transaction
        if self._runtime_phase is not RuntimePhase.RECONCILING or transaction is None:
            return False
        injected = False
        for alert_id, (original_id, record) in transaction.records_for_entity(
            entity_id
        ).items():
            existing = self.records.get(alert_id)
            existing_origin = transaction.live_origin(alert_id)
            if existing is not None and existing_origin is None:
                # A genuinely new occurrence owns this stable id now.
                continue
            if (
                existing is not None
                and existing_origin == original_id
                and existing == record
            ):
                continue
            if existing is not None:
                self._pop_record(alert_id)
                self._cancel_timer(alert_id)
            self._set_record(record)
            transaction.record_stored(alert_id, original_id)
            injected = True
        return injected

    def _preserved_record_ids_for_observation(
        self,
        entity_id: str,
        state: State | None,
        existing_ids: set[str],
        confirmed_candidate_ids: Iterable[str],
        indeterminate_candidate_ids: set[str],
    ) -> set[str]:
        """Protect restored alerts until their source becomes authoritative."""
        transaction = self._startup_reconciliation_transaction
        if transaction is not None:
            restored_ids = (
                existing_ids & transaction.live_alert_ids_for_entity(entity_id)
            ) - set(confirmed_candidate_ids)
            if state is None or state.state == STATE_UNKNOWN:
                # The reconciliation deadline bounds startup-only protection.
                preserved_ids = set()
            elif state.state != STATE_UNAVAILABLE:
                preserved_ids = restored_ids & indeterminate_candidate_ids
            else:
                preserved_ids = {
                    alert_id
                    for alert_id in restored_ids
                    if transaction.original_was_active(alert_id)
                    or self.records[alert_id].details.type != CATEGORY_UNAVAILABLE
                }
            transaction.stage_unverified(entity_id, preserved_ids)
            return preserved_ids
        self._unverified_restored_alert_ids.difference_update(confirmed_candidate_ids)
        restored_ids = existing_ids & self._unverified_restored_alert_ids
        if state is not None and state.state not in (
            STATE_UNAVAILABLE,
            STATE_UNKNOWN,
        ):
            preserved_ids = restored_ids & indeterminate_candidate_ids
            self._unverified_restored_alert_ids.difference_update(
                restored_ids - preserved_ids
            )
            return preserved_ids
        return {
            alert_id
            for alert_id in restored_ids
            if self.records[alert_id].status is AlertStatus.ACTIVE
            or self.records[alert_id].details.type != CATEGORY_UNAVAILABLE
        }

    def _is_live_message_only_change(
        self, record: AlertRecord, details: AlertDetails
    ) -> bool:
        """Return whether only an opted-in active message display has changed."""
        if record.status is not AlertStatus.ACTIVE or details.rule_id is None:
            return False
        rule = next(
            (
                candidate
                for candidate in self._rules_by_entity.get(details.entity_id, ())
                if candidate.id == details.rule_id
            ),
            None,
        )
        if rule is None or not rule.update_message_when_active:
            return False
        return (
            replace(
                record.details,
                message=details.message,
            )
            == details
        )

    def _reset_inactivity_records_after_update(
        self,
        state: State,
        now: datetime,
        *,
        emit_events: bool,
        archive_resolutions: bool,
    ) -> bool:
        """Restart whole-state or selected-value inactivity windows."""
        updated_at = state.last_updated.astimezone(UTC)
        changed = False
        for rule in self._rules_by_entity.get(state.entity_id, ()):
            if rule.source != "unchanged" and rule.operator != "unchanged":
                continue
            alert_id = f"rule:{rule.id}:{state.entity_id}"
            record = self.records.get(alert_id)
            if record is None:
                continue
            if rule.source == "unchanged":
                reset = updated_at > record.detected_at.astimezone(UTC)
            else:
                found, current = self._rule_current_value(rule, state)
                reset = not found or current != record.details.value
            if not reset:
                continue
            self._pop_record(alert_id)
            self._cancel_timer(alert_id)
            changed = True
            self._record_resolution(
                record, now, archive=archive_resolutions, emit_events=emit_events
            )
        return changed

    def _inactivity_detected_at(
        self,
        rule_id: str | None,
        state: State,
        now: datetime,
    ) -> datetime:
        """Anchor inactivity at the relevant change or a later Jinja match."""
        rule = next(
            (
                candidate
                for candidate in self._rules_by_entity.get(state.entity_id, ())
                if candidate.id == rule_id
            ),
            None,
        )
        if rule is None or rule.condition_template is not None:
            return now
        if rule.source == "unchanged":
            return state.last_updated
        if rule.source == "value" and rule.attribute is None:
            return getattr(state, "last_changed", state.last_updated)
        return now

    def _rule_current_value(self, rule: Rule, state: State) -> tuple[bool, Any]:
        """Read one rule source, including dotted list-wildcard attributes."""
        return rule_current_value(rule, state)

    def _prune_rule_runtime(self, previous_rules: list[Rule]) -> None:
        """Drop obsolete deadlines and measurement windows after reindexing."""
        if self._rule_next_evaluation:
            previous = {
                rule.id: rule
                for rule in previous_rules
                if rule.evaluation_interval and rule.source not in HISTORY_SOURCES
            }
            unchanged = {
                f"rule:{rule.id}:{entity_id}"
                for rule in self._rules
                if rule.enabled and rule == previous.get(rule.id)
                for entity_id in rule.entity_ids
            }
            for alert_id in self._rule_next_evaluation.keys() - unchanged:
                self._cancel_rule_interval(alert_id)
        valid_variation_keys = {
            f"{rule.id}:{entity_id}"
            for rule in self._rules
            if rule.enabled and rule.source in VARIATION_SOURCES
            for entity_id in rule.entity_ids
        }
        stale_variation_keys = self._variation_baselines.keys() - valid_variation_keys
        if stale_variation_keys:
            for key in stale_variation_keys:
                self._variation_baselines.pop(key, None)
            self._variation_baselines_dirty = True

    def _snapshot_rule_runtime(self) -> RuleRuntimeSnapshot:
        return RuleRuntimeSnapshot(
            baselines=self._variation_baselines.copy(),
            baselines_dirty=self._variation_baselines_dirty,
            next_evaluation=self._rule_next_evaluation.copy(),
            rechecks=set(self._rule_recheck_timers),
        )

    def _restore_variation_baselines(self, snapshot: RuleRuntimeSnapshot) -> None:
        self._variation_baselines = snapshot.baselines
        self._variation_baselines_dirty = snapshot.baselines_dirty
        self.storage.variation_baselines = self._variation_baselines

    def _restore_rule_intervals(self, snapshot: RuleRuntimeSnapshot) -> None:
        """Restore original deadlines only once tracking is back in place."""
        self._clear_rule_intervals()
        if self._stopping:
            return
        self._rule_next_evaluation = snapshot.next_evaluation
        for alert_id in snapshot.rechecks:
            self._schedule_rule_recheck(alert_id)

    @staticmethod
    def _variation_key(rule: Rule, entity_id: str) -> str:
        """Return the stable per-rule, per-entity reference key."""
        return f"{rule.id}:{entity_id}"

    def _clear_variation_baseline(self, rule: Rule, entity_id: str) -> bool:
        """End a variation window on a rule edit or a false Jinja gate."""
        key = self._variation_key(rule, entity_id)
        if key not in self._variation_baselines:
            return False
        self._variation_baselines.pop(key)
        self._variation_baselines_dirty = True
        return True

    def _check_variation_gate_during_gap(
        self, rule: Rule, entity_id: str, state: State | None
    ) -> None:
        """A missing measurement cannot start a window, but its gate can close it."""
        if self._variation_key(rule, entity_id) not in self._variation_baselines:
            return
        condition, _ = self._evaluate_rule_condition_template(
            rule, state or State(entity_id, STATE_UNAVAILABLE), None, track=True
        )
        if condition is False:
            self._clear_variation_baseline(rule, entity_id)

    def _clear_variation_baselines(self) -> bool:
        """Drop all references when monitoring can no longer observe a window."""
        if not self._variation_baselines:
            return False
        self._variation_baselines.clear()
        self._variation_baselines_dirty = True
        return True

    def _variation_value(
        self, rule: Rule, state: State, raw_current: Any
    ) -> tuple[bool, float | None]:
        """Capture or reuse the reference and return current minus reference."""
        current = safe_float(raw_current)
        if current is None:
            return False, None
        key = self._variation_key(rule, state.entity_id)
        baseline = self._variation_baselines.get(key)
        if baseline is None:
            baseline = current
            self._variation_baselines[key] = baseline
            self._variation_baselines_dirty = True
        variation = current - baseline
        return True, 0.0 if variation == 0 else variation

    def _evaluate_custom_rule(
        self,
        rule: Rule,
        state: State,
        *,
        dry_run: bool = False,
        allow_runtime_baseline: bool = True,
    ) -> RuleEvaluation:
        """Evaluate one custom rule through the shared runtime/tester engine."""
        variation = rule.source in VARIATION_SOURCES

        def evaluate_condition(current: Any) -> tuple[bool | None, str | None]:
            return self._evaluate_rule_condition_template(
                rule,
                state,
                current,
                track=not dry_run,
            )

        baseline = (
            self._variation_baselines.get(self._variation_key(rule, state.entity_id))
            if allow_runtime_baseline and variation
            else None
        )

        started_ns = perf_counter_ns()
        evaluation = evaluate_rule(
            rule,
            state,
            evaluate_condition=evaluate_condition,
            baseline=baseline,
            use_current_as_baseline=not dry_run and allow_runtime_baseline,
            evaluate_all_conditions=dry_run,
        )
        if not dry_run:
            self.statistics.record_evaluation(perf_counter_ns() - started_ns)
        if not dry_run and variation:
            # An indeterminate render neither starts nor resets a variation window.
            if evaluation.error_code in (
                "attribute_not_found",
                "numeric_source_required",
            ):
                self._check_variation_gate_during_gap(rule, state.entity_id, state)
            elif evaluation.jinja_result is False:
                self._clear_variation_baseline(rule, state.entity_id)
            elif baseline is None and evaluation.baseline is not None:
                self._variation_value(rule, state, evaluation.raw_value)
        return evaluation

    def _cancel_rule_interval(self, alert_id: str) -> None:
        """Forget the evaluation window for one rule/entity pair."""
        self._rule_next_evaluation.pop(alert_id, None)
        if cancel := self._rule_recheck_timers.pop(alert_id, None):
            cancel()

    def _clear_rule_intervals(self) -> None:
        """Cancel delayed rule evaluations when monitoring stops."""
        for cancel in self._rule_recheck_timers.values():
            cancel()
        self._rule_recheck_timers.clear()
        self._rule_next_evaluation.clear()

    def _schedule_rule_recheck(self, alert_id: str) -> None:
        """Coalesce changes at the original deadline, even if updates stop."""
        if alert_id in self._rule_recheck_timers or self._stopping:
            return

        @callback
        def timer_due(_now: datetime) -> None:
            if self._rule_recheck_timers.get(alert_id) is not cancel:
                return
            self._rule_recheck_timers.pop(alert_id)
            self._queue_entity_evaluations(
                (alert_id.rsplit(":", 1)[1],),
                collect_occurrences=True,
                rule_recheck=alert_id,
            )

        self._rule_recheck_timers[alert_id] = cancel = async_track_point_in_utc_time(
            self.hass, timer_due, self._rule_next_evaluation[alert_id]
        )

    def _defer_rule_evaluation(
        self, rule: Rule, alert_id: str, *, reconciliation: bool
    ) -> bool:
        """Apply the interval without delaying confirmation of a pending alert."""
        now = dt_util.utcnow()
        deadline = self._rule_next_evaluation.get(alert_id)
        record = self.records.get(alert_id)
        confirmation_due = (
            record is not None
            and record.status is AlertStatus.PENDING
            and record.due_at.astimezone(UTC) <= now
        )
        if (
            deadline is not None
            and now < deadline
            and not confirmation_due
            and self._runtime_running
        ):
            if not reconciliation:
                self._schedule_rule_recheck(alert_id)
            return True

        self._cancel_rule_interval(alert_id)
        self._rule_next_evaluation[alert_id] = calculate_due_at(
            now, rule.evaluation_interval
        )
        return False

    def _build_candidates(
        self,
        state: State,
        *,
        reconciliation: bool = False,
        rule_rechecks: set[str] | None = None,
    ) -> tuple[dict[str, tuple[AlertDetails, int]], set[str]]:
        """Build current candidates and identify indeterminate observations."""
        if not self._is_base_eligible(state.entity_id):
            return {}, set()

        result: dict[str, tuple[AlertDetails, int]] = {}
        indeterminate_ids: set[str] = set()
        entity_id = state.entity_id
        if rule_rechecks is None:
            if not self._is_automatic_eligible(entity_id):
                for pack in PACKS:
                    if pack.reset_entity_handler is not None:
                        pack.reset_entity_handler(self.hass, entity_id)

            else:
                for pack in state_packs(state):
                    if reconciliation and pack.id == execution_errors.PACK_ID:
                        # Only events and pack rechecks carry execution evidence.
                        alert_id = f"{pack.id}:{entity_id}"
                        if (record := self.records.get(alert_id)) is not None:
                            result[alert_id] = (record.details, record.delay)
                        continue
                    if self._add_pack_candidate(result, state, pack.id):
                        indeterminate_ids.add(f"{pack.id}:{entity_id}")

        # Packs own uncertain-state semantics; custom rules retain their existing gate.
        if state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
            return result, indeterminate_ids

        for rule in self._rules_by_entity.get(entity_id, ()):
            if rule.source in TRANSITION_SOURCES or rule.source in HISTORY_SOURCES:
                continue
            alert_id = f"rule:{rule.id}:{entity_id}"
            # A trailing check must not start another window on a sibling rule.
            if rule_rechecks is not None and alert_id not in rule_rechecks:
                continue
            deferred = rule.evaluation_interval and self._defer_rule_evaluation(
                rule, alert_id, reconciliation=reconciliation
            )
            evaluation = None if deferred else self._evaluate_custom_rule(rule, state)
            if (
                evaluation is None
                or evaluation.error_code == "condition_template_error"
            ):
                # A deferred or indeterminate observation cannot resolve an alert.
                indeterminate_ids.add(alert_id)
                record = self.records.get(alert_id)
                if record is not None:
                    result[alert_id] = (record.details, record.delay)
                continue
            if evaluation.result is not True:
                continue
            current = evaluation.value
            rendered_message = self._render_rule_message(rule, state, current)
            condition = self._rule_condition(rule, state)
            condition_key = (
                "rule.jinja"
                if rule.source == "jinja"
                else "rule.unchanged"
                if rule.source == "unchanged"
                else "rule.selected_unchanged"
                if rule.operator == "unchanged"
                else "rule.generated"
            )
            condition_params = self._rule_condition_params(rule, state)
            result[alert_id] = (
                self._details(
                    state,
                    alert_id,
                    "rule",
                    condition,
                    value=current,
                    condition_key=condition_key,
                    condition_params=condition_params,
                    rule_id=rule.id,
                    rule_name=rule.name,
                    labels=rule.label_ids,
                    message=rendered_message,
                    source=rule.source,
                    operator=(
                        None if rule.source in ("jinja", "unchanged") else rule.operator
                    ),
                    comparison_value=(
                        None
                        if rule.source in ("jinja", "unchanged")
                        or rule.operator == "unchanged"
                        else rule.value
                    ),
                    attribute=rule.attribute,
                ),
                rule.duration,
            )
        return result, indeterminate_ids

    def _init_device_tracking(self) -> None:
        """Create per-manager device indexes before the first configuration load."""
        self._battery_devices: dict[str, str] = {}
        self._unavailable_threshold: DeviceThreshold | None = None

    def _track_unavailable(
        self, entity_id: str, state: State | None, targets: set[str] | None = None
    ) -> None:
        """Count only entities monitored by this pack on their own HA device."""
        threshold = self._unavailable_threshold
        if threshold is None:
            return
        entry = self._entity_registry.async_get(entity_id)
        device_id = entry.device_id if entry and state is not None else None
        if device_id and (
            not self._is_eligible_automatic_source(entity_id)
            or not self._pack_settings(CATEGORY_UNAVAILABLE, entity_id)["enabled"]
        ):
            device_id = None
        threshold.update(
            entity_id,
            device_id,
            state is not None and state.state == STATE_UNAVAILABLE,
            targets,
        )

    def _unavailable_changes(self, entity_id: str, state: State | None) -> set[str]:
        """Only new or pending alerts depend on the device percentage."""
        peers = {entity_id}
        self._track_unavailable(entity_id, state, peers)
        targets = set()
        recovered = state is None or state.state != STATE_UNAVAILABLE
        for target in peers:
            key = f"{CATEGORY_UNAVAILABLE}:{target}"
            record = self.records.get(key)
            if record and record.status is AlertStatus.ACTIVE:
                continue
            allowed = self._unavailable_threshold.allows(target)
            # A brief recovery can interrupt a delay even within one event batch.
            if record and (not allowed or (target == entity_id and recovered)):
                self._interrupted_pending.add(key)
            # The normal event path already handles the changed entity.
            if target != entity_id and (record or allowed):
                targets.add(target)
        return targets

    def _related_batteries(self, entity_id: str) -> set[str]:
        """Retarget sibling checks on a device move, removal or source change."""
        previous = self._battery_devices.get(entity_id)
        entry = self._entity_registry.async_get(entity_id)
        current = entry.device_id if entry else None
        if not previous and not (
            current
            and battery.device_signal(entity_id, self.hass.states.get(entity_id), entry)
        ):
            return set()
        related = set()
        for device_id in {previous, current}:
            if device_id:
                related.update(battery.related_batteries(self.hass, device_id))
        return related

    def _battery_level_monitored(self, entity_id: str) -> bool:
        """A neutral observation preserves an existing low percentage alert."""
        state = self.hass.states.get(entity_id)
        if not state or not self._is_eligible_automatic_source(entity_id):
            return False
        if not self._pack_settings(CATEGORY_BATTERY, entity_id)["enabled"]:
            return False
        if state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
            return f"{CATEGORY_BATTERY}:{entity_id}" in self.records
        return (
            battery.PACK.applies(self.hass, state)
            and safe_float(state.state) is not None
        )

    def _add_pack_candidate(
        self,
        result: dict[str, tuple[AlertDetails, int]],
        state: State,
        pack_id: str,
    ) -> bool:
        """Apply one pack result and report a non-authoritative observation."""
        config = self._pack_settings(pack_id, state.entity_id)
        pack = PACKS_BY_ID[pack_id]
        if not config["enabled"] or not self._pack_is_available(pack_id):
            self._cancel_pack_recheck(pack_id, state.entity_id)
            if pack.reset_entity_handler is not None:
                pack.reset_entity_handler(self.hass, state.entity_id)
            return False

        alert_id = f"{pack_id}:{state.entity_id}"
        if pack_id == CATEGORY_BATTERY:
            record = self.records.get(alert_id)
            evaluation = battery.evaluate(
                self.hass,
                state,
                config,
                active=record is not None and record.status is AlertStatus.ACTIVE,
            )
            if (
                evaluation is not None
                and (not isinstance(evaluation, PackNeutral) or record is not None)
                and battery.excluded(
                    self.hass, state.entity_id, config, self._battery_level_monitored
                )
            ):
                return False
        else:
            evaluation = pack.evaluate(self.hass, state, config)
        if isinstance(evaluation, PackRecheck):
            self._schedule_pack_recheck(pack_id, state.entity_id, evaluation.delay)
        elif not isinstance(evaluation, PackNeutral):
            self._cancel_pack_recheck(pack_id, state.entity_id)
        if isinstance(evaluation, PackNeutral | PackRecheck):
            record = self.records.get(alert_id)
            if record is not None:
                result[alert_id] = (record.details, config.get("delay", 0))
            return True
        if evaluation is None:
            return False
        if (
            pack_id == CATEGORY_UNAVAILABLE
            and self._unavailable_threshold is not None
            and not self._unavailable_threshold.allows(state.entity_id)
        ):
            record = self.records.get(alert_id)
            if record is None or record.status is not AlertStatus.ACTIVE:
                return False

        condition = self._localized_pack_condition(
            evaluation.condition_key, evaluation.condition_params
        )
        result[alert_id] = (
            self._details(
                state,
                alert_id,
                pack_id,
                condition,
                value=evaluation.value,
                condition_key=evaluation.condition_key,
                condition_params=evaluation.condition_params,
                message=condition,
            ),
            config.get("delay", 0),
        )
        return False

    def _refresh_backup_deadline(self) -> None:
        """Recompute the health check using the restored automatic backup settings."""
        self._cancel_pack_recheck(backups.PACK_ID, backups.AUTOMATIC)
        if self._health_enabled(backups.AUTOMATIC):
            self._queue_entity_evaluations((backups.AUTOMATIC,))

    def _schedule_pack_recheck(
        self, pack_id: str, entity_id: str, delay: float
    ) -> None:
        """Schedule one deduplicated pack-requested entity evaluation."""
        if self._stopping:
            return
        key = (pack_id, entity_id)
        if key in self._pack_recheck_timers:
            return

        @callback
        def timer_due(_now: datetime) -> None:
            if self._pack_recheck_timers.get(key) is not cancel:
                return
            self._pack_recheck_timers.pop(key)
            self._queue_entity_evaluations((entity_id,), collect_occurrences=True)

        self._pack_recheck_timers[key] = cancel = async_track_point_in_utc_time(
            self.hass,
            timer_due,
            calculate_due_at(dt_util.now(), delay),
        )

    def _cancel_pack_recheck(self, pack_id: str, entity_id: str) -> None:
        """Cancel one obsolete pack-requested evaluation."""
        if cancel := self._pack_recheck_timers.pop((pack_id, entity_id), None):
            cancel()

    def _cancel_all_pack_rechecks(self) -> None:
        """Cancel every delayed pack-requested evaluation."""
        for cancel in self._pack_recheck_timers.values():
            cancel()
        self._pack_recheck_timers.clear()

    async def _async_load_condition_translations(self) -> None:
        """Cache configured-language pack messages with an English fallback."""
        resources: dict[str, str] = {}
        languages = dict.fromkeys((self.hass.config.language, "en"))
        for language in languages:
            try:
                catalog = await async_get_translations(
                    self.hass,
                    language,
                    "config_panel",
                    integrations=[DOMAIN],
                )
            except Exception:  # pragma: no cover - Home Assistant loader failure
                _LOGGER.exception(
                    "Unable to load Alert Manager translations for %s", language
                )
                continue
            for key, value in catalog.items():
                resources.setdefault(key, value)
        self._condition_translations = resources

    def _localized_pack_condition(
        self, condition_key: str, params: dict[str, Any]
    ) -> str:
        """Render one structured pack condition for sensors and event payloads."""
        resource_key = f"component.{DOMAIN}.config_panel.conditions.{condition_key}"
        template = self._condition_translations.get(
            resource_key,
            _PACK_CONDITION_FALLBACKS.get(condition_key, condition_key),
        )
        for key, value in params.items():
            template = template.replace(f"{{{key}}}", str(value))
        return template

    def _is_base_eligible(self, entity_id: str) -> bool:
        """Reject Alert Manager's own and registry-disabled entities."""
        entity_entry = self._entity_registry.async_get(entity_id)
        if not self._is_allowed_rule_source(entity_id):
            return False
        if entity_entry is not None and entity_entry.disabled_by is not None:
            return False

        device = None
        if entity_entry is not None and entity_entry.device_id:
            device = self._device_registry.async_get(entity_entry.device_id)
            if device is not None and device.disabled_by is not None:
                return False
        return True

    def _refresh_config_caches(self) -> None:
        """Cache exclusion membership used for every state change."""
        self._excluded_labels = frozenset(self.config.get("excluded_labels", ()))

    def _is_automatic_eligible(self, entity_id: str) -> bool:
        """Apply explicit and selected-label exclusions to automatic packs only."""
        if self._is_own_entity(entity_id):
            return False
        if not self._excluded_labels:
            return True
        entity_entry = self._entity_registry.async_get(entity_id)
        if entity_entry is None:
            return True
        if self._excluded_labels.intersection(entity_entry.labels):
            return False

        if not entity_entry.device_id:
            return True
        device = self._device_registry.async_get(entity_entry.device_id)
        if device is None:
            return True
        if self._excluded_labels.intersection(device.labels):
            return False
        if parent_id := getattr(device, "parent_device_id", None):
            parent = self._device_registry.async_get(parent_id)
            if parent is not None and self._excluded_labels.intersection(parent.labels):
                return False
        return True

    def _is_eligible_automatic_source(self, entity_id: str) -> bool:
        """Apply base eligibility and exclusions before automatic pack selection."""
        return self._is_base_eligible(entity_id) and self._is_automatic_eligible(
            entity_id
        )

    def _pack_settings(
        self, pack_id: str, entity_id: str, *, source_id: str | None = None
    ) -> dict[str, Any]:
        """Return read-only pack settings, resolving only matching exceptions."""
        config = self.config["automatic"][pack_id]
        devices = config.get("device_overrides")
        source = config.get("source_packs", {}).get(source_id) if source_id else None
        device_id = parent_id = None
        if devices or (source and source.get("device_overrides")):
            entry = self._entity_registry.async_get(entity_id)
            device_id = entry.device_id if entry else None
            parent_id = device_parent_id(self._device_registry, device_id)
        if (
            source_id is None
            and entity_id not in config.get("entity_overrides", {})
            and (not devices or (device_id not in devices and parent_id not in devices))
        ):
            return config
        return resolve_settings(
            config,
            entity_id,
            device_id,
            parent_device_id=parent_id,
            source_id=source_id,
        )[0]

    def _source_flapping_settings(
        self, source_id: str, entity_id: str
    ) -> tuple[int, int, int] | None:
        """Reuse the occurrence detector's settings without inventing an occurrence."""
        if not self._is_base_eligible(entity_id):
            return None
        source_type, _, suffix = source_id.partition(":")
        rule = None
        if source_type == "rule":
            rule_id = suffix.rsplit(":", 1)[0]
            rule = next(
                (
                    item
                    for item in self._rules_by_entity.get(entity_id, ())
                    if item.id == rule_id
                ),
                None,
            )
        elif (
            source_type not in PACKS_BY_ID
            or not self._is_automatic_eligible(entity_id)
            or not self._pack_settings(source_type, entity_id)["enabled"]
            or not self._pack_is_available(source_type)
        ):
            return None
        entry = self._entity_registry.async_get(entity_id)
        device_id = entry.device_id if entry else None
        return flapping.source_settings(
            self.config,
            source_type,
            entity_id,
            device_id,
            rule=rule.as_dict() if rule else None,
            parent_device_id=device_parent_id(self._device_registry, device_id),
        )

    def _record_monitoring_enabled(self, record: AlertRecord) -> bool:
        """Distinguish an administrative removal from genuine anomaly recovery."""
        details = record.details
        if details.type == CATEGORY_FLAPPING:
            return bool(
                self.config["automatic"][CATEGORY_FLAPPING]["enabled"]
                and self._source_flapping_settings(
                    details.source or details.id.removeprefix("flapping:"),
                    details.entity_id,
                )
            )
        if details.type == CATEGORY_UNAVAILABLE and self._load_error_monitored(
            details.entity_id
        ):
            return False
        if details.type == integration_errors.PACK_ID:
            config = self.config["automatic"][details.type]
            entry_id = details.id.removeprefix(integration_errors.PREFIX)
            return (
                config["enabled"]
                and entry_id not in config["excluded_entries"]
                and integration_errors.eligible(
                    self.hass.config_entries.async_get_entry(entry_id)
                )
                and not (
                    details.condition_key == "automatic.integration_reauth"
                    and self._health.ignored(details.id)
                )
            )
        if details.type in (backups.PACK_ID, system_health.PACK_ID):
            config = self.config["automatic"][details.type]
            if details.id.startswith(
                system_health.APP_PREFIX
            ) and not self._app_monitored(
                config,
                self._health.app_sensor(details.id),
                stopped=details.condition_key == system_health.APP_STOPPED,
            ):
                return False
            return (
                config["enabled"]
                and (details.id != backups.LOCAL_ONLY or config["check_offsite"])
                and not self._health.ignored(details.id)
            )
        if (
            details.type == execution_errors.PACK_ID
            and details.condition_key == execution_errors.LOAD_ERROR
            and self._health.ignored(details.entity_id)
        ):
            return False
        if details.type not in PACKS_BY_ID:
            return True
        if not self._is_eligible_automatic_source(details.entity_id):
            return False
        config = self._pack_settings(details.type, details.entity_id)
        if not config["enabled"] or not self._pack_is_available(details.type):
            return False
        return details.type != CATEGORY_BATTERY or not battery.excluded(
            self.hass, details.entity_id, config, self._battery_level_monitored
        )

    def _reconcile_flapping_settings(self) -> None:
        """Prune disabled sources and adjust quiet deadlines from their evidence."""
        flapping.prune_sources(
            self.hass,
            self.config,
            self._pack_runtime.get(CATEGORY_FLAPPING, {}),
            self._source_flapping_settings,
        )
        for record in self.records.values():
            if record.details.type != CATEGORY_FLAPPING:
                continue
            source_id = record.details.source or record.details.id.removeprefix(
                "flapping:"
            )
            settings = self._source_flapping_settings(
                source_id, record.details.entity_id
            )
            if settings is None:
                continue
            deadline = flapping.recovery_deadline(
                record.details.condition_params, settings[2]
            )
            if deadline is not None and record.expires_at != deadline:
                record.expires_at = deadline
                self._invalidate_public_snapshot()
                self._cancel_timer(record.details.id)
                self._schedule_timer(record)

    def _details(
        self,
        state: State,
        alert_id: str,
        alert_type: str,
        condition: str,
        *,
        value: Any | None = None,
        condition_key: str | None = None,
        condition_params: dict[str, Any] | None = None,
        rule_id: str | None = None,
        rule_name: str | None = None,
        labels: list[str] | None = None,
        message: str | None = None,
        source: str | None = None,
        operator: str | None = None,
        comparison_value: Any = None,
        attribute: str | None = None,
    ) -> AlertDetails:
        """Resolve names, device, area and integration once per evaluation."""
        entity_entry = self._entity_registry.async_get(state.entity_id)
        device = None
        if entity_entry is not None and entity_entry.device_id:
            device = self._device_registry.async_get(entity_entry.device_id)

        area_id = None
        if entity_entry is not None:
            area_id = entity_entry.area_id
        if area_id is None and device is not None:
            area_id = device_area_id(self.hass, device)
        area_entry = self._area_registry.async_get_area(area_id) if area_id else None

        if rule_id is None:
            labels = self.config["automatic"].get(alert_type, {}).get("label_ids", [])

        return AlertDetails(
            id=alert_id,
            type=alert_type,
            entity_id=state.entity_id,
            name=entity_display_name(self.hass, state.entity_id, state=state),
            device_id=(device.id if device is not None else None),
            device_name=(
                (device.name_by_user or device.name) if device is not None else None
            ),
            area=area_entry.name if area_entry is not None else None,
            integration=entity_entry.platform if entity_entry is not None else None,
            value=state.state if value is None else value,
            unit=state.attributes.get(ATTR_UNIT_OF_MEASUREMENT),
            condition=condition,
            condition_key=condition_key,
            condition_params=condition_params,
            rule_id=rule_id,
            rule_name=rule_name,
            labels=list(labels or []),
            message=message,
            source=source,
            operator=operator,
            comparison_value=comparison_value,
            attribute=attribute,
        )

    def _is_relevant_entity_id(self, entity_id: str) -> bool:
        """Return whether a state change can affect an alert or existing record."""
        if (
            entity_id in self._rules_by_entity
            or entity_id in self._record_ids_by_entity
        ):
            return self._is_base_eligible(entity_id)
        state = self.hass.states.get(entity_id)
        return state is not None and self._is_automatically_tracked(state)

    def _evaluation_entity_ids(self) -> set[str]:
        """Include active sources and records that may still need resolving."""
        return self._automatic_tracked_entities.union(
            self._rules_by_entity, self._record_ids_by_entity
        )

    def _tracked_count(self) -> int:
        """Count enabled custom instances and unique automatic sources."""
        return self._custom_tracked_count + len(self._automatic_tracked_entities)

    def _reset_tracking(self) -> None:
        """Reset derived indexes before reconciliation or configuration rollback."""
        self._refresh_custom_tracking()
        self._automatic_tracked_entities.clear()
        self._battery_devices.clear()
        self._unavailable_threshold = DeviceThreshold.from_settings(
            self.config["automatic"][CATEGORY_UNAVAILABLE]
        )
        self._health.clear_app_sensors()

    def _index_state(self, entity_id: str, state: State | None) -> None:
        self._update_automatic_tracking_for_entity(entity_id, state)
        self._track_app_sensor(entity_id, state)

    def _refresh_tracking(self) -> None:
        """Refresh tracked-source caches during infrequent full evaluations."""
        self._reset_tracking()
        for state in self.hass.states.async_all():
            self._index_state(state.entity_id, state)

    def _refresh_custom_tracking(self) -> None:
        """Refresh enabled custom rule/entity pairs after config changes."""
        self._custom_tracked_count = sum(
            len(rules)
            for entity_id, rules in self._rules_by_entity.items()
            if self._is_base_eligible(entity_id)
        )

    def _update_automatic_tracking_for_entity(
        self, entity_id: str, state: State | None
    ) -> None:
        """Update one automatic tracked-source membership in constant time."""
        if self._unavailable_threshold is not None:
            self._track_unavailable(entity_id, state)
        battery_config = self.config["automatic"][CATEGORY_BATTERY]
        if battery_config["enabled"] and battery.device_signal(entity_id, state):
            entry = self._entity_registry.async_get(entity_id)
            if entry and entry.device_id:
                self._battery_devices[entity_id] = entry.device_id
            else:
                self._battery_devices.pop(entity_id, None)
        elif entity_id in self._battery_devices and (
            state is None or state.state not in (STATE_UNAVAILABLE, STATE_UNKNOWN)
        ):
            self._battery_devices.pop(entity_id, None)
        self._set_automatic_tracking(
            entity_id, state is not None and self._is_automatically_tracked(state)
        )

    def _set_automatic_tracking(self, entity_id: str, tracked: bool) -> None:
        if tracked:
            self._automatic_tracked_entities.add(entity_id)
        else:
            self._automatic_tracked_entities.discard(entity_id)

    def _is_automatically_tracked(self, state: State) -> bool:
        """Return whether at least one enabled automatic pack monitors a state."""
        return self._is_eligible_automatic_source(state.entity_id) and any(
            self._applicable_pack_settings(state)
        )

    def _applicable_pack_settings(
        self, state: State | None
    ) -> Iterator[tuple[AutomaticPack, dict[str, Any]]]:
        """Apply effective exclusions consistently during scans and live events."""
        if state is None:
            return
        for pack in state_packs(state):
            if not self._pack_is_available(pack.id) or not pack.applies(
                self.hass, state
            ):
                continue
            config = self._pack_settings(pack.id, state.entity_id)
            if config["enabled"]:
                yield pack, config
            elif pack.reset_entity_handler is not None:
                pack.reset_entity_handler(self.hass, state.entity_id)
