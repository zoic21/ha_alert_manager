"""Event-driven notification delivery, batching and reminder scheduling."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    EVENT_ALERT_ACKNOWLEDGED,
    EVENT_ALERT_RESOLVED,
    EVENT_ALERT_STARTED,
    EVENT_ALERT_UNACKNOWLEDGED,
    NOTIFICATION_BATCH_SECONDS,
    NOTIFICATION_STORAGE_KEY,
    NOTIFICATION_STORAGE_VERSION,
    SIGNAL_NOTIFICATION_LIFECYCLE,
    TRANSITION_SOURCES,
)
from .models import AlertRecord, AlertStatus
from .notifications import (
    NotificationManager,
    NotificationPolicy,
    matching_notification_policy,
    profile_matches_labels,
    resolve_notification_policy,
)
from .statistics import RuntimeStatistics

_LOGGER = logging.getLogger(__name__)

_RUNTIME_SAVE_DELAY_SECONDS = 1


@dataclass(slots=True)
class _NotificationItem:
    """Small immutable-enough lifecycle snapshot retained during batching."""

    alert_id: str
    entity_id: str
    name: str
    alert_type: str
    rule_id: str | None
    device_id: str | None
    device_name: str | None
    message: str | None
    condition: str | None
    detected_at: str | None = None
    labels: tuple[str, ...] = ()
    resolved_before_send: bool = False
    presentation: str = "standard"

    @classmethod
    def from_event(cls, data: Mapping[str, Any]) -> _NotificationItem | None:
        """Build a bounded item from a lifecycle payload."""
        alert_id = data.get("id")
        entity_id = data.get("entity_id")
        if not isinstance(alert_id, str) or not alert_id:
            return None
        if not isinstance(entity_id, str) or not entity_id:
            return None
        return cls(
            alert_id=alert_id,
            detected_at=_optional_text(data.get("detected_at")),
            entity_id=entity_id,
            name=_optional_text(data.get("name")) or entity_id,
            alert_type=_optional_text(data.get("type")) or "alert",
            rule_id=_optional_text(data.get("rule_id")),
            device_id=_optional_text(data.get("device_id")),
            device_name=_optional_text(data.get("device_name")),
            message=_optional_text(data.get("message")),
            condition=_optional_text(data.get("condition")),
            labels=tuple(data.get("labels", ())),
        )


@dataclass(slots=True)
class _RuntimeEntry:
    """Minimal per-profile occurrence state used across restarts."""

    next_reminder: datetime | None = None

    def as_dict(self) -> dict[str, str | None]:
        """Serialize one runtime entry."""
        return {
            "next_reminder": (
                self.next_reminder.astimezone(UTC).isoformat()
                if self.next_reminder is not None
                else None
            )
        }


@dataclass(slots=True)
class _PendingBatch:
    """One fixed-window batch; new items never extend its deadline."""

    items: dict[str, _NotificationItem] = field(default_factory=dict)
    cancel: Callable[[], None] | None = None


class NotificationRuntime:
    """Consume alert lifecycle events without coupling delivery to detection."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: Any,
        config_getter: Callable[[], dict[str, Any]],
        records_getter: Callable[[], dict[str, AlertRecord]],
        delivery: NotificationManager,
        record_notification: Callable[..., Awaitable[None]] | None = None,
        *,
        event_data: Callable[[AlertRecord], dict[str, Any]] | None = None,
        statistics: RuntimeStatistics | None = None,
        reminders_ready: Callable[[], bool] | None = None,
    ) -> None:
        """Initialize the independent notification component."""
        self.hass = hass
        self.entry = entry
        self._config_getter = config_getter
        self._records_getter = records_getter
        self._delivery = delivery
        self._event_data = event_data or AlertRecord.as_public_dict
        self._record_notification = record_notification
        self._reminders_ready = reminders_ready or (lambda: True)
        self._store = Store[dict[str, Any]](
            hass,
            NOTIFICATION_STORAGE_VERSION,
            NOTIFICATION_STORAGE_KEY,
            atomic_writes=True,
            serialize_in_event_loop=False,
        )
        self._entity_registry = er.async_get(hass)
        self._device_registry = dr.async_get(hass)
        # Lock order: manager._config_mutation_lock before _runtime_lock.
        # Never acquire the configuration lock from this lock or callbacks
        # awaited under it (including _record_notification): configuration
        # mutations await async_config_updated() while holding their lock.
        self._runtime_lock = asyncio.Lock()
        self._lifecycle_lock = asyncio.Lock()
        self._runtime: dict[str, dict[str, _RuntimeEntry]] = {}
        self.statistics = statistics if statistics is not None else RuntimeStatistics()
        self._persisted_runtime: dict[str, Any] = {"profiles": {}}
        self._label_cache: dict[str, frozenset[str]] = {}
        self._batches: dict[tuple[str, str], _PendingBatch] = {}
        self._unsubscribe: list[Callable[[], None]] = []
        self._reminder_cancel: Callable[[], None] | None = None
        self._reminder_refresh_handle: asyncio.Handle | None = None
        self._runtime_save_cancel: Callable[[], None] | None = None
        self._tasks: set[asyncio.Task[Any]] = set()
        self._unloading = False
        self._setup_complete = False
        self._accept_events = True
        self._events_pause_depth = 0
        self._event_generation = 0
        self._deferred_events: (
            list[tuple[str, dict[str, Any], int, frozenset[str]]] | None
        ) = None

    @contextmanager
    def events_deferred(self) -> Iterator[None]:
        """Release configuration-generated notifications only after commit."""
        previous = self._deferred_events
        events: list[tuple[str, dict[str, Any], int, frozenset[str]]] = []
        self._deferred_events = events
        try:
            yield
        finally:
            self._deferred_events = previous
        # Exceptions (including cancellation) skip delivery after the finally.
        for event_type, data, generation, tracked_profile_ids in events:
            self._queue_lifecycle_event(
                event_type, data, generation, tracked_profile_ids
            )

    @callback
    def pause_events(self) -> None:
        """Ignore lifecycle events manufactured by a configuration rebuild."""
        self._events_pause_depth += 1
        self._event_generation += 1
        self._accept_events = False

    @callback
    def resume_events(self) -> None:
        """Resume normal lifecycle consumption after runtime reconciliation."""
        self._events_pause_depth = max(0, self._events_pause_depth - 1)
        self._accept_events = not self._unloading and self._events_pause_depth == 0

    @contextmanager
    def events_paused(self) -> Iterator[None]:
        """Guarantee lifecycle consumption resumes after a config transaction."""
        self.pause_events()
        try:
            yield
        finally:
            self.resume_events()

    @callback
    def discard_batches(self) -> None:
        """Discard unsent batches after policies change or monitoring stops."""
        for batch in self._batches.values():
            if batch.cancel is not None:
                batch.cancel()
        self._batches.clear()

    async def async_discard_alerts(self, alert_ids: set[str]) -> None:
        """Forget alerts silently removed by their owning configuration."""
        if not alert_ids:
            return
        async with self._runtime_lock:
            if self._unloading:
                return
            runtime_changed = False
            for profile_runtime in self._runtime.values():
                for alert_id in alert_ids:
                    if profile_runtime.pop(alert_id, None) is not None:
                        runtime_changed = True
            for key, batch in tuple(self._batches.items()):
                for item_key, item in tuple(batch.items.items()):
                    if item.alert_id in alert_ids:
                        batch.items.pop(item_key, None)
                if batch.items:
                    continue
                if batch.cancel is not None:
                    batch.cancel()
                self._batches.pop(key, None)
            if runtime_changed:
                self._schedule_runtime_save()
                self._request_reminder_timer_refresh()

    async def async_setup(self) -> None:
        """Restore runtime state, then subscribe after initial alert evaluation."""
        async with self._lifecycle_lock:
            if self._unloading:
                return
            await self._async_load_runtime()
            if self._unloading:
                return
            unsubscribe = async_dispatcher_connect(
                self.hass,
                SIGNAL_NOTIFICATION_LIFECYCLE,
                self._lifecycle_event_received,
            )
            self._unsubscribe.append(unsubscribe)
            try:
                await self.async_config_updated()
            except BaseException:
                self._unsubscribe.remove(unsubscribe)
                unsubscribe()
                raise
            if self._unloading:
                self._unsubscribe.remove(unsubscribe)
                unsubscribe()
                return
            self._setup_complete = True

    @callback
    def begin_shutdown(self) -> None:
        """Stop accepting work before Home Assistant tears down integrations."""
        self._unloading = True
        self._event_generation += 1
        self._accept_events = False
        self._cancel_reminder_timer()
        self._cancel_runtime_save()
        self.discard_batches()

    async def async_unload(self) -> None:
        """Cancel owned listeners, timers and delivery tasks."""
        self.begin_shutdown()
        async with self._lifecycle_lock:
            for unsubscribe in self._unsubscribe:
                unsubscribe()
            self._unsubscribe.clear()
            for task in tuple(self._tasks):
                task.cancel()
            if self._tasks:
                await asyncio.gather(*self._tasks, return_exceptions=True)
            self._cancel_reminder_timer()
            self._cancel_runtime_save()
            self.discard_batches()
            if self._setup_complete:
                await self._async_save_runtime()

    async def async_config_updated(self, *, reset_reminders: bool = False) -> None:
        """Reconcile profile/reminder state without replaying active alerts."""
        async with self._runtime_lock:
            if self._unloading:
                return
            await self._async_config_updated_locked(reset_reminders=reset_reminders)

    async def _async_config_updated_locked(self, *, reset_reminders: bool) -> None:
        """Reconcile notification state while holding the runtime lock."""
        now = dt_util.now().astimezone(UTC)
        config = self._config_getter()
        self.statistics.retain_profiles(
            {profile["id"] for profile in config.get("notification_profiles", [])}
        )
        if not config.get("monitoring_enabled", True):
            self.discard_batches()
        profiles = {
            profile["id"]: profile
            for profile in config.get("notification_profiles", [])
            if profile.get("enabled")
        }
        records = self._records_getter()
        active_records = {
            alert_id: record
            for alert_id, record in records.items()
            if record.status is AlertStatus.ACTIVE
        }

        self._runtime = {
            profile_id: {
                alert_id: runtime
                for alert_id, runtime in self._runtime.get(profile_id, {}).items()
                if alert_id in active_records
            }
            for profile_id in profiles
        }
        for profile_id, profile in profiles.items():
            profile_runtime = self._runtime.setdefault(profile_id, {})
            for alert_id, record in active_records.items():
                labels = self._labels_for(
                    record.details.entity_id,
                    record.details.device_id,
                    record.details.labels,
                )
                if not profile_matches_labels(profile, labels):
                    profile_runtime.pop(alert_id, None)
                    continue
                policy = _policy_for_record(profile, record, labels)
                runtime = profile_runtime.setdefault(alert_id, _RuntimeEntry())
                if (
                    not config.get("monitoring_enabled", True)
                    or record.acknowledged
                    or policy.reminder_interval is None
                ):
                    runtime.next_reminder = None
                elif (
                    reset_reminders
                    or runtime.next_reminder is None
                    or runtime.next_reminder.astimezone(UTC) <= now
                ):
                    runtime.next_reminder = now + timedelta(
                        seconds=policy.reminder_interval
                    )
        self._cancel_runtime_save()
        await self._async_save_runtime()
        self._schedule_reminder_timer()

    @callback
    def _lifecycle_event_received(
        self, event_type: str, data: Mapping[str, Any]
    ) -> None:
        """Snapshot one trusted internal lifecycle signal without blocking."""
        if self._unloading or not self._accept_events:
            return
        config = self._config_getter()
        if not config.get("monitoring_enabled", True) or not any(
            profile.get("enabled")
            for profile in config.get("notification_profiles", [])
        ):
            return
        tracked_profile_ids: frozenset[str] = frozenset()
        alert_id = data.get("id")
        if event_type == EVENT_ALERT_RESOLVED and isinstance(alert_id, str):
            # A registry refresh can reconcile profiles before this queued task
            # acquires the runtime lock. Preserve the fact that a resolution was
            # tracked when its lifecycle signal was emitted.
            tracked_profile_ids = frozenset(
                profile["id"]
                for profile in config.get("notification_profiles", [])
                if isinstance(profile.get("id"), str)
                and (
                    alert_id in self._runtime.get(profile["id"], {})
                    or self._batch_contains(profile["id"], "started", alert_id)
                )
            )
        generation = self._event_generation
        self._queue_lifecycle_event(
            event_type, dict(data), generation, tracked_profile_ids
        )

    @callback
    def _queue_lifecycle_event(
        self,
        event_type: str,
        data: dict[str, Any],
        generation: int,
        tracked_profile_ids: frozenset[str],
    ) -> None:
        """Retain a transaction event or schedule its normal runtime handler."""
        if self._unloading or generation != self._event_generation:
            return
        if self._deferred_events is not None:
            self._deferred_events.append(
                (event_type, data, generation, tracked_profile_ids)
            )
            return
        self._create_task(
            self._async_handle_event(
                event_type,
                data,
                generation=generation,
                tracked_profile_ids=tracked_profile_ids,
            ),
            f"alert_manager notification {event_type}",
        )

    async def _async_handle_event(
        self,
        event_type: str,
        data: Mapping[str, Any],
        *,
        generation: int | None = None,
        tracked_profile_ids: frozenset[str] = frozenset(),
    ) -> None:
        """Route one lifecycle event into profile batches and reminder state."""
        async with self._runtime_lock:
            if self._unloading or (
                generation is not None and generation != self._event_generation
            ):
                return
            await self._async_handle_event_locked(
                event_type,
                data,
                tracked_profile_ids=tracked_profile_ids,
            )

    async def _async_handle_event_locked(
        self,
        event_type: str,
        data: Mapping[str, Any],
        *,
        tracked_profile_ids: frozenset[str] = frozenset(),
    ) -> None:
        """Apply one lifecycle event while holding the runtime lock."""
        item = _NotificationItem.from_event(data)
        if item is None:
            return
        config = self._config_getter()
        now = dt_util.now().astimezone(UTC)
        if item.rule_id is not None and not any(
            rule.get("id") == item.rule_id for rule in config.get("rules", [])
        ):
            # Deletion may have discarded the alert while this event waited
            # for the runtime lock. Never recreate its batches or reminders.
            return
        labels = self._labels_for(item.entity_id, item.device_id, item.labels)
        changed = False
        for profile in config.get("notification_profiles", []):
            if not profile.get("enabled"):
                continue
            profile_id = profile["id"]
            policy = matching_notification_policy(profile, label_ids=labels)
            tracks_alert = profile_id in tracked_profile_ids or (
                item.alert_id in self._runtime.get(profile_id, {})
            )
            if event_type == EVENT_ALERT_RESOLVED:
                tracks_alert = tracks_alert or self._batch_contains(
                    profile_id, "started", item.alert_id
                )
            if policy is None:
                if event_type != EVENT_ALERT_RESOLVED or not tracks_alert:
                    continue
                policy = resolve_notification_policy(profile, label_ids=labels)
            profile_item = replace(item, presentation=policy.presentation)
            if event_type == EVENT_ALERT_STARTED:
                runtime = self._runtime.setdefault(profile_id, {}).setdefault(
                    item.alert_id, _RuntimeEntry()
                )
                runtime.next_reminder = (
                    now + timedelta(seconds=policy.reminder_interval)
                    if policy.reminder_interval is not None
                    else None
                )
                if self._record_notification is not None:
                    if policy.notify_on_start:
                        await self._record_notification([item], profile, "matched", now)
                    if policy.reminder_interval is not None:
                        await self._record_notification(
                            [item], profile, "matched_reminder", now
                        )
                if policy.notify_on_start:
                    self._queue_batch(profile_id, "started", profile_item)
                changed = True
            elif event_type == EVENT_ALERT_RESOLVED:
                notify_resolved = policy.notify_on_resolved and not (
                    data.get("source") in TRANSITION_SOURCES
                    and (data.get("condition_params") or {}).get("resolution_reason")
                    == "automatic"
                )
                batch = self._batches.get((profile_id, "started"))
                pending = batch.items.get(item.alert_id) if batch else None
                if pending is not None and pending.detected_at == item.detected_at:
                    pending.resolved_before_send = notify_resolved
                elif notify_resolved:
                    self._queue_batch(profile_id, "resolved", profile_item)
                self._runtime.get(profile_id, {}).pop(item.alert_id, None)
                changed = True
            elif event_type == EVENT_ALERT_ACKNOWLEDGED:
                runtime = self._runtime.get(profile_id, {}).get(item.alert_id)
                if runtime is not None:
                    runtime.next_reminder = None
                    changed = True
            elif event_type == EVENT_ALERT_UNACKNOWLEDGED:
                runtime = self._runtime.setdefault(profile_id, {}).setdefault(
                    item.alert_id, _RuntimeEntry()
                )
                runtime.next_reminder = (
                    now + timedelta(seconds=policy.reminder_interval)
                    if policy.reminder_interval is not None
                    else None
                )
                if data.get("acknowledgement_expired") and policy.notify_on_start:
                    if self._record_notification is not None:
                        await self._record_notification([item], profile, "matched", now)
                    self._queue_batch(profile_id, "started", profile_item)
                changed = True
        if changed:
            self._schedule_runtime_save()
            self._request_reminder_timer_refresh()

    def _queue_batch(self, profile_id: str, kind: str, item: _NotificationItem) -> None:
        """Add an occurrence to a fixed collection window."""
        key = (profile_id, kind)
        batch = self._batches.setdefault(key, _PendingBatch())
        previous = batch.items.get(item.alert_id)
        if previous is not None and previous.detected_at != item.detected_at:
            # Keep the earlier occurrence until the original collection deadline.
            batch.items[f"{previous.alert_id}:{previous.detected_at}"] = previous
        batch.items[item.alert_id] = item
        if batch.cancel is not None:
            return

        @callback
        def timer_due(_now: datetime) -> None:
            current = self._batches.get(key)
            if current is not None:
                current.cancel = None
            if self._unloading:
                return
            self._create_task(
                self._async_flush_batch(profile_id, kind),
                f"alert_manager notification batch {profile_id} {kind}",
            )

        batch.cancel = async_track_point_in_utc_time(
            self.hass,
            timer_due,
            dt_util.now().astimezone(UTC)
            + timedelta(
                seconds=self._config_getter().get(
                    "notification_batch_delay", NOTIFICATION_BATCH_SECONDS
                )
            ),
        )

    def _batch_contains(self, profile_id: str, kind: str, alert_id: str) -> bool:
        """Return whether an alert is retained in one unsent batch."""
        batch = self._batches.get((profile_id, kind))
        return batch is not None and alert_id in batch.items

    async def _async_flush_batch(self, profile_id: str, kind: str) -> None:
        """Render and deliver one profile batch outside alert transitions."""
        if self._unloading:
            return
        batch = self._batches.pop((profile_id, kind), None)
        if batch is None or not batch.items:
            return
        try:
            profile = self._profile(profile_id)
        except ValueError:
            return
        items = list(batch.items.values())
        if kind == "started":
            active = [item for item in items if not item.resolved_before_send]
            recovered = [item for item in items if item.resolved_before_send]
            if active:
                await self._async_deliver_batch(profile, "started", active)
            if recovered:
                await self._async_deliver_batch(profile, "started_resolved", recovered)
        else:
            await self._async_deliver_batch(profile, kind, items)

    async def _async_deliver_batch(
        self, profile: dict[str, Any], kind: str, items: list[_NotificationItem]
    ) -> None:
        """Deliver and account for one homogeneous part of a collected batch."""
        for presentation in ("standard", "neutral"):
            selected = [item for item in items if item.presentation == presentation]
            if not selected:
                continue
            title, message = self._render_batch(kind, selected)
            if presentation == "neutral":
                title = self._delivery.text("neutral_title", "Notification")
            if self._unloading:
                return
            alert_type, click_url = self._batch_target(kind, selected)
            result = await self._delivery.async_send(
                targets=profile["targets"],
                title=title,
                message=message,
                click_url=click_url,
                alert_type=alert_type,
                kind="neutral" if presentation == "neutral" else kind,
            )
            await self._async_record_delivery(profile, kind, selected, result)

    async def _async_send_reminders(self) -> None:
        """Send due reminders grouped by profile and presentation."""
        async with self._runtime_lock:
            if self._unloading:
                return
            deliveries = await self._async_collect_due_reminders_locked()
        for profile, items in deliveries:
            await self._async_deliver_batch(profile, "reminder", items)

    async def _async_record_delivery(
        self,
        profile: dict[str, Any],
        kind: str,
        items: list[_NotificationItem],
        result: Mapping[str, Any],
    ) -> None:
        """Account for each occurrence only after at least one target succeeds."""
        delivered = result.get("delivered_targets")
        if not isinstance(delivered, list) or not delivered:
            return
        sent_at = dt_util.now().astimezone(UTC)
        if self._record_notification is not None:
            await self._record_notification(items, profile, kind, sent_at)
        await self._async_record_usage(profile["id"], result)

    async def _async_record_usage(
        self, profile_id: str, result: Mapping[str, Any]
    ) -> None:
        """Count one successful profile delivery in its current hourly bucket."""
        delivered = result.get("delivered_targets")
        if not isinstance(delivered, list) or not delivered:
            return
        async with self._runtime_lock:
            if self._unloading:
                return
            configured_ids = {
                profile["id"]
                for profile in self._config_getter().get("notification_profiles", [])
            }
            if profile_id not in configured_ids:
                return
            self.statistics.record_notification(profile_id)

    @callback
    def usage_snapshot(self) -> dict[str, dict[str, int]]:
        """Read shared, non-persistent per-profile hourly aggregates."""
        counts = self.statistics.snapshot()["notification_profiles"]
        return {
            "last_24h": {
                profile["id"]: counts.get(profile["id"], 0)
                for profile in self._config_getter().get("notification_profiles", [])
            }
        }

    async def _async_collect_due_reminders_locked(
        self,
    ) -> list[tuple[dict[str, Any], list[_NotificationItem]]]:
        """Advance due reminders atomically and return deliveries to perform."""
        self._reminder_cancel = None
        config = self._config_getter()
        if not config.get("monitoring_enabled", True) or not self._reminders_ready():
            return []
        now = dt_util.now().astimezone(UTC)
        records = self._records_getter()
        changed = False
        deliveries: list[tuple[dict[str, Any], list[_NotificationItem]]] = []
        for profile in config.get("notification_profiles", []):
            if not profile.get("enabled"):
                continue
            due_items: list[_NotificationItem] = []
            profile_runtime = self._runtime.get(profile["id"], {})
            for alert_id, runtime in list(profile_runtime.items()):
                if runtime.next_reminder is None or runtime.next_reminder > now:
                    continue
                record = records.get(alert_id)
                if (
                    record is None
                    or record.status is not AlertStatus.ACTIVE
                    or record.acknowledged
                ):
                    profile_runtime.pop(alert_id, None)
                    changed = True
                    continue
                labels = self._labels_for(
                    record.details.entity_id,
                    record.details.device_id,
                    record.details.labels,
                )
                if not profile_matches_labels(profile, labels):
                    profile_runtime.pop(alert_id, None)
                    changed = True
                    continue
                policy = _policy_for_record(profile, record, labels)
                if policy.reminder_interval is None:
                    runtime.next_reminder = None
                    changed = True
                    continue
                item = _NotificationItem.from_event(self._event_data(record))
                if item is not None:
                    due_items.append(replace(item, presentation=policy.presentation))
                runtime.next_reminder = now + timedelta(
                    seconds=policy.reminder_interval
                )
                changed = True
            if due_items:
                deliveries.append((profile, due_items))
        if changed:
            self._schedule_runtime_save()
        self._schedule_reminder_timer()
        return deliveries

    @callback
    def _request_reminder_timer_refresh(self) -> None:
        """Recompute the earliest deadline once per turn of lifecycle events."""
        if self._unloading or self._reminder_refresh_handle is not None:
            return
        self._reminder_refresh_handle = asyncio.get_running_loop().call_soon(
            self._schedule_reminder_timer
        )

    @callback
    def _schedule_reminder_timer(self) -> None:
        """Keep exactly one timer for the earliest reminder deadline."""
        self._cancel_reminder_timer()
        if (
            self._unloading
            or not self._config_getter().get("monitoring_enabled", True)
            or not self._reminders_ready()
        ):
            return
        deadlines = [
            runtime.next_reminder
            for profile_runtime in self._runtime.values()
            for runtime in profile_runtime.values()
            if runtime.next_reminder is not None
        ]
        if not deadlines:
            return

        @callback
        def timer_due(_now: datetime) -> None:
            self._reminder_cancel = None
            if not self._unloading:
                self._create_task(
                    self._async_send_reminders(),
                    "alert_manager notification reminders",
                )

        self._reminder_cancel = async_track_point_in_utc_time(
            self.hass, timer_due, min(deadlines).astimezone(UTC)
        )

    def _cancel_reminder_timer(self) -> None:
        """Cancel the shared reminder deadline if present."""
        if self._reminder_refresh_handle is not None:
            self._reminder_refresh_handle.cancel()
            self._reminder_refresh_handle = None
        if self._reminder_cancel is not None:
            self._reminder_cancel()
            self._reminder_cancel = None

    @callback
    def _schedule_runtime_save(self) -> None:
        """Coalesce a burst of runtime mutations into one storage write."""
        if self._unloading or self._runtime_save_cancel is not None:
            return

        @callback
        def timer_due(_now: datetime) -> None:
            self._runtime_save_cancel = None
            if not self._unloading:
                self._create_task(
                    self._async_flush_runtime_save(),
                    "alert_manager notification runtime save",
                )

        self._runtime_save_cancel = async_track_point_in_utc_time(
            self.hass,
            timer_due,
            dt_util.now().astimezone(UTC)
            + timedelta(seconds=_RUNTIME_SAVE_DELAY_SECONDS),
        )

    async def _async_flush_runtime_save(self) -> None:
        """Persist the latest coalesced snapshot under the runtime lock."""
        async with self._runtime_lock:
            if self._unloading:
                return
            await self._async_save_runtime()

    @callback
    def _cancel_runtime_save(self) -> None:
        """Cancel a pending coalesced write before a forced save."""
        if self._runtime_save_cancel is not None:
            self._runtime_save_cancel()
            self._runtime_save_cancel = None

    def _render_batch(
        self, kind: str, items: list[_NotificationItem]
    ) -> tuple[str, str]:
        """Render compact device-grouped notification text."""
        count = len(items)
        title_key = f"{kind}_title" if count == 1 else f"{kind}_title_plural"
        fallback = {
            "started": "New alert" if count == 1 else "{count} new alerts",
            "started_resolved": (
                "Alert occurred and resolved"
                if count == 1
                else "{count} alerts occurred and resolved"
            ),
            "resolved": "Back to normal" if count == 1 else "{count} alerts resolved",
            "reminder": "Alert reminder" if count == 1 else "Reminder: {count} alerts",
        }[kind]
        title = self._delivery.text(title_key, fallback).replace("{count}", str(count))
        grouped: dict[str, list[_NotificationItem]] = {}
        for item in items:
            key = (
                f"device:{item.device_id}"
                if item.device_id
                else f"entity:{item.entity_id}"
            )
            grouped.setdefault(key, []).append(item)
        lines: list[str] = []
        for grouped_items in grouped.values():
            first = grouped_items[0]
            name = first.device_name or first.name
            if kind == "started_resolved":
                details = "; ".join(
                    item.message or item.condition or item.alert_type
                    for item in grouped_items
                )
                summary = self._delivery.text(
                    "started_resolved_message", "{details} — back to normal"
                ).replace("{details}", details)
            elif first.presentation == "neutral" and kind != "resolved":
                summary = "; ".join(
                    item.message or item.condition or item.alert_type
                    for item in grouped_items
                )
            elif len(grouped_items) > 1:
                summary = self._delivery.text(
                    "grouped_resolved" if kind == "resolved" else "grouped_alerts",
                    "{count} alerts" + (" resolved" if kind == "resolved" else ""),
                ).replace("{count}", str(len(grouped_items)))
            elif kind == "resolved":
                summary = self._delivery.text(
                    "on_resolved",
                    "Return to normal",
                )
            else:
                summary = first.message or first.condition or first.alert_type
            lines.append(f"• {name} — {summary}")
        return title, "\n".join(lines)

    @staticmethod
    def _batch_target(
        kind: str, items: list[_NotificationItem]
    ) -> tuple[str | None, str]:
        """Share the common alert type between icon selection and navigation."""
        first = items[0]
        alert_type = first.alert_type
        if not all(item.alert_type == alert_type for item in items):
            alert_type = None
        if alert_type == "update_available":
            return alert_type, "/config"
        if kind in ("resolved", "started_resolved"):
            return alert_type, "/alert-manager/history"
        if len(items) == 1:
            return alert_type, f"/alert-manager?alert={quote(first.alert_id, safe='')}"
        return alert_type, "/alert-manager"

    def _profile(self, profile_id: str) -> dict[str, Any]:
        """Resolve one enabled profile or raise a stable API error."""
        for profile in self._config_getter().get("notification_profiles", []):
            if profile["id"] == profile_id:
                if not profile["enabled"]:
                    raise ValueError(f"Notification profile is disabled: {profile_id}")
                return profile
        raise ValueError(f"Unknown notification profile id: {profile_id}")

    def preview_profiles(
        self, entity_id: str, rule_labels: list[str]
    ) -> dict[str, list[dict[str, str]]]:
        """Resolve recipients for each lifecycle event without side effects."""
        labels = self._labels_for(entity_id, None, rule_labels, cache=False)
        profiles: dict[str, list[dict[str, str]]] = {
            "started": [],
            "reminder": [],
            "resolved": [],
        }
        for profile in self._config_getter().get("notification_profiles", []):
            policy = matching_notification_policy(profile, label_ids=labels)
            if policy is None:
                continue
            for kind, enabled in (
                ("started", policy.notify_on_start),
                ("reminder", policy.reminder_interval is not None),
                ("resolved", policy.notify_on_resolved),
            ):
                if enabled:
                    profiles[kind].append(
                        {"id": profile["id"], "name": profile["name"]}
                    )
        return profiles

    def _labels_for(
        self,
        entity_id: str,
        device_id: str | None,
        rule_labels: list[str] | tuple[str, ...] = (),
        *,
        cache: bool = True,
    ) -> frozenset[str]:
        """Cache the union of native entity and device labels without scans."""
        cache_key = f"{entity_id}|{device_id or ''}"
        if cache and cache_key in self._label_cache:
            return self._label_cache[cache_key].union(rule_labels)
        labels: set[str] = set()
        entity_entry = self._entity_registry.async_get(entity_id)
        labels.update(getattr(entity_entry, "labels", ()) or ())
        resolved_device_id = device_id or getattr(entity_entry, "device_id", None)
        if resolved_device_id:
            device = self._device_registry.async_get(resolved_device_id)
            labels.update(getattr(device, "labels", ()) or ())
        result = frozenset(labels)
        if cache:
            self._label_cache[cache_key] = result
        return result.union(rule_labels)

    @callback
    def registry_changed(self) -> None:
        """Invalidate derived labels from the manager's registry listener."""
        self._label_cache.clear()

    async def _async_load_runtime(self) -> None:
        """Load only valid bounded reminder state from the independent store."""
        try:
            raw = await self._store.async_load()
        except Exception:
            _LOGGER.exception("Unable to load Alert Manager notification runtime")
            return
        if not isinstance(raw, dict) or not isinstance(raw.get("profiles", {}), dict):
            return
        self._persisted_runtime = raw
        raw_profiles = raw.get("profiles", {})
        profile_ids = {
            profile["id"]
            for profile in self._config_getter().get("notification_profiles", [])
            if profile.get("enabled")
        }
        active_alert_ids = {
            alert_id
            for alert_id, record in self._records_getter().items()
            if record.status is AlertStatus.ACTIVE
        }
        for profile_id in profile_ids:
            raw_entries = raw_profiles.get(profile_id)
            if not isinstance(raw_entries, dict):
                continue
            entries: dict[str, _RuntimeEntry] = {}
            for alert_id in active_alert_ids:
                raw_entry = raw_entries.get(alert_id)
                if not isinstance(raw_entry, dict):
                    continue
                next_reminder = _parse_datetime(raw_entry.get("next_reminder"))
                entries[alert_id] = _RuntimeEntry(next_reminder=next_reminder)
            if entries:
                self._runtime[profile_id] = entries

    async def _async_save_runtime(self) -> None:
        """Persist minimal recipient state without touching AlertRecord."""
        payload = self._runtime_payload()
        if payload == self._persisted_runtime:
            return
        try:
            await self._store.async_save(payload)
        except Exception:
            _LOGGER.exception("Unable to persist Alert Manager notification runtime")
            return
        self._persisted_runtime = payload

    def _runtime_payload(self) -> dict[str, Any]:
        """Build the deterministic independent store payload."""
        return {
            "profiles": {
                profile_id: {
                    alert_id: runtime.as_dict()
                    for alert_id, runtime in sorted(entries.items())
                }
                for profile_id, entries in sorted(self._runtime.items())
                if entries
            },
        }

    def _create_task(self, coroutine: Any, name: str) -> None:
        """Track an integration-owned task so unload remains deterministic."""
        task = self.entry.async_create_task(self.hass, coroutine, name=name)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)


def _policy_for_record(
    profile: dict[str, Any], record: AlertRecord, labels: frozenset[str]
) -> NotificationPolicy:
    """Resolve a profile policy from authoritative alert metadata."""
    return resolve_notification_policy(
        profile,
        label_ids=labels,
    )


def _parse_datetime(value: Any) -> datetime | None:
    """Parse an aware stored datetime, ignoring malformed runtime data."""
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    return parsed.astimezone(UTC)


def _optional_text(value: Any) -> str | None:
    """Return bounded event text or null."""
    if not isinstance(value, str) or not value:
        return None
    return value[:1024]
