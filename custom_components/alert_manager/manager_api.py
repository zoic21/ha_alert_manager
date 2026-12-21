"""Public Alert Manager API and configuration mutations."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from contextlib import nullcontext
from copy import deepcopy
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import partial, wraps
from typing import Any

from homeassistant.components.persistent_notification import (
    async_create as async_create_persistent_notification,
)
from homeassistant.components.persistent_notification import (
    async_dismiss as async_dismiss_persistent_notification,
)
from homeassistant.const import (
    ATTR_FRIENDLY_NAME,
    ATTR_UNIT_OF_MEASUREMENT,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import CoreState
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.translation import async_get_translations
from homeassistant.util import dt as dt_util

from .coherence_alert import COHERENCE_ALERT_ID, COHERENCE_ENTITY_ID
from .const import (
    ALERT_MANAGER_ENTITY_IDS,
    DATA_COHERENCE_RESULT,
    DOMAIN,
    HISTORY_SOURCES,
    MAX_HISTORY_LIMIT,
    MIN_HISTORY_LIMIT,
    MONITORING_NOTIFICATION_ID,
    SIGNAL_HISTORY_UPDATED,
    SIGNAL_MONITORING_UPDATED,
    TRANSITION_SOURCES,
    VARIATION_SOURCES,
)
from .history_statistics import aggregate_history
from .models import AlertHistoryEntry, AlertRecord, AlertStatus, Rule, calculate_due_at
from .packs import PACKS, PACKS_BY_ID, backups, integration_errors, reset_pack_runtimes
from .rule_evaluation import transition_value
from .runtime_phase import RuntimePhase
from .sequences import SequenceProgress
from .storage import StorageDurabilitySnapshot
from .transactions import async_finish_non_interruptible
from .validation import (
    merge_rule_update,
    validate_config,
    validate_config_update,
    validate_entity_id,
    validate_rule_count,
    validate_rule_payload,
    validate_rule_update_fields,
)
from .yaml_io import (
    dump_config_yaml,
    import_summary,
    parse_config_yaml,
    parse_configuration_field_yaml,
    parse_notification_profile_yaml,
    parse_rule_yaml,
    parse_rule_yaml_data,
    rule_to_yaml_data,
)

_LOGGER = logging.getLogger(__name__)

_DELETED_ENTITIES_LIMIT = 50


@dataclass(slots=True)
class _ConfigurationSnapshot:
    """In-memory state required to roll back one configuration transaction."""

    config: dict[str, Any]
    records: dict[str, AlertRecord]
    pending_history: list[AlertHistoryEntry]
    administratively_removed: set[str]
    sequence_progress: dict[str, SequenceProgress]
    transition_confirmed: dict[str, Any]
    transition_observations: dict[str, Any]
    variation_baselines: dict[str, float]
    variation_baselines_dirty: bool
    pack_runtime: dict[str, dict[str, Any]]
    pack_snapshots: dict[str, Any]
    unverified_restored_alert_ids: set[str]
    rule_template_render_info: dict[tuple[str, str], Any]
    rule_message_render_info: dict[tuple[str, str], Any]
    rule_next_evaluation: dict[str, datetime]
    rule_rechecks: set[str]
    storage_durability: StorageDurabilitySnapshot


def _serialize_config_mutation(
    method: Callable[..., Awaitable[Any]],
) -> Callable[..., Awaitable[Any]]:
    """Serialize a complete configuration transaction on one manager."""

    @wraps(method)
    async def locked(self: Any, *args: Any, **kwargs: Any) -> Any:
        async with self._config_mutation_lock:
            _ensure_runtime_mutable(self)
            if self.recovery_active and method.__name__ != "async_import_config":
                raise ValueError(
                    "Configuration recovery is required before making changes"
                )

            async def mutate() -> Any:
                with (
                    self.notification_runtime.events_deferred(),
                    self._bus_events_transaction(),
                    self.statistics.activity_transaction(),
                ):
                    return await method(self, *args, **kwargs)

            return await async_finish_non_interruptible(mutate())

    return locked


def _serialize_runtime_mutation(
    method: Callable[..., Awaitable[Any]],
) -> Callable[..., Awaitable[Any]]:
    """Serialize a non-configuration runtime transaction on one manager."""

    @wraps(method)
    async def locked(self: Any, *args: Any, **kwargs: Any) -> Any:
        async with self._config_mutation_lock:
            _ensure_runtime_mutable(self)
            return await async_finish_non_interruptible(method(self, *args, **kwargs))

    return locked


def _ensure_runtime_mutable(manager: Any) -> None:
    """Reject mutations after the shutdown boundary."""
    if manager._unloading or manager._runtime_phase is RuntimePhase.STOPPING:
        raise RuntimeError("Alert Manager is stopping")


def _variation_reference_signature(
    rule: Rule,
) -> tuple[bool, str, str | None, str | None]:
    """Return the rule fields that define one variation reference window."""
    return rule.enabled, rule.source, rule.attribute, rule.condition_template


def _inactivity_reference_signature(
    rule: Rule,
) -> tuple[bool, str, str | None, str, str | None]:
    """Return the rule fields that define one inactivity window."""
    return (
        rule.enabled,
        rule.source,
        rule.attribute,
        rule.operator,
        rule.condition_template,
    )


class _ApiMixin:
    """Expose the manager contract consumed by WebSocket, services and sensors."""

    def get_config(self) -> dict[str, Any]:
        """Return an independent configuration snapshot."""
        source = (
            self._startup_reconciliation_snapshot.config
            if self._startup_reconciliation_snapshot is not None
            else self.config
        )
        return deepcopy(source)

    def public_snapshot(self) -> dict[str, Any]:
        """Return active and pending lists without resolved history."""
        if (
            self._startup_reconciliation_snapshot is not None
            and self._last_public_snapshot is not None
        ):
            return deepcopy(self._last_public_snapshot)
        return self._build_public_snapshot()

    def frontend_snapshot(self) -> dict[str, Any]:
        """Include current registry identities without enlarging recorder attributes."""
        entity_ids = {}
        for default_id in sorted(ALERT_MANAGER_ENTITY_IDS):
            domain, _, unique_id = default_id.partition(".")
            entity_ids[default_id] = (
                self._entity_registry.async_get_entity_id(domain, DOMAIN, unique_id)
                or default_id
            )
        return {**self.public_snapshot(), "entity_ids": entity_ids}

    async def async_history_statistics_snapshot(self, days: int) -> dict[str, Any]:
        """Aggregate an immutable history snapshot outside the event loop."""
        return await self.hass.async_add_executor_job(
            aggregate_history, tuple(self.history), days, dt_util.now().astimezone(UTC)
        )

    async def async_history_snapshot(
        self, statistics_days: int | None = None
    ) -> dict[str, Any]:
        """Capture entries, retention and optional statistics before yielding."""
        entries = tuple(self.history)
        result: dict[str, Any] = self.get_history_config()
        if statistics_days is not None:
            result["statistics"] = await self.async_history_statistics_snapshot(
                statistics_days
            )
        events = await self.history_storage.async_serialize(entries)
        return {**result, "events": events, "count": len(events)}

    async def async_test_notification_profile(self, profile_id: str) -> dict[str, Any]:
        """Send a test without creating or changing any alert state."""
        return await self.notifications.async_test_profile(profile_id)

    async def _async_refresh_notification_runtime(
        self, *, reset_reminders: bool = False
    ) -> None:
        """Apply config changes without coupling them to alert persistence."""
        try:
            await self.notification_runtime.async_config_updated(
                reset_reminders=reset_reminders
            )
        except Exception:
            _LOGGER.exception("Unable to refresh Alert Manager notification runtime")

    @_serialize_config_mutation
    async def async_reconcile_coherence_alert(self) -> None:
        """Apply a published scan under the existing mutation/startup gate."""
        if not self.config.get("coherence_alert_enabled"):
            return
        previous = self._configuration_snapshot()
        try:
            await self.async_evaluate_entity(COHERENCE_ENTITY_ID)
        except BaseException:
            self._restore_configuration_snapshot(previous)
            raise

    async def async_test_rule(
        self, data: dict[str, Any], *, rule_id: str | None = None, history_days: int = 7
    ) -> dict[str, Any]:
        """Evaluate a complete draft rule without mutating manager state."""
        existing_rule: Rule | None = None
        if rule_id is None:
            validate_rule_count(len(self.config["rules"]) + 1)
            rule = validate_rule_payload(data)
        else:
            validate_rule_update_fields(data)
            existing = self.config["rules"][self._rule_index(rule_id)]
            existing_rule = Rule.from_dict(existing)
            rule = validate_rule_payload(
                merge_rule_update(existing, data), rule_id=rule_id
            )
        self._validate_rule_sources(rule)
        self._validate_rule_template(rule)

        if rule.source in HISTORY_SOURCES:
            return await self._async_test_analysis(rule, history_days)
        baseline_compatible = existing_rule is not None and (
            _variation_reference_signature(existing_rule)
            == _variation_reference_signature(rule)
        )
        inactivity_compatible = existing_rule is not None and (
            _inactivity_reference_signature(existing_rule)
            == _inactivity_reference_signature(rule)
        )

        results = [
            self._test_rule_entity(
                rule,
                entity_id,
                allow_runtime_baseline=baseline_compatible,
                allow_runtime_inactivity=inactivity_compatible,
            )
            for entity_id in rule.entity_ids
        ]
        return {
            "enabled": rule.enabled,
            "duration": rule.duration,
            "total": len(results),
            "matched_count": sum(item["status"] == "match" for item in results),
            "not_matched_count": sum(item["status"] == "no_match" for item in results),
            "indeterminate_count": sum(
                item["status"] == "indeterminate" for item in results
            ),
            "error_count": sum(item["status"] == "error" for item in results),
            "results": results,
        }

    def _test_rule_entity(
        self,
        rule: Rule,
        entity_id: str,
        *,
        allow_runtime_baseline: bool,
        allow_runtime_inactivity: bool,
    ) -> dict[str, Any]:
        """Return one compact rule test result for one selected entity."""
        state = self.hass.states.get(entity_id)
        profiles = self.notification_runtime.preview_profiles(entity_id, rule.label_ids)
        base = {
            "entity_id": entity_id,
            "notification_profiles": profiles["started"],
            "notification_reminder_profiles": profiles["reminder"],
            "notification_resolved_profiles": (
                []
                if rule.source in TRANSITION_SOURCES and rule.resolve_mode == "duration"
                else profiles["resolved"]
            ),
            "name": (
                state.attributes.get(ATTR_FRIENDLY_NAME, entity_id)
                if state is not None
                else entity_id
            ),
            "state": state.state if state is not None else None,
            "source": rule.source,
            "attribute": rule.attribute,
            "operator": (
                None if rule.source in ("jinja", "unchanged") else rule.operator
            ),
            "comparison_value": (
                None
                if rule.source in ("jinja", "unchanged") or rule.operator == "unchanged"
                else rule.value
            ),
            "duration": rule.duration,
            "unit": (
                state.attributes.get(ATTR_UNIT_OF_MEASUREMENT)
                if state is not None
                else None
            ),
        }
        if rule.source == "value_sequence":
            if state is None:
                return {**base, "status": "error", "reason": "entity_not_found"}
            if not self._is_base_eligible(entity_id):
                return {**base, "status": "error", "reason": "entity_disabled"}
            progress = self._sequence_progress.get(f"rule:{rule.id}:{entity_id}")
            if progress is None or progress.rule != rule:
                progress = SequenceProgress(rule)
            snapshot = progress.snapshot(state, dt_util.now())
            step = (
                rule.steps[progress.index] if progress.index < len(rule.steps) else None
            )
            return {
                **base,
                "status": "indeterminate",
                "reason": "sequence_required",
                "operator": step["operator"] if step else None,
                "comparison_value": step["value"] if step else None,
                "raw_value": transition_value(rule, state),
                "sequence": snapshot,
            }
        if rule.source in TRANSITION_SOURCES:
            return {
                **base,
                "status": "indeterminate",
                "reason": "transition_required",
            }
        if state is None:
            return {**base, "status": "error", "reason": "entity_not_found"}
        if not self._is_base_eligible(entity_id):
            return {**base, "status": "error", "reason": "entity_disabled"}
        if state.state == STATE_UNAVAILABLE:
            return {**base, "status": "no_match", "reason": "state_unavailable"}
        if state.state == STATE_UNKNOWN:
            return {**base, "status": "no_match", "reason": "state_unknown"}

        evaluation = self._evaluate_custom_rule(
            rule,
            state,
            dry_run=True,
            allow_runtime_baseline=allow_runtime_baseline,
        )
        message, message_error = (None, None)
        if evaluation.error_code is None and (
            rule.source not in VARIATION_SOURCES or evaluation.baseline is not None
        ):
            message, message_error = self._render_rule_message_for_test(
                rule, state, evaluation.value
            )
        status = (
            "indeterminate"
            if evaluation.error_code == "baseline_unavailable"
            else "error"
            if evaluation.error_code is not None
            else "match"
            if evaluation.result is True
            else "no_match"
        )
        result = {
            **base,
            "status": status,
            "raw_value": evaluation.raw_value,
            "value": evaluation.value,
            "comparison_result": evaluation.comparison_result,
            "jinja_result": evaluation.jinja_result,
            "final_result": evaluation.result,
            "baseline": evaluation.baseline,
            "message": message,
            "message_error": message_error,
            "reason": evaluation.error_code,
            "error_detail": evaluation.error_detail,
        }
        if rule.source in VARIATION_SOURCES:
            result["current_value"] = evaluation.raw_value
            result["variation"] = (
                evaluation.value if evaluation.baseline is not None else None
            )
        if rule.source == "unchanged" or rule.operator == "unchanged":
            result.update(
                self._test_rule_inactivity(
                    rule,
                    state,
                    allow_runtime=allow_runtime_inactivity,
                )
            )
        return result

    def _test_rule_inactivity(
        self, rule: Rule, state: Any, *, allow_runtime: bool
    ) -> dict[str, Any]:
        """Read the same inactivity reference available to normal evaluation."""
        reference = None
        if allow_runtime:
            record = self.records.get(f"rule:{rule.id}:{state.entity_id}")
            if record is not None:
                reference = record.detected_at
        if reference is None and rule.condition_template is None:
            if rule.source == "unchanged":
                reference = state.last_updated
            elif rule.source == "value" and rule.attribute is None:
                reference = getattr(state, "last_changed", state.last_updated)
        if reference is None:
            return {
                "unchanged_since": None,
                "unchanged_seconds": None,
                "duration_reached": None,
            }
        elapsed = max(
            0,
            int(
                (
                    dt_util.now().astimezone(UTC) - reference.astimezone(UTC)
                ).total_seconds()
            ),
        )
        return {
            "unchanged_since": reference.isoformat(),
            "unchanged_seconds": elapsed,
            "duration_reached": elapsed >= rule.duration,
        }

    def entity_renames_snapshot(self) -> dict[str, Any]:
        """Resolve more-info targets without changing historical identifiers."""
        renames = self.entity_rename_history.snapshot()
        for rename in renames:
            entry = self._entity_registry.async_get(
                rename["registry_entry_id"] or rename["new_entity_id"]
            )
            rename["current_entity_id"] = entry.entity_id if entry else None
        return {"renames": renames}

    async def async_coherence_snapshot(
        self, report: dict[str, Any] | None
    ) -> dict[str, Any] | None:
        """Attach correction targets from the existing rename history."""
        return await self.entity_replacement.async_coherence_report(
            report, self.entity_renames_snapshot()["renames"]
        )

    async def async_preview_coherence_corrections(
        self, scanned_at: str, row_indices: list[int]
    ) -> dict[str, Any]:
        """Resolve selections against the retained report, never client file paths."""
        report = self.hass.data.get(DATA_COHERENCE_RESULT)
        if report is None or report["scanned_at"] != scanned_at:
            raise ValueError("replacement_preview_stale")
        if not row_indices or any(
            index < 0 or index >= len(report["results"]) for index in row_indices
        ):
            raise ValueError("replacement_selection_invalid")
        return await self.entity_replacement.async_preview_corrections(
            [report["results"][index] for index in sorted(set(row_indices))],
            self.entity_renames_snapshot()["renames"],
        )

    def deleted_entities_snapshot(self) -> dict[str, Any]:
        """Return the newest deleted entities still retained by Home Assistant."""
        entries = sorted(
            self._entity_registry.deleted_entities.values(),
            key=lambda entry: entry.modified_at,
            reverse=True,
        )
        return {
            "entities": [
                {
                    "entity_id": entry.entity_id,
                    "name": entry.name,
                    "platform": entry.platform,
                    "deleted_at": entry.modified_at.isoformat(),
                }
                for entry in entries[:_DELETED_ENTITIES_LIMIT]
            ],
        }

    def get_history_config(self) -> dict[str, int | bool]:
        """Return the bounded retention setting independently from YAML config."""
        limit = self.config["history_limit"]
        return {"retention_limit": limit, "enabled": limit > 0}

    @_serialize_config_mutation
    async def async_set_history_limit(self, limit: int) -> dict[str, int | bool]:
        """Persist a new retention limit and immediately remove oldest excess."""
        if isinstance(limit, bool) or not isinstance(limit, int):
            raise ValueError("retention_limit must be an integer")
        if not MIN_HISTORY_LIMIT <= limit <= MAX_HISTORY_LIMIT:
            raise ValueError(
                f"retention_limit must be between {MIN_HISTORY_LIMIT} and "
                f"{MAX_HISTORY_LIMIT}"
            )
        if limit == self.config["history_limit"]:
            return self.get_history_config()

        async with self._history_archive_lock:
            previous_config = deepcopy(self.config)
            previous_history = list(self.history)
            previous_pending = list(self._pending_history)
            self.config["history_limit"] = limit
            if limit == 0:
                self._pending_history = []
            history_changed = self._trim_history()
            history_saved = False
            try:
                if history_changed:
                    await self.history_storage.async_save(self.history)
                    history_saved = True
                await self._async_save_main_store()
            except BaseException:
                self.config = previous_config
                self.history = previous_history
                self._pending_history = previous_pending
                if history_saved:
                    try:
                        await self.history_storage.async_save(previous_history)
                    except Exception:
                        _LOGGER.exception(
                            "Unable to restore alert history "
                            "after retention update failure"
                        )
                raise
        async_dispatcher_send(self.hass, SIGNAL_HISTORY_UPDATED)
        return self.get_history_config()

    @_serialize_runtime_mutation
    async def async_clear_history(self) -> dict[str, Any]:
        """Delete history only, preserving every current runtime record."""
        async with self._history_archive_lock:
            await self.history_storage.async_save([])
            self.history = []
            self._pending_history = []
        async_dispatcher_send(self.hass, SIGNAL_HISTORY_UPDATED)
        return await self.async_history_snapshot()

    @_serialize_runtime_mutation
    async def async_delete_history(self, event_ids: list[str]) -> dict[str, Any]:
        """Delete selected occurrences without changing live alerts or new archives."""
        selected = set(event_ids)
        async with self._history_archive_lock:
            remaining = [e for e in self.history if e.event_id not in selected]
            changed = len(remaining) != len(self.history)
            if changed:
                await self.history_storage.async_save(remaining)
                self.history = remaining
        if changed:
            async_dispatcher_send(self.hass, SIGNAL_HISTORY_UPDATED)
        return await self.async_history_snapshot()

    @_serialize_config_mutation
    async def async_set_monitoring(self, enabled: bool) -> bool:
        """Persistently suspend or resume the main monitoring category."""
        if not isinstance(enabled, bool):
            raise ValueError("Monitoring state must be a boolean")
        if enabled == self.monitoring_enabled:
            if enabled:
                async_dismiss_persistent_notification(
                    self.hass, MONITORING_NOTIFICATION_ID
                )
            return False

        with self.notification_runtime.events_paused():
            previous = self._configuration_snapshot()
            self.config["monitoring_enabled"] = enabled
            try:
                self._apply_monitoring_change(enabled)
                self._reset_analysis_schedule()
                if enabled:
                    await self.async_evaluate_all(
                        save=False,
                        publish=False,
                        emit_events=False,
                    )
                await self._async_save_state()
            except BaseException:
                self._restore_configuration_snapshot(previous)
                raise

            self.notification_runtime.discard_batches()
            if enabled:
                async_dismiss_persistent_notification(
                    self.hass, MONITORING_NOTIFICATION_ID
                )
                self._emit_resume_events(previous.records)
            else:
                reset_pack_runtimes(self.hass)
                self._cancel_all_pack_rechecks()
                self._cancel_all_timers()
            self._refresh_tracking()
            await self._async_refresh_notification_runtime(reset_reminders=True)
        self._publish_if_changed(force=True)
        async_dispatcher_send(self.hass, SIGNAL_MONITORING_UPDATED)
        return True

    def _apply_monitoring_change(self, enabled: bool) -> None:
        """Share pause/resume bookkeeping between the switch and full imports."""
        if enabled:
            self._resume_pending_alerts(dt_util.now())
        else:
            self._freeze_pending_alerts(dt_util.now())
            self._clear_rule_intervals()
            self._clear_sequences()
            self._transition_observations.clear()
            self._transition_confirmed.clear()
            self._clear_variation_baselines()
            self._pack_runtime.clear()

    async def _async_sync_monitoring_notification(self) -> None:
        """Keep one localized persistent startup warning in sync."""
        if self.recovery_active:
            async_dismiss_persistent_notification(self.hass, MONITORING_NOTIFICATION_ID)
            return
        if self.monitoring_enabled:
            async_dismiss_persistent_notification(self.hass, MONITORING_NOTIFICATION_ID)
            return
        try:
            resources = await async_get_translations(
                self.hass,
                self.hass.config.language,
                "config_panel",
                integrations=[DOMAIN],
            )
        except Exception:  # pragma: no cover - Home Assistant loader failure
            _LOGGER.exception("Unable to load persistent notification translations")
            resources = {}
        prefix = f"component.{DOMAIN}.config_panel.monitoring"
        title = resources.get(
            f"{prefix}.notification_title", "Alert Manager monitoring disabled"
        )
        message = resources.get(
            f"{prefix}.notification_message",
            "Alert Manager monitoring is disabled. Turn on “Alert Manager "
            "Monitoring” to resume alert detection.",
        )
        async_create_persistent_notification(
            self.hass,
            message,
            title=title,
            notification_id=MONITORING_NOTIFICATION_ID,
        )

    def _emit_resume_events(
        self, previous_records: dict[str, AlertRecord], *, emit_events: bool = True
    ) -> None:
        """Count committed transitions; an ordinary import keeps events silent."""
        now = dt_util.now()
        for alert_id, previous in previous_records.items():
            current = self.records.get(alert_id)
            if current is None:
                if alert_id == COHERENCE_ALERT_ID and not self.config.get(
                    "coherence_alert_enabled"
                ):
                    continue
                if previous.status is AlertStatus.ACTIVE:
                    if emit_events:
                        self._fire_resolved(previous, now)
                    else:
                        self.statistics.record_activity("resolutions")
                continue
            if (
                previous.status is AlertStatus.PENDING
                and current.status is AlertStatus.ACTIVE
            ):
                if emit_events:
                    self._fire_started(current)
                else:
                    self.statistics.record_activity("activations")
        for alert_id, current in self.records.items():
            previous = previous_records.get(alert_id)
            self._count_pending_transition(
                current, previous.status if previous is not None else None
            )
            if (
                alert_id not in previous_records
                and current.status is AlertStatus.ACTIVE
            ):
                if emit_events:
                    self._fire_started(current)
                else:
                    self.statistics.record_activity("activations")

    def get_packs(self) -> list[dict[str, Any]]:
        """Return backend-owned pack metadata with current availability."""
        packs = [pack.as_public_dict(self.hass) for pack in PACKS]
        for pack in packs:
            for field in pack.get("config_fields", ()):
                if field["type"] == "config_entries":
                    field["options"] = integration_errors.entry_options(self.hass)
        return packs

    async def async_validate_rule_yaml(
        self, raw_yaml: str, *, rule_id: str | None = None
    ) -> dict[str, Any]:
        """Parse one YAML rule through the same validator as the visual form."""
        data = await self.hass.async_add_executor_job(
            partial(parse_rule_yaml_data, raw_yaml, rule_id=rule_id)
        )
        try:
            rule = validate_rule_payload(data, rule_id=rule_id)
        except TypeError as err:
            raise ValueError(f"Invalid rule: {err}") from err
        self._validate_rule_sources(rule)
        self._validate_rule_template(rule)
        return rule_to_yaml_data(rule)

    async def async_validate_configuration_field_yaml(
        self, raw_yaml: str, field_id: str, pack_id: str | None = None
    ) -> Any:
        """Validate a scoped drawer draft off the event loop; do not save it."""
        return await self.hass.async_add_executor_job(
            parse_configuration_field_yaml, raw_yaml, field_id, pack_id
        )

    async def async_validate_notification_profile_yaml(
        self, raw_yaml: str, profile_id: str
    ) -> dict[str, Any]:
        """Parse and validate a profile off the event loop without mutations."""
        return await self.hass.async_add_executor_job(
            parse_notification_profile_yaml, raw_yaml, profile_id
        )

    async def async_export_config_yaml(self) -> str:
        """Return a deterministic, runtime-free YAML configuration export."""
        if self.recovery_active:
            raise ValueError("Restore or import a configuration before exporting")
        return await self.hass.async_add_executor_job(
            dump_config_yaml, self.get_config()
        )

    async def async_preview_config_import(self, raw_yaml: str) -> dict[str, Any]:
        """Validate an import without touching the active configuration."""
        candidate = await self.hass.async_add_executor_job(
            parse_config_yaml, raw_yaml, deepcopy(self.config["rules"])
        )
        self._validate_config_rule_sources(candidate)
        return import_summary(candidate)

    async def async_reevaluate_alert(self, alert_id: str) -> bool:
        """Reevaluate an alert's entity using the normal lifecycle."""
        async with self._config_mutation_lock:
            _ensure_runtime_mutable(self)
            record = self.records.get(alert_id)
            progress = self._sequence_progress.get(alert_id)
            if record is None and (progress is None or not progress.is_pending):
                raise ValueError(f"Unknown or resolved alert id: {alert_id}")
            if not self._periodic_check_ready():
                raise ValueError("Alert reevaluation requires running monitoring")
            if not record or record.details.source not in HISTORY_SOURCES:
                entity_id = (
                    record.details.entity_id if record else alert_id.rsplit(":", 1)[1]
                )
                self._cancel_rule_interval(alert_id)
                await async_finish_non_interruptible(
                    self.async_evaluate_entity(entity_id)
                )
                return alert_id in self.records or bool(
                    (progress := self._sequence_progress.get(alert_id))
                    and progress.is_pending
                )
        # Never wait for the Recorder queue while holding the mutation lock.
        return await self._async_recheck_analysis(alert_id, record)

    async def async_acknowledge(
        self,
        alert_id: str,
        actor: str | None,
        *,
        actor_type: str | None = None,
        actor_user_id: str | None = None,
    ) -> bool:
        """Acknowledge one active alert and persist before publishing it."""
        return bool(
            await self.async_set_acknowledgements(
                [alert_id],
                True,
                actor,
                actor_type=actor_type,
                actor_user_id=actor_user_id,
            )
        )

    async def async_unacknowledge(
        self,
        alert_id: str,
        actor: str | None,
        *,
        actor_type: str | None = None,
        actor_user_id: str | None = None,
    ) -> bool:
        """Remove acknowledgement from one active alert idempotently."""
        return bool(
            await self.async_set_acknowledgements(
                [alert_id],
                False,
                actor,
                actor_type=actor_type,
                actor_user_id=actor_user_id,
            )
        )

    @_serialize_runtime_mutation
    async def async_set_acknowledgements(
        self,
        alert_ids: list[str],
        acknowledged: bool,
        actor: str | None,
        duration: int | None = None,
        actor_type: str | None = None,
        actor_user_id: str | None = None,
    ) -> list[str]:
        """Apply one durable acknowledgement transaction to several alerts."""
        if duration is not None and (
            not acknowledged
            or type(duration) is not int
            or not 1 <= duration <= 31536000
        ):
            raise ValueError("Acknowledgement duration must be 1-31536000 seconds")
        records = [
            self._active_record_for_service(alert_id)
            for alert_id in dict.fromkeys(alert_ids)
        ]
        return await self._async_apply_acknowledgements(
            records,
            acknowledged,
            actor,
            duration=duration,
            actor_type=actor_type,
            actor_user_id=actor_user_id,
        )

    async def _async_apply_acknowledgements(
        self,
        records: list[AlertRecord],
        acknowledged: bool,
        actor: str | None,
        *,
        duration: int | None = None,
        actor_type: str | None = None,
        actor_user_id: str | None = None,
        expired: bool = False,
    ) -> list[str]:
        """Persist acknowledgement changes while the runtime mutation lock is held."""
        changes = [
            record
            for record in records
            if record.acknowledged != acknowledged
            or (
                acknowledged
                and (duration is not None or record.acknowledged_until is not None)
            )
        ]
        if not changes:
            return []
        now = dt_util.now()
        previous = [
            (
                record,
                record.acknowledged,
                record.acknowledged_at,
                record.acknowledged_by,
                record.acknowledged_until,
                record.acknowledgement_history,
            )
            for record in changes
        ]
        for record in changes:
            self._public_snapshot_dirty = True
            record.record_acknowledgement(
                acknowledged,
                now,
                actor,
                expired=expired,
                actor_type=actor_type,
                actor_user_id=actor_user_id,
            )
            if acknowledged:
                record.acknowledged = True
                record.acknowledged_at = now
                record.acknowledged_by = actor
                record.acknowledged_until = (
                    calculate_due_at(now, duration) if duration is not None else None
                )
            else:
                record.clear_acknowledgement()
        try:
            await self._async_save_state()
        except BaseException:
            for (
                record,
                was_acknowledged,
                previous_at,
                previous_by,
                previous_until,
                previous_history,
            ) in previous:
                record.acknowledged = was_acknowledged
                record.acknowledged_at = previous_at
                record.acknowledged_by = previous_by
                record.acknowledged_until = previous_until
                record.acknowledgement_history = previous_history
            raise
        self._publish_if_changed()
        for (
            record,
            was_acknowledged,
            previous_at,
            previous_by,
            _previous_until,
            _previous_history,
        ) in previous:
            self._schedule_timer(record)
            if acknowledged:
                if not was_acknowledged:
                    self.statistics.record_activity("acknowledgments")
                self._fire_acknowledged(record)
            else:
                self._fire_unacknowledged(
                    record, now, actor, previous_at, previous_by, expired=expired
                )
        return [record.details.id for record in changes]

    @_serialize_runtime_mutation
    async def _async_expire_acknowledgement(
        self, record: AlertRecord, deadline: datetime
    ) -> None:
        """Expire only the occurrence and deadline that scheduled this callback."""
        if (
            self.records.get(record.details.id) is not record
            or not record.acknowledged
            or record.acknowledged_until is None
            or record.acknowledged_until.astimezone(UTC) != deadline.astimezone(UTC)
            or not self.monitoring_enabled
            or self._runtime_phase is not RuntimePhase.RUNNING
            or self.hass.state is not CoreState.running
        ):
            return
        now = dt_util.now()
        if record.expires_at is not None and record.expires_at.astimezone(
            UTC
        ) <= now.astimezone(UTC):
            self._schedule_timer(record, acknowledgement_retry_at=record.expires_at)
            return
        if now.astimezone(UTC) < deadline.astimezone(UTC):
            self._schedule_timer(record)
            return
        try:
            await self._async_apply_acknowledgements(
                [record], False, None, expired=True
            )
        except Exception:
            _LOGGER.exception(
                "Unable to expire acknowledgement for %s", record.details.id
            )
            self._schedule_timer(
                record, acknowledgement_retry_at=calculate_due_at(dt_util.now(), 60)
            )

    def _active_record_for_service(self, alert_id: str) -> AlertRecord:
        """Resolve an exact active alert or raise a clear service error."""
        record = self.records.get(alert_id)
        if record is None:
            raise ValueError(f"Unknown or resolved alert id: {alert_id}")
        if record.status is AlertStatus.PENDING:
            raise ValueError(f"Pending alert cannot be acknowledged: {alert_id}")
        return record

    @_serialize_config_mutation
    async def async_update_config(self, changes: dict[str, Any]) -> dict[str, Any]:
        """Validate, atomically persist and immediately apply config changes."""
        return await self._async_update_config(changes)

    @_serialize_config_mutation
    async def async_ignore_coherence_entity(self, entity_id: str) -> list[str]:
        """Add an exact entity ID to the persisted coherence exclusions."""
        entity_id = validate_entity_id(entity_id)
        key = "coherence_ignored_entity_references"
        config = await self._async_update_config({key: [*self.config[key], entity_id]})
        return config[key]

    async def _async_update_config(self, changes: dict[str, Any]) -> dict[str, Any]:
        """Apply a partial update under the configuration mutation lock."""
        validate_config_update(changes)
        changes = dict(changes)
        if "rules" in changes:
            raise ValueError("Rules must be changed through the rules API")
        candidate = _deep_merge(self.get_config(), changes)
        for pack_id, pack_changes in changes.get("automatic", {}).items():
            for field in PACKS_BY_ID[pack_id].config_fields:
                if field.type.endswith("_map") and field.id in pack_changes:
                    candidate["automatic"][pack_id][field.id] = deepcopy(
                        pack_changes[field.id]
                    )
        candidate["rules"] = self.config["rules"]
        candidate = validate_config(candidate)
        if candidate == self.config:
            return self.get_config()
        changed_keys = {key for key in candidate if candidate[key] != self.config[key]}
        labels_changed = {
            pack.id
            for pack in PACKS
            if candidate["automatic"][pack.id].get("label_ids", [])
            != self.config["automatic"][pack.id].get("label_ids", [])
        }
        detection_keys = changed_keys.copy()
        if "automatic" in detection_keys and all(
            {
                key: value
                for key, value in candidate["automatic"][pack.id].items()
                if key != "label_ids"
            }
            == {
                key: value
                for key, value in self.config["automatic"][pack.id].items()
                if key != "label_ids"
            }
            for pack in PACKS
        ):
            detection_keys.remove("automatic")
        detection_changed = bool(
            detection_keys
            - {
                "coherence_schedule",
                "coherence_scan_esphome",
                "coherence_report_disabled_entities",
                "coherence_alert_enabled",
                "coherence_ignored_entity_references",
                "pending_display_delay",
                "notification_profiles",
                "notification_batch_delay",
                "history_limit",
            }
        )
        coherence_schedule_changed = (
            candidate["coherence_schedule"] != self.config["coherence_schedule"]
        )
        notification_profiles_changed = candidate[
            "notification_profiles"
        ] != self.config.get("notification_profiles", [])
        coherence_alert_changed = "coherence_alert_enabled" in changed_keys
        notification_events_paused = (
            candidate["monitoring_enabled"] != self.monitoring_enabled
            or notification_profiles_changed
            or bool(labels_changed)
        )
        event_pause = (
            self.notification_runtime.events_paused()
            if notification_events_paused
            else nullcontext()
        )
        with event_pause:
            previous = self._configuration_snapshot()
            try:
                self.config = candidate
                self._refresh_config_caches()
                if not self.monitoring_enabled and previous.config.get(
                    "monitoring_enabled", True
                ):
                    self._clear_variation_baselines()
                if detection_changed:
                    self._rebuild_rule_index()
                    self._reconcile_flapping_settings()
                if detection_changed:
                    await self.async_evaluate_all(save=False, publish=False)
                if coherence_alert_changed:
                    if not candidate["coherence_alert_enabled"]:
                        self._pop_record(COHERENCE_ALERT_ID)
                        self._cancel_timer(COHERENCE_ALERT_ID)
                    else:
                        await self.async_evaluate_entity(
                            COHERENCE_ENTITY_ID, save=False, publish=False
                        )
                if labels_changed:
                    self._public_snapshot_dirty = True
                    for record in self.records.values():
                        if record.details.type in labels_changed:
                            record.details.labels = list(
                                candidate["automatic"][record.details.type]["label_ids"]
                            )
                if "pending_display_delay" in changed_keys:
                    self._reschedule_hidden_pending_visibility(dt_util.now())
                await self._async_save_state()
            except BaseException:
                self._restore_configuration_snapshot(previous)
                raise
            if notification_profiles_changed or labels_changed:
                self.notification_runtime.discard_batches()
            if coherence_alert_changed and not candidate["coherence_alert_enabled"]:
                await self.notification_runtime.async_discard_alerts(
                    {COHERENCE_ALERT_ID}
                )
            if (
                detection_changed
                or notification_profiles_changed
                or labels_changed
                or coherence_alert_changed
            ):
                await self._async_refresh_notification_runtime(
                    reset_reminders=notification_events_paused
                )
        if coherence_schedule_changed:
            self._refresh_coherence_schedule()
        self._publish_if_changed()
        return self.get_config()

    @_serialize_config_mutation
    async def async_import_config(self, raw_yaml: str) -> dict[str, Any]:
        """Replace configuration through one validated, recoverable transaction."""
        candidate = await self.hass.async_add_executor_job(
            parse_config_yaml, raw_yaml, deepcopy(self.config["rules"])
        )
        candidate["history_limit"] = self.config["history_limit"]
        self._validate_config_rule_sources(candidate)
        summary = import_summary(candidate)
        if (
            not self.recovery_active
            and candidate != self.config
            and all(
                candidate[key] == self.config[key]
                for key in candidate
                if key != "rules"
            )
            and (
                imported_rules := [Rule.from_dict(rule) for rule in candidate["rules"]]
            )
            == self._rules
        ):
            # A label-only import is one metadata transaction; do not
            # reconcile conditions, template dependencies or lifecycle timers.
            replacements = [
                (index, old_rule, rule)
                for index, (old_rule, rule) in enumerate(
                    zip(self._rules, imported_rules, strict=True)
                )
                if old_rule.label_ids != rule.label_ids
            ]
            previous = self._configuration_snapshot()
            try:
                self.config = candidate
                self._refresh_config_caches()
                for index, _old_rule, rule in replacements:
                    self._replace_rule_presentation(index, rule)
                await self._async_save_state()
            except BaseException:
                self._restore_configuration_snapshot(previous)
                raise
            for _index, old_rule, rule in replacements:
                await self._async_finalize_rule_update(old_rule, rule, set())
            self._publish_if_changed()
            return {"config": self.get_config(), "summary": summary}
        previous = self._configuration_snapshot()
        previous_history = list(self.history)
        previous_recovery_active = self.recovery_active
        previous_monitoring_enabled = self.monitoring_enabled

        with self.notification_runtime.events_paused():
            self._cancel_all_timers()
            try:
                self._recovery_active = False
                self.config = candidate
                if previous_monitoring_enabled != self.monitoring_enabled:
                    self._apply_monitoring_change(self.monitoring_enabled)
                self._refresh_config_caches()
                self.storage.pack_runtime = self._pack_runtime
                self._rebuild_rule_index()
                imported_by_id = {rule.id: rule for rule in self._rules}
                edited_messages: list[Rule] = []
                for previous_rule in previous.config["rules"]:
                    old_rule = Rule.from_dict(previous_rule)
                    rule = imported_by_id.get(old_rule.id)
                    self._prepare_rule_update(old_rule, rule)
                    if rule is not None and old_rule.message != rule.message:
                        edited_messages.append(rule)
                self._reconcile_flapping_settings()
                self._refresh_pack_entry_listeners()
                self._pack_availability = self._current_pack_availability()
                await self.async_evaluate_all(
                    save=False,
                    publish=False,
                    emit_events=False,
                )
                for rule in edited_messages:
                    self._refresh_edited_rule_messages(rule)
                self._reschedule_hidden_pending_visibility(dt_util.now())
                await self._async_save_state()
                self._immediate_state_save_required = False
                self._variation_baselines_dirty = False
            except BaseException:
                self._recovery_active = previous_recovery_active
                self._restore_configuration_snapshot(previous)
                self.history = previous_history
                raise

            self.notification_runtime.discard_batches()
            monitoring_changed = previous_monitoring_enabled != self.monitoring_enabled
            coherence_schedule_changed = (
                previous.config.get("coherence_schedule", "none")
                != self.config["coherence_schedule"]
            )
            if monitoring_changed:
                if self.monitoring_enabled:
                    async_dismiss_persistent_notification(
                        self.hass, MONITORING_NOTIFICATION_ID
                    )
                    self._emit_resume_events(previous.records, emit_events=False)
                else:
                    reset_pack_runtimes(self.hass)
                    self._cancel_all_pack_rechecks()
                    self._cancel_all_timers()
                async_dispatcher_send(self.hass, SIGNAL_MONITORING_UPDATED)
            if self.monitoring_enabled and not monitoring_changed:
                self._emit_resume_events(previous.records, emit_events=False)
            await self._async_refresh_notification_runtime(reset_reminders=True)
        if coherence_schedule_changed or previous_recovery_active:
            self._refresh_coherence_schedule()
        self._refresh_tracking()
        async_dispatcher_send(self.hass, SIGNAL_HISTORY_UPDATED)
        await self._async_sync_monitoring_notification()
        if previous_recovery_active:
            await self._async_resolve_config_recovery()
        self._publish_if_changed(force=True)
        return {"config": self.get_config(), "summary": summary}

    @_serialize_config_mutation
    async def async_create_rule(self, data: dict[str, Any]) -> dict[str, Any]:
        """Create and immediately evaluate a custom rule."""
        return (
            await self._async_create_validated_rules([validate_rule_payload(data)])
        )[0]

    async def _async_create_validated_rules(
        self, rules: list[Rule]
    ) -> list[dict[str, Any]]:
        """Share creation, evaluation and rollback; caller holds the mutation lock."""
        existing = {item["id"]: item for item in self.config["rules"]}
        replacements = [
            (Rule.from_dict(existing[rule.id]), rule)
            for rule in rules
            if rule.id in existing
        ]
        additions = [rule for rule in rules if rule.id not in existing]
        validate_rule_count(len(existing) + len(additions))
        for rule in rules:
            self._validate_rule_sources(rule)
            self._validate_rule_template(rule)
        previous = self._configuration_snapshot()
        try:
            updated = {rule.id: rule.as_dict() for _, rule in replacements}
            self.config["rules"] = [
                updated.get(item["id"], item) for item in self.config["rules"]
            ]
            self.config["rules"].extend(rule.as_dict() for rule in additions)
            if additions or any(old_rule != rule for old_rule, rule in replacements):
                self._rebuild_rule_index()
            else:
                for _, rule in replacements:
                    self._replace_rule_presentation(self._rule_index(rule.id), rule)
            applied = []
            for old_rule, rule in replacements:
                removed = await self._async_apply_rule_update(old_rule, rule)
                applied.append((old_rule, rule, removed))
            for entity_id in sorted(
                {entity for rule in additions for entity in rule.entity_ids}
            ):
                await self.async_evaluate_entity(entity_id, save=False, publish=False)
            await self._async_save_state()
        except BaseException:
            self._restore_configuration_snapshot(previous)
            raise
        for old_rule, rule, removed in applied:
            await self._async_finalize_rule_update(old_rule, rule, removed)
        self._publish_if_changed()
        return [rule.as_dict() for rule in rules]

    async def async_create_rule_yaml(self, raw_yaml: str) -> dict[str, Any]:
        """Create a rule from YAML while keeping backend id generation."""
        rule = await self.hass.async_add_executor_job(parse_rule_yaml, raw_yaml)
        return await self.async_create_rule(rule_to_yaml_data(rule))

    @_serialize_config_mutation
    async def async_update_rule(
        self,
        rule_id: str,
        data: dict[str, Any],
    ) -> dict[str, Any]:
        """Update a rule without changing its identifier."""
        validate_rule_update_fields(data)
        index = self._rule_index(rule_id)
        existing = self.config["rules"][index]
        old_rule = Rule.from_dict(existing)
        rule = validate_rule_payload(merge_rule_update(existing, data), rule_id=rule_id)
        self._validate_rule_sources(rule)
        self._validate_rule_template(rule)
        previous = self._configuration_snapshot()
        try:
            self.config["rules"][index] = rule.as_dict()
            if old_rule == rule:
                self._replace_rule_presentation(index, rule)
            else:
                self._rebuild_rule_index()
            removed_entities = await self._async_apply_rule_update(old_rule, rule)
            await self._async_save_state()
        except BaseException:
            self._restore_configuration_snapshot(previous)
            raise
        await self._async_finalize_rule_update(old_rule, rule, removed_entities)
        self._publish_if_changed()
        return rule.as_dict()

    def _prepare_rule_update(self, old_rule: Rule, rule: Rule | None) -> set[str]:
        """Discard incompatible runtime state for both edits and full imports."""
        rule_id = old_rule.id
        if rule is None:
            removed_entities = set(old_rule.entity_ids)
            self._remove_rule_instances(rule_id, removed_entities)
            return removed_entities
        variation_definition_changed = (
            old_rule.source in VARIATION_SOURCES or rule.source in VARIATION_SOURCES
        ) and (
            _variation_reference_signature(old_rule)
            != _variation_reference_signature(rule)
        )
        if variation_definition_changed:
            for entity_id in set(old_rule.entity_ids) | set(rule.entity_ids):
                key = f"{rule_id}:{entity_id}"
                if self._variation_baselines.pop(key, None) is not None:
                    self._variation_baselines_dirty = True

        removed_entities = set(old_rule.entity_ids) - set(rule.entity_ids)
        if not rule.enabled:
            removed_entities.update(old_rule.entity_ids)
        old_inactivity = (
            old_rule.source == "unchanged" or old_rule.operator == "unchanged"
        )
        new_inactivity = rule.source == "unchanged" or rule.operator == "unchanged"
        inactivity_changed = (old_inactivity or new_inactivity) and (
            _inactivity_reference_signature(old_rule)
            != _inactivity_reference_signature(rule)
        )
        if inactivity_changed:
            removed_entities.update(set(old_rule.entity_ids) & set(rule.entity_ids))
        transition_source_changed = old_rule.source != rule.source and (
            old_rule.source in TRANSITION_SOURCES or rule.source in TRANSITION_SOURCES
        )
        if (old_rule.source in HISTORY_SOURCES or rule.source in HISTORY_SOURCES) and (
            old_rule.source,
            old_rule.analysis,
            old_rule.operator,
            old_rule.value,
            old_rule.evaluation_interval,
        ) != (
            rule.source,
            rule.analysis,
            rule.operator,
            rule.value,
            rule.evaluation_interval,
        ):
            removed_entities.update(old_rule.entity_ids)
        if transition_source_changed:
            # A new detector cannot inherit an edge or deadline from the old one.
            removed_entities.update(old_rule.entity_ids)
        self._remove_rule_instances(rule_id, removed_entities)
        return removed_entities

    async def _async_apply_rule_update(self, old_rule: Rule, rule: Rule) -> set[str]:
        """Apply one validated replacement inside the caller's transaction."""
        rule_id = rule.id
        if old_rule.label_ids != rule.label_ids and old_rule == rule:
            # Rule equality excludes labels; the cached metadata is already refreshed.
            # Presentation edits must not evaluate conditions or advance timers.
            return set()
        removed_entities = self._prepare_rule_update(old_rule, rule)

        affected_entities = set(old_rule.entity_ids) | set(rule.entity_ids)
        for entity_id in affected_entities:
            await self.async_evaluate_entity(entity_id, save=False, publish=False)
        if old_rule.label_ids != rule.label_ids:
            for entity_id in rule.entity_ids:
                if record := self.records.get(f"rule:{rule_id}:{entity_id}"):
                    record.details.labels = list(rule.label_ids)
        if old_rule.message != rule.message:
            self._refresh_edited_rule_messages(rule)
        return removed_entities

    def _refresh_edited_rule_messages(self, rule: Rule) -> None:
        """Apply an explicit message edit once, including otherwise frozen alerts."""
        for entity_id in rule.entity_ids:
            self._refresh_active_rule_message(rule, entity_id)

    async def _async_finalize_rule_update(
        self, old_rule: Rule, rule: Rule, removed_entities: set[str]
    ) -> None:
        """Discard stale notifications only after the configuration is saved."""
        rule_id = rule.id
        affected_entities = set(old_rule.entity_ids) | set(rule.entity_ids)
        alert_ids_to_discard: set[str] = set()
        if old_rule.label_ids != rule.label_ids:
            alert_ids_to_discard.update(
                f"rule:{rule_id}:{entity_id}" for entity_id in affected_entities
            )
        for entity_id in removed_entities:
            alert_id = f"rule:{rule_id}:{entity_id}"
            current = self.records.get(alert_id)
            if (
                self.monitoring_enabled
                and rule.enabled
                and entity_id in rule.entity_ids
                and current is not None
                and current.status is AlertStatus.ACTIVE
            ):
                continue
            alert_ids_to_discard.add(alert_id)
        await self.notification_runtime.async_discard_alerts(alert_ids_to_discard)
        if old_rule.label_ids != rule.label_ids:
            await self._async_refresh_notification_runtime(reset_reminders=True)

    async def async_update_rule_yaml(
        self, rule_id: str, raw_yaml: str
    ) -> dict[str, Any]:
        """Update one rule from YAML while preserving its immutable id."""
        rule = await self.hass.async_add_executor_job(
            partial(parse_rule_yaml, raw_yaml, rule_id=rule_id)
        )
        return await self.async_update_rule(rule_id, rule_to_yaml_data(rule))

    @_serialize_config_mutation
    async def async_delete_rule(self, rule_id: str) -> None:
        """Delete a rule and silently clean only the instances it owns."""
        index = self._rule_index(rule_id)
        rule = Rule.from_dict(self.config["rules"][index])
        previous = self._configuration_snapshot()
        try:
            del self.config["rules"][index]
            self._rebuild_rule_index()
            self._prepare_rule_update(rule, None)
            for entity_id in rule.entity_ids:
                await self.async_evaluate_entity(entity_id, save=False, publish=False)
            await self._async_save_state()
        except BaseException:
            self._restore_configuration_snapshot(previous)
            raise
        await self.notification_runtime.async_discard_alerts(
            {f"rule:{rule_id}:{entity_id}" for entity_id in rule.entity_ids}
        )
        self._publish_if_changed()

    def _configuration_snapshot(self) -> _ConfigurationSnapshot:
        """Copy the state needed to roll back a failed configuration write."""
        return _ConfigurationSnapshot(
            config=deepcopy(self.config),
            records=deepcopy(self.records),
            pending_history=list(self._pending_history),
            administratively_removed=set(self._administratively_removed),
            sequence_progress={
                key: progress.copy()
                for key, progress in self._sequence_progress.items()
            },
            transition_confirmed=dict(self._transition_confirmed),
            transition_observations=dict(self._transition_observations),
            variation_baselines=dict(self._variation_baselines),
            variation_baselines_dirty=self._variation_baselines_dirty,
            pack_runtime=deepcopy(self._pack_runtime),
            pack_snapshots={
                pack.id: pack.snapshot_handler(self.hass)
                for pack in PACKS
                if pack.snapshot_handler is not None
            },
            unverified_restored_alert_ids=set(self._unverified_restored_alert_ids),
            rule_template_render_info=dict(self._rule_template_render_info),
            rule_message_render_info=dict(self._rule_message_render_info),
            rule_next_evaluation=dict(self._rule_next_evaluation),
            rule_rechecks=set(self._rule_recheck_timers),
            storage_durability=self.storage.durability_snapshot(),
        )

    def _restore_configuration_snapshot(
        self,
        snapshot: _ConfigurationSnapshot,
    ) -> None:
        """Restore configuration, records, indexes and pending timers."""
        self._cancel_all_timers()
        self.config = snapshot.config
        self._pending_history = snapshot.pending_history
        self._administratively_removed = snapshot.administratively_removed
        self._clear_sequences()
        self._sequence_progress = snapshot.sequence_progress
        self._transition_confirmed = snapshot.transition_confirmed
        self._transition_observations = snapshot.transition_observations
        self._variation_baselines = snapshot.variation_baselines
        self._variation_baselines_dirty = snapshot.variation_baselines_dirty
        self._pack_runtime = snapshot.pack_runtime
        for pack in PACKS:
            if pack.restore_handler is not None and pack.id in snapshot.pack_snapshots:
                pack.restore_handler(self.hass, snapshot.pack_snapshots[pack.id])
        self._unverified_restored_alert_ids = set(
            snapshot.unverified_restored_alert_ids
        )
        self._rule_template_render_info = dict(snapshot.rule_template_render_info)
        self._rule_message_render_info = dict(snapshot.rule_message_render_info)
        self._replace_records(snapshot.records)
        self.storage.variation_baselines = self._variation_baselines
        self.storage.pack_runtime = self._pack_runtime
        self.storage.restore_durability_snapshot(snapshot.storage_durability)
        self._rebuild_rule_index()
        self._refresh_tracking()
        self._reschedule_record_timers()
        self._clear_rule_intervals()
        if not self._unloading and self._runtime_phase is not RuntimePhase.STOPPING:
            self._rule_next_evaluation = snapshot.rule_next_evaluation
            for alert_id in snapshot.rule_rechecks:
                self._schedule_rule_recheck(alert_id)
        self._cancel_pack_recheck(backups.PACK_ID, backups.AUTOMATIC)
        if self._health_enabled(backups.AUTOMATIC):
            self._queue_entity_evaluations((backups.AUTOMATIC,))
        for alert_id, progress in self._sequence_progress.items():
            self._schedule_sequence(alert_id, alert_id.rsplit(":", 1)[1], progress)

    def _remove_rule_instances(self, rule_id: str, entity_ids: set[str]) -> None:
        """Remove configuration-owned instances without user resolution events."""
        for entity_id in entity_ids:
            alert_id = f"rule:{rule_id}:{entity_id}"
            if self._pop_record(alert_id) is not None:
                self._cancel_timer(alert_id)

    def _rule_index(self, rule_id: str) -> int:
        """Find a rule or raise a stable API error."""
        for index, rule in enumerate(self.config["rules"]):
            if rule["id"] == rule_id:
                return index
        raise ValueError(f"Unknown rule id: {rule_id}")


def _deep_merge(base: dict[str, Any], changes: dict[str, Any]) -> dict[str, Any]:
    """Merge a partial WebSocket configuration update."""
    for key, value in changes.items():
        if isinstance(base.get(key), dict) and isinstance(value, dict):
            base[key] = _deep_merge(base[key], value)
        else:
            base[key] = value
    return base
