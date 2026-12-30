"""Event-driven alert detection manager composition root."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

from homeassistant.config_entries import SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED, EVENT_STATE_CHANGED
from homeassistant.core import CoreState, HassJob, HomeAssistant
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from .coherence import schedule_coherence_scans
from .entity_replacement import EntityReplacement
from .health import HealthSources
from .manager_analysis import HistoryAnalysis
from .manager_api import _ApiMixin
from .manager_recovery import ConfigRecovery
from .manager_runtime import _RuntimeMixin
from .manager_state import _StateMixin
from .manager_templates import _TemplatesMixin
from .manager_transitions import _TransitionsMixin
from .models import AlertHistoryEntry, AlertRecord, Rule
from .notification_runtime import NotificationRuntime
from .notifications import NotificationManager
from .packs import OCCURRENCE_PACKS, reset_pack_runtimes
from .runtime_phase import RuntimePhase
from .statistics import RuntimeStatistics
from .storage import (
    AlertManagerConfigBackupStorage,
    AlertManagerHistoryStorage,
    AlertManagerStorage,
    ConfigMigrationError,
    EntityRenameHistoryStorage,
)
from .transactions import (
    StartupReconciliationTransaction,
    async_finish_non_interruptible,
)
from .validation import validate_config

_LOGGER = logging.getLogger(__name__)

_STOPPING_CORE_STATES = frozenset(
    (CoreState.stopping, CoreState.final_write, CoreState.stopped)
)


class AlertManager(
    _RuntimeMixin,
    _TemplatesMixin,
    _ApiMixin,
    _StateMixin,
    _TransitionsMixin,
):
    """Own configuration, runtime records, listeners and timers."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        """Initialize the manager."""
        self.hass = hass
        self.entry = entry
        self.entity_replacement = EntityReplacement(hass)
        self.storage = AlertManagerStorage(hass)
        self.history_storage = AlertManagerHistoryStorage(hass)
        self.entity_rename_history = EntityRenameHistoryStorage(hass)
        self.config_backup_storage = AlertManagerConfigBackupStorage(hass)
        self._startup_reconciliation_snapshot = None
        self.statistics = RuntimeStatistics()
        self.notifications = NotificationManager(
            hass, lambda: self.config.get("notification_profiles", [])
        )
        self.notification_runtime = NotificationRuntime(
            hass,
            entry,
            lambda: (
                self._startup_reconciliation_snapshot.config
                if self._startup_reconciliation_snapshot is not None
                else self.config
            ),
            lambda: (
                self._startup_reconciliation_snapshot.state.records
                if self._startup_reconciliation_snapshot is not None
                else self.records
            ),
            self.notifications,
            self._async_record_notification,
            event_data=self._event_data,
            statistics=self.statistics,
            reminders_ready=lambda: (
                self._runtime_phase is RuntimePhase.RUNNING
                and self.hass.state is CoreState.running
            ),
        )
        self._entity_registry = er.async_get(hass)
        self._device_registry = dr.async_get(hass)
        self._area_registry = ar.async_get(hass)
        self._config_mutation_lock = asyncio.Lock()
        self._analysis = HistoryAnalysis(
            hass,
            entry,
            mutation_lock=self._config_mutation_lock,
            ready=self._periodic_check_ready,
            rules=lambda entity_id: (
                self._rules
                if entity_id is None
                else self._rules_by_entity.get(entity_id, ())
            ),
            record=lambda key: self.records.get(key),
            apply_batch=self._async_apply_history_batch,
            apply_single=self._async_apply_history_single,
        )
        self._deferred_bus_events: list[tuple[str, dict[str, Any]]] | None = None
        self._history_archive_lock = asyncio.Lock()
        self.config: dict[str, Any] = {}
        self.records: dict[str, AlertRecord] = {}
        self._record_ids_by_entity: dict[str, set[str]] = {}
        self.history: list[AlertHistoryEntry] = []
        self._pending_history: list[AlertHistoryEntry] = []
        self._administratively_removed: set[str] = set()
        self._rules: list[Rule] = []
        self._rules_by_entity: dict[str, list[Rule]] = {}
        self._init_transitions()
        self._variation_baselines: dict[str, float] = {}
        self._variation_baselines_dirty = False
        self._pack_runtime: dict[str, dict[str, Any]] = {}
        self._unsubscribers: list[Callable[[], None]] = []
        self._health = HealthSources(hass, self._health_changed)
        self._pack_entry_unsubscribers: dict[str, Callable[[], None]] = {}
        self._timers: dict[str, Callable[[], None]] = {}
        self._rule_next_evaluation: dict[str, datetime] = {}
        self._rule_recheck_timers: dict[str, Callable[[], None]] = {}
        self._queued_rule_rechecks: dict[str, set[str]] = {}
        self._pack_recheck_timers: dict[tuple[str, str], Callable[[], None]] = {}
        if self.hass.state is CoreState.running:
            self._runtime_phase = RuntimePhase.RUNNING
        elif self.hass.state in _STOPPING_CORE_STATES:
            self._runtime_phase = RuntimePhase.STOPPING
        else:
            self._runtime_phase = RuntimePhase.STARTING
        self._startup_reconciliation_timer: Callable[[], None] | None = None
        self._startup_reconciliation_deadline: datetime | None = None
        self._startup_reconciliation_scheduled = False
        self._startup_reconciliation_transaction: (
            StartupReconciliationTransaction | None
        ) = None
        self._automatic_tracked_entities: set[str] = set()
        self._init_device_tracking()
        self._custom_tracked_count = 0
        self._unloading = False
        self._periodic_check_running = False
        self._periodic_check_unsubscribe: Callable[[], None] | None = None
        self._last_public_snapshot: dict[str, Any] | None = None
        self._public_snapshot_dirty = True
        self._public_snapshot_valid_until: datetime | None = None
        self._pack_availability: dict[str, bool] = {}
        self._excluded_labels: frozenset[str] = frozenset()
        self._condition_translations: dict[str, str] = {}
        self._init_template_tracking()
        self._queued_evaluation_entities: set[str] = set()
        self._interrupted_pending: set[str] = set()
        self._queued_evaluation_collect_occurrences = False
        self._queued_expired_alert_ids: set[str] = set()
        self._queued_public_refresh = False
        self._evaluation_flush_scheduled = False
        self._registry_evaluation_scheduled = False
        self._registry_evaluation_entities: set[str] | None = None
        self._registry_evaluation_dirty = False
        self._pending_entity_renames: dict[str, str] = {}
        self._pack_refresh_scheduled = False
        self._pack_refresh_dirty = False
        self._coherence_schedule_unsubscribe: Callable[[], None] | None = None
        self._live_message_flush_timer: Callable[[], None] | None = None
        self._live_message_flush_pending = False
        self._pending_persistence_timer: Callable[[], None] | None = None
        self._pending_persistence_deadline: datetime | None = None
        self._immediate_state_save_required = False
        self._recovery = ConfigRecovery(
            hass,
            entry,
            self.config_backup_storage,
            mutation_lock=self._config_mutation_lock,
            stopping=lambda: self._stopping,
            export_backup=self._async_export_config_backup,
        )
        self._unverified_restored_alert_ids: set[str] = set()
        self._persistence_ready = False

    @property
    def _stopping(self) -> bool:
        """Reject new mutations and timers as soon as shutdown or unload starts."""
        return self._unloading or self._runtime_phase is RuntimePhase.STOPPING

    @property
    def _runtime_running(self) -> bool:
        """The runtime accepts live work after startup, until shutdown or unload."""
        return not self._unloading and self._runtime_phase is RuntimePhase.RUNNING

    @property
    def _monitoring_live(self) -> bool:
        """Allow live timers only when both the manager and HA are running."""
        return (
            self.monitoring_enabled
            and self._runtime_running
            and self.hass.state is CoreState.running
        )

    @property
    def _evaluation_allowed(self) -> bool:
        """State events may also be collected during startup reconciliation."""
        return (
            not self._unloading
            and self.monitoring_enabled
            and self._runtime_phase.can_evaluate
            and self.hass.state is CoreState.running
        )

    @property
    def recovery_active(self) -> bool:
        """Return whether startup rejected the persisted configuration."""
        return self._recovery.active

    async def async_get_recovery_status(self) -> dict[str, Any]:
        """Return the guard state and available backup metadata."""
        return await self._recovery.async_status()

    async def async_get_config_backup_download(self, backup_id: str) -> dict[str, str]:
        """Return a validated YAML export for the admin transport."""
        return await self._recovery.async_download(backup_id)

    async def async_restore_config_backup(self, backup_id: str) -> dict[str, Any]:
        """Restore through the same transaction as a complete YAML import."""
        return await self._recovery.async_restore(backup_id, self.async_import_config)

    async def async_create_config_backup(self) -> dict[str, Any]:
        """Rotate the shared backup list only while live configuration is valid."""
        if await self._recovery.async_create_if_due(manual=True) is None:
            raise ValueError("Configuration backup unavailable")
        return await self.async_get_recovery_status()

    async def async_create_config_backup_if_due(self) -> dict[str, Any] | None:
        """Create a validated backup if a daily export is due."""
        return await self._recovery.async_create_if_due()

    async def _async_initialize_config_backups(self) -> None:
        """Reconcile the backup deadline at startup."""
        await self._recovery.async_initialize()

    @property
    def monitoring_enabled(self) -> bool:
        """Return whether the main category currently evaluates anomalies."""
        return self.config.get("monitoring_enabled", True)

    @property
    def rules(self) -> list[Rule]:
        """Return validated rule objects."""
        return list(self._rules)

    async def async_setup(self) -> bool:
        """Load persisted state and start event-driven evaluation."""
        if self._runtime_phase is RuntimePhase.STOPPING:
            return False
        await self.entity_rename_history.async_load()
        records, migrated = await self._async_load_main_store()
        history_migrated = await self._async_load_history()
        self._variation_baselines = self.storage.variation_baselines
        self._pack_runtime = self.storage.pack_runtime
        occurrence_pack_ids = {pack.id for pack in OCCURRENCE_PACKS}
        runtime_pack_ids = {
            pack_id
            for pack_id in occurrence_pack_ids
            if self.config["automatic"][pack_id]["enabled"]
        }
        if set(self._pack_runtime) - runtime_pack_ids:
            self._pack_runtime = {
                pack_id: data
                for pack_id, data in self._pack_runtime.items()
                if pack_id in runtime_pack_ids
            }
            self.storage.pack_runtime = self._pack_runtime
            migrated = True
        await self._async_load_condition_translations()
        self.notifications.set_translations(self._condition_translations)
        self.records = records
        for record in records.values():
            if record.details.type not in occurrence_pack_ids:
                continue
            labels = self.config["automatic"][record.details.type]["label_ids"]
            if record.details.labels != labels:
                record.details.labels = list(labels)
                migrated = True
        self._unverified_restored_alert_ids = set(records)
        self._rebuild_record_index()
        if self._remove_own_rule_sources():
            migrated = True
        if self._remove_own_records():
            migrated = True
        self._rebuild_rule_index()
        if self._enrich_rule_metadata():
            migrated = True
        # From this point, config and records form a validated snapshot that can
        # safely compensate an in-flight startup write even if later setup work
        # is cancelled or fails.
        self._persistence_ready = not self.recovery_active
        if (
            self._runtime_phase is RuntimePhase.STOPPING
            or self.hass.state in _STOPPING_CORE_STATES
        ):
            self._begin_shutdown()
            return False
        self._refresh_pack_entry_listeners()
        self._pack_availability = self._current_pack_availability()
        self._refresh_tracking()
        if not self.monitoring_enabled and self._freeze_pending_alerts(dt_util.now()):
            migrated = True
        if self.hass.state is CoreState.running and (
            self._runtime_phase.is_startup
            or (self.storage.has_stored_snapshot and not self.recovery_active)
        ):
            # Establish the grace boundary before event listeners can schedule
            # registry or pack workers against a restored snapshot.
            self._runtime_phase = RuntimePhase.STARTUP_GRACE

        self._register_listeners()

        async with self._config_mutation_lock:
            if (
                self._runtime_phase is RuntimePhase.STOPPING
                or self.hass.state in _STOPPING_CORE_STATES
            ):
                self._begin_shutdown()
            elif self.hass.state is CoreState.running:
                if self._runtime_phase.is_startup or (
                    self.storage.has_stored_snapshot and not self.recovery_active
                ):
                    self._begin_startup_grace()
                    if migrated and not self.recovery_active:
                        await self._async_save_state()
                    self._publish_if_changed(force=True)
                else:
                    changed = await self.async_evaluate_all(save=False)
                    if not self.recovery_active and (migrated or changed):
                        await self._async_save_state()
            else:
                if migrated and not self.recovery_active:
                    await self._async_save_state()
                if self.hass.state is CoreState.running:
                    self._begin_startup_grace()
                elif self.hass.state in _STOPPING_CORE_STATES:
                    self._begin_shutdown()
                self._publish_if_changed(force=True)
        if self._runtime_phase is RuntimePhase.STOPPING:
            return False
        if history_migrated and not self.recovery_active:
            try:
                await self.history_storage.async_save(self.history)
            except Exception:
                _LOGGER.exception("Unable to persist migrated alert history")
        if self._runtime_phase is RuntimePhase.STOPPING:
            return False
        await self._recovery.async_sync_notification()
        if self._runtime_phase is RuntimePhase.STOPPING:
            return False
        await self._async_sync_monitoring_notification()
        if self._runtime_phase is RuntimePhase.STOPPING:
            return False
        self._refresh_coherence_schedule()
        await self._async_initialize_config_backups()
        if self._runtime_phase is RuntimePhase.STOPPING:
            return False
        await self.notification_runtime.async_setup()
        if self._runtime_phase is not RuntimePhase.STOPPING:
            self._periodic_check_unsubscribe = async_track_time_interval(
                self.hass, self._async_periodic_check, timedelta(minutes=10)
            )
        return self._runtime_phase is not RuntimePhase.STOPPING

    async def _async_load_main_store(self) -> tuple[dict[str, AlertRecord], bool]:
        """Validate configuration separately from the history store."""
        try:
            loaded_config, records, migrated = await self.storage.async_load()
            candidate = validate_config(loaded_config)
            self._validate_config_rule_sources(candidate)
        except Exception as err:
            _LOGGER.exception(
                "Stored configuration is unusable; starting with defaults without "
                "writing them"
            )
            self._recovery.enter()
            self.config = validate_config({})
            if self.storage.loaded_history_limit is not None:
                self.config["history_limit"] = self.storage.loaded_history_limit
            if isinstance(err, ConfigMigrationError):
                self.config["monitoring_enabled"] = False
            records = {}
            migrated = False
            self.storage.variation_baselines = {}
            self.storage.pack_runtime = {}
        else:
            self.config = candidate
        return records, migrated

    async def _async_load_history(self) -> bool:
        """Never allow a failed read to turn into a destructive empty save."""
        try:
            history, migrated = await self.history_storage.async_load()
        except Exception as err:
            raise ConfigEntryNotReady("Unable to load alert history") from err
        self.history = [self._shared_details(item) for item in history]
        if self.recovery_active:
            return False
        return self._trim_history() or migrated

    def _register_listeners(self) -> None:
        """Keep all successful subscriptions available to partial setup cleanup."""
        self._unsubscribers.append(self._health.stop)
        self._health.start(self.records.keys())
        self._unsubscribers.append(
            self.hass.bus.async_listen(EVENT_STATE_CHANGED, self._state_changed)
        )
        for event in (
            er.EVENT_ENTITY_REGISTRY_UPDATED,
            dr.EVENT_DEVICE_REGISTRY_UPDATED,
            lr.EVENT_LABEL_REGISTRY_UPDATED,
            ar.EVENT_AREA_REGISTRY_UPDATED,
        ):
            self._unsubscribers.append(
                self.hass.bus.async_listen(event, self._registry_changed)
            )
        self._unsubscribers.append(
            async_dispatcher_connect(
                self.hass, SIGNAL_CONFIG_ENTRY_CHANGED, self._config_entry_changed
            )
        )
        self._unsubscribers.append(
            self.hass.async_add_shutdown_job(
                HassJob(self._begin_shutdown, "alert_manager shutdown")
            )
        )
        if self.hass.state is not CoreState.running:
            self._unsubscribers.append(
                self.hass.bus.async_listen_once(
                    EVENT_HOMEASSISTANT_STARTED, self._home_assistant_started
                )
            )

    def _refresh_coherence_schedule(self) -> None:
        """Replace the optional low-frequency coherence scan listener."""
        if self._coherence_schedule_unsubscribe is not None:
            self._coherence_schedule_unsubscribe()
            self._coherence_schedule_unsubscribe = None
        if self._runtime_phase is RuntimePhase.STOPPING:
            return
        self._coherence_schedule_unsubscribe = schedule_coherence_scans(
            self.hass, self.config["coherence_schedule"]
        )

    async def async_unload(self) -> None:
        """Remove listeners and timers, persisting a final snapshot."""
        self._begin_shutdown()
        self._unloading = True

        async def persist_final_snapshot() -> None:
            """Drain any in-flight mutation and persist its rolled-back result."""
            try:
                await self.entity_rename_history.async_flush()
            except Exception:
                _LOGGER.exception("Unable to flush entity rename history during unload")
            async with self._config_mutation_lock:
                if self._persistence_ready and not self.recovery_active:
                    await self._async_save_state()

        try:
            try:
                # Always drain an in-flight mutation before tearing listeners
                # down. A reconciliation may already own the lock even though
                # the final setup side effects have not completed yet.
                await async_finish_non_interruptible(persist_final_snapshot())
            except Exception:
                _LOGGER.exception("Unable to persist Alert Manager during unload")
        finally:
            try:
                await self.notification_runtime.async_unload()
            finally:
                self._cancel_template_dependency_timers()
                self._cancel_all_pack_rechecks()
                self._cancel_pending_persistence_timer()
                self._recovery.cancel()
                if self._coherence_schedule_unsubscribe is not None:
                    self._coherence_schedule_unsubscribe()
                    self._coherence_schedule_unsubscribe = None
                for unsubscribe in self._unsubscribers:
                    unsubscribe()
                self._unsubscribers.clear()
                for unsubscribe in self._pack_entry_unsubscribers.values():
                    unsubscribe()
                self._pack_entry_unsubscribers.clear()
                self._cancel_all_timers()
                self._reset_transitions()
                reset_pack_runtimes(self.hass)
