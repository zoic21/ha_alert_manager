"""Alert state, persistence, timers and lifecycle events."""

from __future__ import annotations

import logging
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

from homeassistant.core import CoreState, callback
from homeassistant.helpers import label_registry as lr
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.util import dt as dt_util

from .const import (
    CATEGORY_FLAPPING,
    CATEGORY_UNAVAILABLE,
    EVENT_ALERT_ACKNOWLEDGED,
    EVENT_ALERT_RESOLVED,
    EVENT_ALERT_STARTED,
    EVENT_ALERT_UNACKNOWLEDGED,
    LIVE_MESSAGE_FLUSH_INTERVAL_SECONDS,
    PENDING_PERSISTENCE_DELAY_SECONDS,
    PENDING_PERSISTENCE_RETRY_SECONDS,
    SIGNAL_ALERTS_UPDATED,
    SIGNAL_HISTORY_UPDATED,
    SIGNAL_NOTIFICATION_LIFECYCLE,
    TRANSITION_SOURCES,
)
from .models import (
    AlertDetails,
    AlertHistoryEntry,
    AlertRecord,
    AlertStatus,
    advance_record,
    calculate_due_at,
)
from .packs.base import PackGeneratedAlert
from .packs.execution_errors import LOAD_ERROR
from .packs.execution_errors import PACK_ID as EXECUTION_ERRORS_PACK_ID
from .runtime_phase import RuntimePhase
from .storage import sort_history

_LOGGER = logging.getLogger(__name__)


class _StateMixin:
    """Maintain live alert state, durability, timers and emitted events."""

    async def _async_record_notification(
        self, items: list[Any], profile: dict[str, Any], kind: str, sent_at: datetime
    ) -> None:
        """Attach delivery facts to the occurrence, including already archived ones."""
        occurrences = {
            (item.alert_id, datetime.fromisoformat(item.detected_at).astimezone(UTC))
            for item in items
            if item.detected_at is not None
        }

        def updated(summary: dict[str, Any] | None) -> dict[str, Any]:
            result = dict(summary or {})
            if kind in ("reminder", "matched_reminder"):
                key = "reminder"
            elif kind == "resolved":
                key = "resolved"
            else:
                key = "alert"
            stats = dict(result.get(key, {"count": 0, "last_sent": None}))
            stats["profiles"] = {
                **stats.get("profiles", {}),
                profile["id"]: profile["name"],
            }
            if kind not in ("matched", "matched_reminder"):
                if key != "reminder":
                    stats["events"] = [
                        *stats.get("events", []),
                        {
                            "sent_at": sent_at.isoformat(),
                            "profile_id": profile["id"],
                            "profile_name": profile["name"],
                            **({"kind": kind} if kind == "started_resolved" else {}),
                        },
                    ][-100:]
                stats["count"] += 1
                previous = stats["last_sent"]
                stats["last_sent"] = (
                    max(sent_at, datetime.fromisoformat(previous)).isoformat()
                    if previous
                    else sent_at.isoformat()
                )
            result[key] = stats
            return result

        live_changed = False
        history_changed = False
        async with self._history_archive_lock:
            for alert_id, detected_at in tuple(occurrences):
                record = self.records.get(alert_id)
                if (
                    record is not None
                    and record.detected_at.astimezone(UTC) == detected_at
                ):
                    record.notifications = updated(record.notifications)
                    self._public_snapshot_dirty = True
                    live_changed = True
                    occurrences.remove((alert_id, detected_at))
            if occurrences:
                for entries in (self.history, self._pending_history):
                    for index, entry in enumerate(entries):
                        if (entry.id, entry.detected_at.astimezone(UTC)) in occurrences:
                            entries[index] = replace(
                                entry, notifications=updated(entry.notifications)
                            )
                            history_changed = True
            if history_changed and not self.recovery_active:
                try:
                    await self.history_storage.async_save(self.history)
                except Exception:
                    _LOGGER.exception("Unable to persist notification history")
                async_dispatcher_send(self.hass, SIGNAL_HISTORY_UPDATED)
        if live_changed or history_changed:
            self._schedule_live_message_flush()

    def _rebuild_record_index(self) -> None:
        """Rebuild the entity lookup cache from authoritative runtime records."""
        index: dict[str, set[str]] = {}
        for alert_id, record in self.records.items():
            index.setdefault(record.details.entity_id, set()).add(alert_id)
        self._record_ids_by_entity = index

    def _set_record(self, record: AlertRecord) -> None:
        """Store one authoritative record and update its entity lookup entry."""
        alert_id = record.details.id
        previous = self.records.get(alert_id)
        if (
            previous is not None
            and previous.details.entity_id != record.details.entity_id
        ):
            self._remove_record_from_index(alert_id, previous.details.entity_id)
        self.records[alert_id] = record
        self._public_snapshot_dirty = True
        self._record_ids_by_entity.setdefault(record.details.entity_id, set()).add(
            alert_id
        )

    def _pop_record(self, alert_id: str) -> AlertRecord | None:
        """Remove one authoritative record and its entity lookup entry."""
        self._interrupted_pending.discard(alert_id)
        record = self.records.pop(alert_id, None)
        if record is not None:
            self._public_snapshot_dirty = True
            if record.details.rule_id:
                self._clear_rule_message_dependencies(
                    record.details.rule_id, record.details.entity_id
                )
            if self._startup_reconciliation_transaction is not None:
                self._startup_reconciliation_transaction.record_removed(alert_id)
            self._unverified_restored_alert_ids.discard(alert_id)
            self._remove_record_from_index(alert_id, record.details.entity_id)
        return record

    def _replace_records(self, records: dict[str, AlertRecord]) -> None:
        """Replace authoritative records and rebuild the derived lookup cache."""
        self.records = records
        self._public_snapshot_dirty = True
        self._interrupted_pending.intersection_update(records)
        self._unverified_restored_alert_ids.intersection_update(records)
        self._rebuild_record_index()

    def _remove_record_from_index(self, alert_id: str, entity_id: str) -> None:
        """Discard one cached record id and remove empty entity buckets."""
        record_ids = self._record_ids_by_entity.get(entity_id)
        if record_ids is None:
            return
        record_ids.discard(alert_id)
        if not record_ids:
            self._record_ids_by_entity.pop(entity_id, None)

    def _current_alert_labels(self, record: AlertRecord) -> list[str]:
        """Read effective labels through indexed registries, without stale caches."""
        return sorted(
            self.notification_runtime._labels_for(
                record.details.entity_id,
                record.details.device_id,
                record.details.labels,
                cache=False,
            )
        )

    def _shared_details[T: (AlertDetails, AlertHistoryEntry)](self, details: T) -> T:
        """Keep admin-only trace text out of every shared representation."""
        direct = details.type == EXECUTION_ERRORS_PACK_ID
        derived = details.type == CATEGORY_FLAPPING and details.id.startswith(
            f"{CATEGORY_FLAPPING}:{EXECUTION_ERRORS_PACK_ID}:"
        )
        if not direct and not derived:
            return details

        key = (
            LOAD_ERROR
            if direct and details.condition_key == LOAD_ERROR
            else "automatic.execution_errors"
        )
        generic = self._localized_pack_condition(key, {})
        params = dict(details.condition_params or {})
        params.pop("error", None)
        if derived:
            # Flapping copies the original condition into its source and rule name.
            params["source"] = generic
            key = "automatic.flapping"
            message = self._localized_pack_condition(key, params)
            return replace(
                details,
                rule_name=generic,
                message=message,
                condition=message,
                condition_key=key,
                condition_params=params,
            )

        field = "trigger_value" if isinstance(details, AlertHistoryEntry) else "value"
        return replace(
            details,
            message=generic,
            condition=generic,
            condition_key=key,
            condition_params=params,
            **{field: generic},
        )

    def _event_data(self, record: AlertRecord) -> dict[str, Any]:
        """Share the same presentation for events, snapshots and reminders."""
        details = self._shared_details(record.details)
        if details is not record.details:
            record = replace(record, details=details)
        return record.as_public_dict()

    def _resolved_history_entry(
        self, record: AlertRecord, now: datetime
    ) -> AlertHistoryEntry:
        """Freeze effective labels and their presentation at resolution."""
        entry = self._shared_details(AlertHistoryEntry.resolved(record, now))
        labels = self._current_alert_labels(record)
        registry = lr.async_get(self.hass)
        metadata = []
        for label_id in labels:
            label = registry.labels.get(label_id)
            metadata.append(
                {
                    "id": label_id,
                    "name": getattr(label, "name", None) or label_id,
                    "color": getattr(label, "color", None) or "",
                    "icon": getattr(label, "icon", None) or "",
                    "description": getattr(label, "description", None) or "",
                }
            )
        return replace(entry, labels=labels, label_metadata=metadata)

    def _public_alert_record(self, record: AlertRecord) -> dict[str, Any]:
        """Expose current labels without changing persisted detection details."""
        return {
            **self._event_data(record),
            "labels": self._current_alert_labels(record),
        }

    def _advance_record(self, record: AlertRecord, now: datetime) -> bool:
        """Activate one occurrence and stop tracking its frozen message."""
        if not advance_record(record, now):
            return False
        self._public_snapshot_dirty = True
        rule_id = record.details.rule_id
        if rule_id and rule_id not in self._live_message_rule_ids:
            self._clear_rule_message_dependencies(rule_id, record.details.entity_id)
        return True

    def _public_startup_status(self) -> dict[str, Any]:
        """Share the constant-size startup projection with publication checks."""
        return {
            "in_progress": self._runtime_phase.is_startup,
            "stabilization_until": (
                self._startup_reconciliation_deadline.isoformat()
                if self._startup_reconciliation_deadline is not None
                else None
            ),
        }

    def _build_public_snapshot(self) -> dict[str, Any]:
        """Build the public alert partitions and runtime status."""
        now = dt_util.now()
        active_records = sorted(
            (
                record
                for record in self.records.values()
                if record.status is AlertStatus.ACTIVE
            ),
            key=lambda record: (record.active_since or record.due_at).astimezone(UTC),
        )
        pending_records = sorted(
            (
                record
                for record in self.records.values()
                if record.status is AlertStatus.PENDING
                and self._pending_is_visible(record, now)
                and not (
                    self._runtime_phase.is_startup
                    and record.details.type == CATEGORY_UNAVAILABLE
                )
            ),
            key=lambda record: record.due_at.astimezone(UTC),
        )
        unacknowledged: list[dict[str, Any]] = []
        acknowledged: list[dict[str, Any]] = []
        for record in active_records:
            target = acknowledged if record.acknowledged else unacknowledged
            target.append(self._public_alert_record(record))
        pending = [self._public_alert_record(record) for record in pending_records]
        pending.extend(self._pending_sequence_alerts())
        return {
            "active_count": len(unacknowledged),
            "acknowledge_count": len(acknowledged),
            "pending_count": len(pending),
            "tracked_count": self._tracked_count(),
            "alerts": unacknowledged,
            "acknowledge": acknowledged,
            "pending": pending,
            "startup": self._public_startup_status(),
        }

    def _pending_is_visible(
        self, record: AlertRecord, now: datetime | None = None
    ) -> bool:
        """Return whether a pending occurrence reached its presentation time."""
        if record.status is not AlertStatus.PENDING:
            return False
        if record.visible_at is None:
            return True
        current = now or dt_util.now()
        return current.astimezone(UTC) >= record.visible_at.astimezone(UTC)

    def _recalculate_hidden_pending_visibility(
        self, record: AlertRecord, now: datetime
    ) -> None:
        """Apply current settings only while a pending alert is still hidden."""
        if record.status is not AlertStatus.PENDING or self._pending_is_visible(
            record, now
        ):
            return
        record.visible_at = calculate_due_at(
            record.detected_at,
            min(self.config["pending_display_delay"], record.delay)
            + record.paused_seconds,
        )
        self._public_snapshot_dirty = True

    def _cancel_all_timers(self) -> None:
        """Cancel each scheduled due transition before a full rebuild."""
        for cancel in self._timers.values():
            cancel()
        self._timers.clear()

    async def _async_save_state(self) -> None:
        """Persist runtime first, then archive without coupling business success."""
        live_message_flush_pending = self._live_message_flush_pending
        self._cancel_live_message_flush()
        if self.recovery_active:
            self._cancel_pending_persistence_timer()
            self._immediate_state_save_required = False
            self._variation_baselines_dirty = False
            return
        immediate_save_required = self._immediate_state_save_required
        variation_baselines_dirty = self._variation_baselines_dirty
        self._immediate_state_save_required = False
        self._variation_baselines_dirty = False
        saved = False
        try:
            await self._async_save_main_store()
            saved = True
        finally:
            if not saved:
                self._immediate_state_save_required |= immediate_save_required
                self._variation_baselines_dirty |= variation_baselines_dirty
                if (
                    live_message_flush_pending
                    and not self._unloading
                    and self._runtime_phase is not RuntimePhase.STOPPING
                ):
                    self._schedule_live_message_flush()
        if self._administratively_removed:
            removed = set(self._administratively_removed)
            await self.notification_runtime.async_discard_alerts(removed)
            self._administratively_removed.difference_update(removed)
        await self._async_flush_history()

    async def _async_save_main_store(self) -> None:
        """Persist one main-store snapshot with the shared pending policy."""
        self.storage.pack_runtime = self._pack_runtime
        self._stage_startup_durable_alert_ids()
        await self.storage.async_save(
            self.config,
            self.records,
            pending_before=dt_util.now().astimezone(UTC)
            - timedelta(seconds=PENDING_PERSISTENCE_DELAY_SECONDS),
            include_all_pending=not self.monitoring_enabled,
        )
        self._refresh_pending_persistence_timer()

    def _stage_startup_durable_alert_ids(self) -> None:
        """Preserve durable occurrences across speculative identity changes."""
        snapshot = self._startup_reconciliation_snapshot
        if snapshot is None:
            return
        original_ids = snapshot.storage_durability.effective_alert_ids
        transaction = self._startup_reconciliation_transaction
        if self._runtime_phase is RuntimePhase.RECONCILING and transaction is not None:
            alert_ids = transaction.current_alert_ids_for_originals(
                original_ids,
                self.records,
            )
        else:
            alert_ids = frozenset(original_ids & self.records.keys())
        self.storage.stage_durable_alert_ids(alert_ids)

    def _refresh_pending_persistence_timer(self) -> None:
        """Schedule one write for the earliest fresh, long-lived pending record."""
        if (
            self._unloading
            or self.recovery_active
            or not self.monitoring_enabled
            or self._runtime_phase is not RuntimePhase.RUNNING
        ):
            self._cancel_pending_persistence_timer()
            return
        persisted_ids = self.storage.persisted_alert_ids
        deadline: datetime | None = None
        for record in self.records.values():
            if (
                record.status is not AlertStatus.PENDING
                or record.details.id in persisted_ids
            ):
                continue
            persist_at = record.detected_at.astimezone(UTC) + timedelta(
                seconds=PENDING_PERSISTENCE_DELAY_SECONDS
            )
            if record.due_at.astimezone(UTC) <= persist_at:
                continue
            deadline = persist_at if deadline is None else min(deadline, persist_at)
        if deadline is None:
            self._cancel_pending_persistence_timer()
            return
        if (
            self._pending_persistence_timer is not None
            and self._pending_persistence_deadline == deadline
        ):
            return
        self._schedule_pending_persistence_timer(deadline)

    def _schedule_pending_persistence_timer(self, deadline: datetime) -> None:
        """Replace the pending persistence timer with one bounded deadline."""
        self._cancel_pending_persistence_timer()

        @callback
        def timer_due(_now: datetime) -> None:
            self._pending_persistence_timer = None
            self._pending_persistence_deadline = None
            if (
                self._unloading
                or self.recovery_active
                or self._runtime_phase is not RuntimePhase.RUNNING
            ):
                return
            self.entry.async_create_task(
                self.hass,
                self._async_flush_mature_pending(),
                name="alert_manager pending persistence",
            )

        self._pending_persistence_deadline = deadline.astimezone(UTC)
        self._pending_persistence_timer = async_track_point_in_utc_time(
            self.hass,
            timer_due,
            self._pending_persistence_deadline,
        )

    async def _async_flush_mature_pending(self) -> None:
        """Persist still-pending long occurrences and retry transient failures."""
        try:
            async with self._config_mutation_lock:
                if (
                    self._unloading
                    or self.recovery_active
                    or self._runtime_phase is RuntimePhase.STOPPING
                ):
                    return
                await self._async_save_state()
        except Exception:
            _LOGGER.exception("Unable to persist alert state")
            self._schedule_persistence_retry()

    def _schedule_persistence_retry(self) -> None:
        """Share the existing write timer without postponing an earlier deadline."""
        if (
            self._unloading
            or self.recovery_active
            or self._runtime_phase is not RuntimePhase.RUNNING
        ):
            return
        retry_at = dt_util.now().astimezone(UTC) + timedelta(
            seconds=PENDING_PERSISTENCE_RETRY_SECONDS
        )
        if (
            self._pending_persistence_deadline is None
            or retry_at < self._pending_persistence_deadline
        ):
            self._schedule_pending_persistence_timer(retry_at)

    def _cancel_pending_persistence_timer(self) -> None:
        """Cancel the shared fresh-pending persistence deadline."""
        if self._pending_persistence_timer is not None:
            self._pending_persistence_timer()
            self._pending_persistence_timer = None
        self._pending_persistence_deadline = None

    def _schedule_live_message_flush(self) -> None:
        """Persist and publish the latest live messages at a bounded frequency."""
        if (
            self._unloading
            or self._runtime_phase is not RuntimePhase.RUNNING
            or self.hass.state is not CoreState.running
        ):
            return
        self._live_message_flush_pending = True
        if self._live_message_flush_timer is not None:
            return

        @callback
        def timer_due(_now: datetime) -> None:
            self._live_message_flush_timer = None
            if (
                self._unloading
                or not self._live_message_flush_pending
                or self._runtime_phase is not RuntimePhase.RUNNING
                or self.hass.state is not CoreState.running
            ):
                return
            self.entry.async_create_task(
                self.hass,
                self._async_flush_live_messages(),
                name="alert_manager live-message flush",
            )

        self._live_message_flush_timer = async_track_point_in_utc_time(
            self.hass,
            timer_due,
            (
                calculate_due_at(dt_util.now(), LIVE_MESSAGE_FLUSH_INTERVAL_SECONDS)
            ).astimezone(UTC),
        )

    async def _async_flush_live_messages(self) -> None:
        """Write and publish the most recent values for every live message."""
        async with self._config_mutation_lock:
            if (
                self._unloading
                or self._runtime_phase is not RuntimePhase.RUNNING
                or self.hass.state is not CoreState.running
                or not self._live_message_flush_pending
            ):
                return
            await self._async_save_state()
            self._publish_if_changed()

    def _cancel_live_message_flush(self) -> None:
        """Cancel a redundant delayed flush after an immediate durable write."""
        if self._live_message_flush_timer is not None:
            self._live_message_flush_timer()
            self._live_message_flush_timer = None
        self._live_message_flush_pending = False

    async def _async_flush_history(self) -> None:
        """Best-effort archive queued resolutions after runtime is durable."""
        async with self._history_archive_lock:
            batch = tuple(self._pending_history)
            if not batch:
                return
            processed_event_ids = {entry.event_id for entry in batch}
            if self.config["history_limit"] == 0:
                self._pending_history[:] = [
                    entry
                    for entry in self._pending_history
                    if entry.event_id not in processed_event_ids
                ]
                return
            candidate = sort_history([*self.history, *batch])[
                : self.config["history_limit"]
            ]
            try:
                await self.history_storage.async_save(candidate)
            except Exception:
                _LOGGER.exception(
                    "Unable to persist completed alert history; runtime transition "
                    "remains valid"
                )
                # Include resolutions queued while the write was in flight.
                self._trim_pending_history()
                return
            self.history = candidate
            self._pending_history[:] = [
                entry
                for entry in self._pending_history
                if entry.event_id not in processed_event_ids
            ]
            async_dispatcher_send(self.hass, SIGNAL_HISTORY_UPDATED)

    def _trim_pending_history(self) -> None:
        """Bound retries after failures and retention changes, not on each append."""
        limit = self.config["history_limit"]
        if len(self._pending_history) > limit:
            self._pending_history[:] = sort_history(self._pending_history)[:limit]

    def _trim_history(self) -> bool:
        """Apply the configured retention limit deterministically in memory."""
        trimmed = sort_history(self.history)[: self.config["history_limit"]]
        if trimmed == self.history:
            return False
        self.history = trimmed
        return True

    def _freeze_pending_alerts(self, now: datetime) -> bool:
        """Remember when each pending delay stopped consuming monitored time."""
        changed = False
        for record in self.records.values():
            if record.status is AlertStatus.PENDING and record.paused_at is None:
                record.paused_at = now
                changed = True
        self._public_snapshot_dirty |= changed
        return changed

    def _resume_pending_alerts(self, now: datetime) -> bool:
        """Move due dates by the suspension duration, preserving remaining time."""
        changed = False
        now_utc = now.astimezone(UTC)
        for record in self.records.values():
            if record.status is not AlertStatus.PENDING or record.paused_at is None:
                continue
            paused_for = now_utc - record.paused_at.astimezone(UTC)
            if paused_for.total_seconds() > 0:
                record.due_at = calculate_due_at(
                    record.due_at, paused_for.total_seconds()
                )
                if record.visible_at is not None:
                    record.visible_at = calculate_due_at(
                        record.visible_at, paused_for.total_seconds()
                    )
                record.paused_seconds += paused_for.total_seconds()
            record.paused_at = None
            changed = True
        self._public_snapshot_dirty |= changed
        return changed

    def _apply_generated_alert(
        self, pack_id: str, generated: PackGeneratedAlert
    ) -> None:
        """Create or refresh one immediate, deadline-driven pack alert."""
        occurrence = generated.occurrence
        source = occurrence.source
        now = occurrence.occurred_at
        alert_id = f"{pack_id}:{generated.key}"
        condition = self._localized_pack_condition(
            generated.condition_key, generated.condition_params
        )
        details = replace(
            source,
            id=alert_id,
            type=pack_id,
            labels=list(self.config["automatic"][pack_id]["label_ids"]),
            value=generated.value,
            condition=condition,
            condition_key=generated.condition_key,
            condition_params=generated.condition_params,
            rule_name=generated.rule_name,
            message=condition,
            source=source.id,
            operator=None,
            comparison_value=None,
            attribute=None,
            unit=None,
        )
        record = self.records.get(alert_id)
        if record is None:
            record = AlertRecord.active_until(details, now, generated.resolve_at)
            self._set_record(record)
            self._fire_started(record)
        else:
            record.details = details
            record.expires_at = generated.resolve_at
            self._public_snapshot_dirty = True
        reconciliation_transaction = self._startup_reconciliation_transaction
        if reconciliation_transaction is not None:
            # A real occurrence-pack signal is authoritative over the restored
            # shadow, including an extension beyond its previous expiry.
            reconciliation_transaction.record_stored(alert_id, None)
        self._cancel_timer(alert_id)
        self._schedule_timer(record)

    def _resolve_expired_alerts(
        self,
        now: datetime,
        *,
        alert_ids: Iterable[str] | None = None,
        emit_events: bool = True,
        archive_resolutions: bool = True,
    ) -> bool:
        """Resolve selected active deadlines after any same-batch occurrences."""
        if alert_ids is None:
            selected_ids = set(self._queued_expired_alert_ids)
            self._queued_expired_alert_ids.clear()
        else:
            selected_ids = set(alert_ids)
            self._queued_expired_alert_ids.difference_update(selected_ids)
        changed = False
        for alert_id in selected_ids:
            record = self.records.get(alert_id)
            if record is None or record.expires_at is None:
                continue
            if now.astimezone(UTC) < record.expires_at.astimezone(UTC):
                self._schedule_timer(record)
                continue
            record = self._pop_record(alert_id)
            if record is None:
                continue
            if record.details.source in TRANSITION_SOURCES:
                record.details.condition_params = {
                    **(record.details.condition_params or {}),
                    "resolution_reason": "automatic",
                }
            enabled = self._record_monitoring_enabled(record)
            if not enabled:
                record.details.condition_params = {
                    **(record.details.condition_params or {}),
                    "resolution_reason": "monitoring_disabled",
                }
                self._administratively_removed.add(alert_id)
            if archive_resolutions:
                self._pending_history.append(self._resolved_history_entry(record, now))
            if emit_events and enabled:
                self._fire_resolved(record, now)
            self._immediate_state_save_required = True
            changed = True
        return changed

    def _reschedule_record_timers(self) -> None:
        """Restore pending transition and presentation timers."""
        if not self.monitoring_enabled:
            return
        for record in self.records.values():
            self._schedule_timer(record)

    def _reschedule_hidden_pending_visibility(self, now: datetime) -> None:
        """Recalculate only not-yet-exposed pending alerts and their timers."""
        for record in self.records.values():
            if record.status is not AlertStatus.PENDING:
                continue
            self._recalculate_hidden_pending_visibility(record, now)
            self._cancel_timer(record.details.id)
            self._schedule_timer(record)

    def _schedule_timer(
        self, record: AlertRecord, *, acknowledgement_retry_at: datetime | None = None
    ) -> None:
        """Schedule exactly one lifecycle or presentation timer for an alert."""
        if (
            not self.monitoring_enabled
            or self._runtime_phase is not RuntimePhase.RUNNING
            or self.hass.state is not CoreState.running
        ):
            return
        alert_id = record.details.id
        self._cancel_timer(alert_id)
        acknowledgement_due = False
        if record.status is AlertStatus.ACTIVE:
            acknowledgement_check_at = (
                acknowledgement_retry_at or record.acknowledged_until
            )
            if acknowledgement_check_at is not None and (
                record.expires_at is None
                or acknowledgement_check_at.astimezone(UTC)
                < record.expires_at.astimezone(UTC)
            ):
                when = acknowledgement_check_at.astimezone(UTC)
                acknowledgement_due = True
            elif record.expires_at is not None:
                when = record.expires_at.astimezone(UTC)
            else:
                return
        elif record.status is AlertStatus.PENDING:
            when = record.due_at.astimezone(UTC)
            if record.visible_at is not None and not self._pending_is_visible(record):
                when = min(when, record.visible_at.astimezone(UTC))
        else:
            return

        observation = self._transition_observations.get(alert_id)
        if observation is not None and observation.due_at.astimezone(UTC) < when:
            when = observation.due_at.astimezone(UTC)
            acknowledgement_due = False
        deadline = record.acknowledged_until

        @callback
        def timer_due(_now: datetime) -> None:
            if self._timers.get(alert_id) is not cancel:
                return
            if acknowledgement_due:
                self._timers.pop(alert_id, None)
                if (
                    self._unloading
                    or not self.monitoring_enabled
                    or self._runtime_phase is not RuntimePhase.RUNNING
                    or self.hass.state is not CoreState.running
                ):
                    return
                self.entry.async_create_task(
                    self.hass,
                    self._async_expire_acknowledgement(record, deadline),
                    name="alert_manager acknowledgement expiry",
                )
            else:
                self._timer_due(alert_id)

        cancel = async_track_point_in_utc_time(
            self.hass,
            timer_due,
            when,
        )
        self._timers[alert_id] = cancel

    @callback
    def _timer_due(self, alert_id: str) -> None:
        """Fold due timers into the same batched evaluation path."""
        self._timers.pop(alert_id, None)
        if (
            not self.monitoring_enabled
            or self._runtime_phase is not RuntimePhase.RUNNING
            or self.hass.state is not CoreState.running
        ):
            return
        record = self.records.get(alert_id)
        if record is None:
            return
        if record.status is AlertStatus.ACTIVE and record.expires_at is not None:
            self._queued_expired_alert_ids.add(alert_id)
            self._queue_entity_evaluations(
                (record.details.entity_id,)
                if record.details.source in TRANSITION_SOURCES
                else ()
            )
            return
        self._queued_public_refresh = True
        self._public_snapshot_dirty = True
        self._queue_entity_evaluations((record.details.entity_id,))

    def _cancel_timer(self, alert_id: str) -> None:
        """Cancel a pending timer if present."""
        if cancel := self._timers.pop(alert_id, None):
            cancel()

    def _count_pending_transition(
        self, record: AlertRecord, previous_status: AlertStatus | None
    ) -> None:
        """Count a new pending state, excluding immediate activation."""
        if (
            record.status is AlertStatus.PENDING
            and previous_status is not AlertStatus.PENDING
        ):
            self.statistics.record_activity("pending")

    @contextmanager
    def _bus_events_transaction(self) -> Iterator[None]:
        """Expose configuration-generated HA events only after a successful commit."""
        previous = self._deferred_bus_events
        events: list[tuple[str, dict[str, Any]]] = []
        self._deferred_bus_events = events
        try:
            yield
        finally:
            self._deferred_bus_events = previous
        # An exception skips publication, including events from nested transactions.
        if previous is not None:
            previous.extend(events)
        else:
            for event_type, data in events:
                self.hass.bus.async_fire(event_type, data)

    def _emit_lifecycle_event(self, event_type: str, data: dict[str, Any]) -> None:
        """Share event payloads while respecting both notification and bus deferral."""
        async_dispatcher_send(
            self.hass, SIGNAL_NOTIFICATION_LIFECYCLE, event_type, data
        )
        if self._deferred_bus_events is not None:
            self._deferred_bus_events.append((event_type, data))
        else:
            self.hass.bus.async_fire(event_type, data)

    def _fire_started(self, record: AlertRecord) -> None:
        """Emit the documented start event exactly on activation."""
        self.statistics.record_activity("activations")
        data = self._event_data(record)
        self._emit_lifecycle_event(EVENT_ALERT_STARTED, data)

    def _fire_resolved(self, record: AlertRecord, now: datetime) -> None:
        """Emit resolution information without retaining history."""
        self.statistics.record_activity("resolutions")
        data = self._event_data(record)
        data["resolved_at"] = now.isoformat()
        self._emit_lifecycle_event(EVENT_ALERT_RESOLVED, data)

    def _fire_acknowledged(self, record: AlertRecord) -> None:
        """Emit an acknowledgement event only after durable state changed."""
        data = self._event_data(record)
        self._emit_lifecycle_event(EVENT_ALERT_ACKNOWLEDGED, data)

    def _fire_unacknowledged(
        self,
        record: AlertRecord,
        now: datetime,
        actor: str | None,
        previous_at: datetime | None,
        previous_by: str | None,
        *,
        expired: bool = False,
    ) -> None:
        """Emit removal metadata without retaining it on the active alert."""
        data = self._event_data(record)
        data["unacknowledged_at"] = now.isoformat()
        if expired:
            data["acknowledgement_expired"] = True
        if actor is not None:
            data["unacknowledged_by"] = actor
        if previous_at is not None:
            data["previous_acknowledged_at"] = previous_at.isoformat()
        if previous_by is not None:
            data["previous_acknowledged_by"] = previous_by
        self._emit_lifecycle_event(EVENT_ALERT_UNACKNOWLEDGED, data)

    def _publish_if_changed(self, *, force: bool = False) -> None:
        """Rebuild only after invalidation; suppress unchanged public payloads."""
        if self._unloading or self._runtime_phase is RuntimePhase.STOPPING:
            return
        previous = self._last_public_snapshot
        now = dt_util.now().astimezone(UTC)
        # Counts and startup deadlines are cheap to compare and can change without
        # mutating a record. Alert mutations invalidate before any awaited work.
        if (
            not force
            and not self._public_snapshot_dirty
            and previous is not None
            and (
                self._public_snapshot_valid_until is None
                or now < self._public_snapshot_valid_until
            )
            and previous["tracked_count"] == self._tracked_count()
            and previous["startup"] == self._public_startup_status()
        ):
            return
        snapshot = self._build_public_snapshot()
        # Time alone can reveal a pending row, even before its queued timer runs.
        # Cache the next boundary only on rebuild; unchanged checks remain O(1).
        self._public_snapshot_valid_until = min(
            (
                record.visible_at.astimezone(UTC)
                for record in self.records.values()
                if record.status is AlertStatus.PENDING
                and record.visible_at is not None
                and record.visible_at.astimezone(UTC) > now
            ),
            default=None,
        )
        self._public_snapshot_dirty = False
        if not force and snapshot == previous:
            return
        self._last_public_snapshot = snapshot
        async_dispatcher_send(self.hass, SIGNAL_ALERTS_UPDATED)
