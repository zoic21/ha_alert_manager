"""Versioned persistent storage for Alert Manager."""

from __future__ import annotations

import asyncio
import logging
import math
from collections.abc import Iterable
from copy import deepcopy
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from time import monotonic
from typing import Any
from uuid import uuid4

from homeassistant.core import HomeAssistant, valid_entity_id
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from homeassistant.util.file import WriteError
from homeassistant.util.json import SerializationError

from .config_defaults import DEFAULT_CONFIG
from .const import (
    COHERENCE_STORAGE_KEY,
    CONFIG_BACKUP_LIMIT,
    CONFIG_BACKUP_STORAGE_KEY,
    CONFIG_BACKUP_STORAGE_VERSION,
    ENTITY_RENAME_HISTORY_LIMIT,
    ENTITY_RENAME_SAVE_DELAY_SECONDS,
    ENTITY_RENAME_STORAGE_KEY,
    HISTORY_STORAGE_KEY,
    HISTORY_STORAGE_VERSION,
    LEGACY_RULE_SOURCES,
    MAX_RULES,
    NOTIFICATION_STORAGE_KEY,
    STORAGE_KEY,
    STORAGE_MINOR_VERSION,
    STORAGE_VERSION,
)
from .history_analysis import migrate_anomaly_sensitivity
from .models import AlertHistoryEntry, AlertRecord, AlertStatus, normalize_rule_source
from .pack_migration import (
    migrate_battery_hysteresis,
    migrate_exclusions,
    migrate_flapping_precedence,
    migrate_pack_config,
)
from .validation import remove_unknown_stored_config_fields, validate_history_limit
from .yaml_io import parse_config_yaml

_LOGGER = logging.getLogger(__name__)

# Avoid an extra thread handoff for a handful of resolved occurrences.
_HISTORY_EXECUTOR_THRESHOLD = 32
_DISK_USAGE_CACHE_SECONDS = 300
_DISK_USAGE_STORAGE_KEYS = (
    STORAGE_KEY,
    HISTORY_STORAGE_KEY,
    COHERENCE_STORAGE_KEY,
    CONFIG_BACKUP_STORAGE_KEY,
    NOTIFICATION_STORAGE_KEY,
    ENTITY_RENAME_STORAGE_KEY,
)


def _measure_storage_bytes(storage_dir: Path) -> int | None:
    """Read metadata for our data files only; run in the executor."""
    total = 0
    try:
        for key in _DISK_USAGE_STORAGE_KEYS:
            try:
                total += (storage_dir / key).stat().st_size
            except FileNotFoundError:
                continue
    except OSError as err:
        _LOGGER.warning("Unable to measure Alert Manager storage size: %s", err)
        return None
    return total


def _is_valid_rename(item: Any) -> bool:
    """Validate one persisted rename before exposing it to history consumers."""
    if (
        not isinstance(item, dict)
        or any(
            not isinstance(item.get(field), str)
            for field in ("old_entity_id", "new_entity_id", "renamed_at")
        )
        or not valid_entity_id(item["old_entity_id"])
        or not valid_entity_id(item["new_entity_id"])
        or "registry_entry_id" not in item
        or (
            item["registry_entry_id"] is not None
            and not isinstance(item["registry_entry_id"], str)
        )
    ):
        return False
    try:
        return datetime.fromisoformat(item["renamed_at"]).tzinfo is not None
    except ValueError:
        return False


class StorageWriteError(HomeAssistantError):
    """A native store write failed before the snapshot became durable."""


class _CheckedStore(Store[dict[str, Any]]):
    """Keep HA's locking, executor, atomic writes and deferred shutdown saves."""

    async def _async_write_data(self, data: dict[str, Any]) -> None:
        # Store._async_handle_write_data logs and swallows these two errors.
        # Translate them at the write boundary so callers can roll back or retry.
        try:
            await super()._async_write_data(data)
        except (WriteError, SerializationError) as err:
            raise StorageWriteError(f"Unable to save {self.key}") from err


class EntityRenameHistoryStorage:
    """Keep a bounded entity-ID history independently of alert configuration."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._store = _CheckedStore(
            hass,
            1,
            ENTITY_RENAME_STORAGE_KEY,
            private=True,
            atomic_writes=True,
            serialize_in_event_loop=False,
        )
        self._renames: list[dict[str, Any]] = []
        self._dirty = False

    async def async_load(self) -> None:
        """Restore valid retained renames without blocking setup on malformed data."""
        data = await self._store.async_load()
        if data is None:
            return
        if not isinstance(data, dict) or not isinstance(data.get("renames"), list):
            _LOGGER.warning("Ignoring invalid persisted entity rename history")
            return
        valid = [item for item in data["renames"] if _is_valid_rename(item)]
        if len(valid) != len(data["renames"]):
            _LOGGER.warning("Ignoring invalid persisted entity rename history entries")
        self._renames = valid[-ENTITY_RENAME_HISTORY_LIMIT:]

    def record(
        self,
        old_entity_id: str,
        new_entity_id: str,
        registry_entry_id: str | None,
        renamed_at: datetime,
    ) -> None:
        """Record one event and postpone writing until the burst has settled."""
        # Replace the list; queued snapshots and their entries are never mutated,
        # so HA can serialize and write them safely in its executor.
        self._renames = [
            *self._renames[-(ENTITY_RENAME_HISTORY_LIMIT - 1) :],
            {
                "old_entity_id": old_entity_id,
                "new_entity_id": new_entity_id,
                "registry_entry_id": registry_entry_id,
                "renamed_at": renamed_at.isoformat(),
            },
        ]
        self._dirty = True
        payload = {"renames": self._renames}
        self._store.async_delay_save(lambda: payload, ENTITY_RENAME_SAVE_DELAY_SECONDS)

    def snapshot(self) -> list[dict[str, Any]]:
        """Return copies in newest-first order."""
        return [entry.copy() for entry in reversed(self._renames)]

    async def async_flush(self) -> None:
        """Finish a pending write when the integration is unloaded."""
        if self._dirty:
            await self._store.async_save({"renames": self._renames})
            self._dirty = False


class ConfigStorageError(ValueError):
    """Report an unusable main store without discarding its configuration."""


class ConfigMigrationError(ConfigStorageError):
    """Require paused recovery when legacy automatic settings cannot be retained."""


@dataclass(frozen=True, slots=True)
class StorageDurabilitySnapshot:
    """Bookkeeping that describes the last acknowledged durable payload."""

    payload: dict[str, Any] | None
    alert_ids: frozenset[str]
    staged_alert_ids: frozenset[str] | None

    @property
    def effective_alert_ids(self) -> frozenset[str]:
        """Return membership after any admitted but uncommitted identity change."""
        return (
            self.staged_alert_ids
            if self.staged_alert_ids is not None
            else self.alert_ids
        )


class AlertManagerStore(_CheckedStore):
    """Store with an explicit migration entry point for future schemas."""

    async def _async_migrate_func(
        self,
        old_major_version: int,
        old_minor_version: int,
        old_data: dict[str, Any],
    ) -> dict[str, Any]:
        """Migrate older stored schemas without requiring live registries."""
        if old_major_version > STORAGE_VERSION:
            raise NotImplementedError
        migrated = deepcopy(old_data)
        stored_config = migrated.get("config")
        if not isinstance(stored_config, dict):
            raise ConfigStorageError("Stored configuration must be an object")
        config, _changed = _migrate_config_shape(stored_config)
        migrated["config"] = config
        _migrate_alert_value_sources(migrated.get("alerts", {}))
        return migrated


class AlertManagerStorage:
    """Own configuration and runtime persistence."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Initialize storage."""
        self._hass = hass
        self._store = AlertManagerStore(
            hass,
            STORAGE_VERSION,
            STORAGE_KEY,
            atomic_writes=True,
            minor_version=STORAGE_MINOR_VERSION,
            serialize_in_event_loop=False,
        )
        self._save_lock = asyncio.Lock()
        self._save_requests = 0
        self._persisted_payload: dict[str, Any] | None = None
        self.persisted_alert_ids: set[str] = set()
        self._staged_durable_alert_ids: set[str] | None = None
        self._force_next_save = False
        self.variation_baselines: dict[str, float] = {}
        self.pack_runtime: dict[str, dict[str, Any]] = {}
        self.has_stored_snapshot = False
        self.loaded_history_limit: int | None = None
        self._disk_usage_lock = asyncio.Lock()
        self._disk_usage_cached_at = 0.0
        self._disk_usage_snapshot: dict[str, Any] | None = None

    async def async_disk_usage(self) -> dict[str, Any]:
        """Measure stored data on demand, sharing a five-minute cache."""
        async with self._disk_usage_lock:
            if (
                self._disk_usage_snapshot is None
                or monotonic() - self._disk_usage_cached_at >= _DISK_USAGE_CACHE_SECONDS
            ):
                size = await self._hass.async_add_executor_job(
                    _measure_storage_bytes, Path(self._hass.config.path(".storage"))
                )
                self._disk_usage_snapshot = {
                    "bytes": size,
                    "measured_at": dt_util.now().astimezone(UTC).isoformat(),
                }
                self._disk_usage_cached_at = monotonic()
            return self._disk_usage_snapshot.copy()

    async def async_load(
        self,
    ) -> tuple[dict[str, Any], dict[str, AlertRecord], bool]:
        """Load stored data and reject unusable configuration without writing."""
        self.has_stored_snapshot = False
        self.loaded_history_limit = None
        raw_snapshot = await self._async_read_store_snapshot()
        try:
            raw = await self._store.async_load()
        except ConfigStorageError:
            raise
        except Exception as err:
            raise ConfigStorageError(
                f"Unable to read or migrate stored configuration: {err}"
            ) from err
        if raw is None:
            if raw_snapshot is not None:
                raise ConfigStorageError(
                    "Existing configuration storage could not be loaded"
                )
            self.variation_baselines = {}
            self.pack_runtime = {}
            self._persisted_payload = None
            self.persisted_alert_ids = set()
            self._staged_durable_alert_ids = None
            self._force_next_save = False
            # A new installation uses current defaults, not legacy migrations.
            return deepcopy(DEFAULT_CONFIG), {}, True

        self.has_stored_snapshot = True
        if not isinstance(raw, dict):
            raise ConfigStorageError("Stored Alert Manager data must be an object")
        stored_config = raw.get("config")
        if not isinstance(stored_config, dict):
            raise ConfigStorageError("Stored configuration must be an object")
        # Migration can reject the rules before the manager sees any config.
        if "history_limit" in stored_config:
            try:
                self.loaded_history_limit = validate_history_limit(
                    stored_config["history_limit"]
                )
            except ValueError:
                _LOGGER.warning("Ignoring invalid stored history limit")
        loaded_payload = deepcopy(raw)

        migrated_config, migrated = self._migrate_config(stored_config)
        self.variation_baselines, baselines_migrated = _load_variation_baselines(
            raw.get("variation_baselines", {})
        )
        migrated |= baselines_migrated
        raw_pack_runtime = raw.get("pack_runtime", {})
        if isinstance(raw_pack_runtime, dict):
            self.pack_runtime = {
                pack_id: deepcopy(data)
                for pack_id, data in raw_pack_runtime.items()
                if isinstance(pack_id, str) and isinstance(data, dict)
            }
            migrated |= len(self.pack_runtime) != len(raw_pack_runtime)
        else:
            self.pack_runtime = {}
            migrated = True
        config = _merge_dict(deepcopy(DEFAULT_CONFIG), migrated_config)
        records: dict[str, AlertRecord] = {}
        raw_alerts = raw.get("alerts", {})
        if not isinstance(raw_alerts, dict):
            _LOGGER.warning("Ignoring invalid persisted alerts collection")
            self._remember_loaded_snapshot(loaded_payload, records)
            return config, records, True
        if _migrate_alert_value_sources(raw_alerts):
            migrated = True
        for alert_id, record_data in raw_alerts.items():
            if not isinstance(alert_id, str) or not alert_id:
                _LOGGER.warning("Ignoring persisted alert with invalid id %r", alert_id)
                migrated = True
                continue
            try:
                record = AlertRecord.from_dict(record_data)
            except KeyError, TypeError, ValueError:
                _LOGGER.warning("Ignoring invalid persisted alert %s", alert_id)
                migrated = True
                continue
            if record.details.id != alert_id:
                _LOGGER.warning(
                    "Ignoring persisted alert with mismatched id %s", alert_id
                )
                migrated = True
                continue
            records[alert_id] = record
        self._remember_loaded_snapshot(loaded_payload, records)
        return config, records, migrated

    def _remember_loaded_snapshot(
        self, payload: dict[str, Any], records: dict[str, AlertRecord]
    ) -> None:
        """Remember the exact loaded payload and its valid persisted record ids."""
        self._persisted_payload = payload
        self.persisted_alert_ids = set(records)
        self._staged_durable_alert_ids = None
        self._force_next_save = False

    @property
    def effective_durable_alert_ids(self) -> frozenset[str]:
        """Return durability membership after any uncommitted identity change."""
        alert_ids = (
            self._staged_durable_alert_ids
            if self._staged_durable_alert_ids is not None
            else self.persisted_alert_ids
        )
        return frozenset(alert_ids)

    def stage_durable_alert_ids(self, alert_ids: frozenset[str] | set[str]) -> None:
        """Retain occurrence durability until its renamed payload is committed."""
        self._staged_durable_alert_ids = set(alert_ids)

    def durability_snapshot(self) -> StorageDurabilitySnapshot:
        """Capture the payload identity and pending-retention membership together."""
        return StorageDurabilitySnapshot(
            payload=deepcopy(self._persisted_payload),
            alert_ids=frozenset(self.persisted_alert_ids),
            staged_alert_ids=(
                frozenset(self._staged_durable_alert_ids)
                if self._staged_durable_alert_ids is not None
                else None
            ),
        )

    def restore_durability_snapshot(self, snapshot: StorageDurabilitySnapshot) -> None:
        """Restore durability bookkeeping and require its next compensating write."""
        self._persisted_payload = deepcopy(snapshot.payload)
        self.persisted_alert_ids = set(snapshot.alert_ids)
        self._staged_durable_alert_ids = (
            set(snapshot.staged_alert_ids)
            if snapshot.staged_alert_ids is not None
            else None
        )
        self._force_next_save = True

    async def _async_read_store_snapshot(self) -> str | None:
        """Capture an existing store before Home Assistant may rename corruption."""
        try:
            path = Path(self._store.path)
            return await self._hass.async_add_executor_job(path.read_text, "utf-8")
        except AttributeError, OSError, UnicodeError:
            return None

    def _migrate_config(self, stored: Any) -> tuple[dict[str, Any], bool]:
        """Convert supported configuration snapshots before validation."""
        config, changed = _migrate_config_shape(stored)
        try:
            config = migrate_exclusions(config)
        except Exception as err:
            error_type = (
                ConfigMigrationError
                if config.get("excluded_entities") or config.get("excluded_devices")
                else ConfigStorageError
            )
            raise error_type(str(err)) from err
        return config, changed or config != stored

    def _snapshot_section(self, key: str, value: dict[str, Any]) -> dict[str, Any]:
        """Reuse detached durable data until a section's contents change."""
        previous = (
            self._persisted_payload.get(key)
            if self._persisted_payload is not None
            else None
        )
        if previous is not None and value == previous:
            return previous
        return deepcopy(value)

    async def async_save(
        self,
        config: dict[str, Any],
        records: dict[str, AlertRecord],
        *,
        pending_before: datetime | None = None,
        include_all_pending: bool = False,
    ) -> None:
        """Atomically save a detached snapshot, omitting fresh pending records."""
        config_snapshot = self._snapshot_section("config", config)
        cutoff = pending_before.astimezone(UTC) if pending_before is not None else None
        durable_alert_ids = self.effective_durable_alert_ids
        # A preceding write may make a fresh pending durable while we wait.
        # Keep the full detached input only on this contended path.
        save_in_progress = self._save_requests > 0
        record_snapshots = {}
        for alert_id, record in records.items():
            eligible = (
                record.status is not AlertStatus.PENDING
                or include_all_pending
                or (cutoff is not None and record.detected_at.astimezone(UTC) <= cutoff)
            )
            if eligible or alert_id in durable_alert_ids or save_in_progress:
                record_snapshots[alert_id] = (eligible, record.as_storage_dict())
        baselines_snapshot = self._snapshot_section(
            "variation_baselines", self.variation_baselines
        )
        pack_runtime_snapshot = self._snapshot_section(
            "pack_runtime", self.pack_runtime
        )

        self._save_requests += 1
        try:
            async with self._save_lock:
                durable_alert_ids = self.effective_durable_alert_ids
                alerts = {
                    alert_id: data
                    for alert_id, (eligible, data) in sorted(record_snapshots.items())
                    if eligible or alert_id in durable_alert_ids
                }
                payload = {
                    "config": config_snapshot,
                    "alerts": alerts,
                    "variation_baselines": baselines_snapshot,
                    "pack_runtime": pack_runtime_snapshot,
                }
                if payload == self._persisted_payload and not self._force_next_save:
                    self.persisted_alert_ids = set(alerts)
                    self._staged_durable_alert_ids = None
                    return
                await self._store.async_save(payload)
                self._persisted_payload = payload
                self.persisted_alert_ids = set(alerts)
                self._staged_durable_alert_ids = None
                self._force_next_save = False
        finally:
            self._save_requests -= 1


class AlertManagerConfigBackupStorage:
    """Store the three newest validated configuration exports."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Initialize an independent atomic backup store."""
        self._hass = hass
        self._store = _CheckedStore(
            hass,
            CONFIG_BACKUP_STORAGE_VERSION,
            CONFIG_BACKUP_STORAGE_KEY,
            atomic_writes=True,
            serialize_in_event_loop=False,
        )

    async def _async_load_entries(self) -> list[dict[str, Any]]:
        """Return structurally valid entries without parsing their YAML."""
        raw = await self._store.async_load()
        if raw is None:
            return []
        if not isinstance(raw, dict) or not isinstance(raw.get("backups"), list):
            _LOGGER.error("Ignoring invalid Alert Manager configuration backup store")
            return []
        valid: list[dict[str, Any]] = []
        seen: set[str] = set()
        for item in raw["backups"]:
            if not isinstance(item, dict):
                continue
            backup_id = item.get("id")
            created_at = item.get("created_at")
            raw_yaml = item.get("yaml")
            rules = item.get("rules")
            if (
                not isinstance(backup_id, str)
                or not backup_id
                or backup_id in seen
                or not isinstance(created_at, str)
                or not isinstance(raw_yaml, str)
                or isinstance(rules, bool)
                or not isinstance(rules, int)
                or not 0 <= rules <= MAX_RULES
            ):
                continue
            try:
                parsed_at = datetime.fromisoformat(created_at)
                if parsed_at.tzinfo is None:
                    raise ValueError
            except TypeError, ValueError:
                _LOGGER.warning("Ignoring invalid configuration backup %r", backup_id)
                continue
            seen.add(backup_id)
            valid.append(
                {
                    "id": backup_id,
                    "created_at": parsed_at.astimezone(UTC).isoformat(),
                    "yaml": raw_yaml,
                    "rules": rules,
                }
            )
        return sorted(valid, key=lambda item: item["created_at"], reverse=True)[
            :CONFIG_BACKUP_LIMIT
        ]

    async def _async_validate_entry(self, item: dict[str, Any]) -> bool:
        """Validate one selected entry away from the Home Assistant event loop."""
        try:
            config = await self._hass.async_add_executor_job(
                parse_config_yaml, item["yaml"]
            )
        except TypeError, ValueError:
            _LOGGER.warning("Ignoring invalid configuration backup %r", item["id"])
            return False
        if len(config["rules"]) != item["rules"]:
            _LOGGER.warning(
                "Ignoring configuration backup %r with inconsistent metadata",
                item["id"],
            )
            return False
        return True

    async def async_list(self) -> list[dict[str, Any]]:
        """Return stored metadata without parsing backup YAML."""
        return [
            {
                "id": item["id"],
                "created_at": item["created_at"],
                "rules": item["rules"],
            }
            for item in await self._async_load_entries()
        ]

    async def async_get(self, backup_id: str) -> dict[str, Any] | None:
        """Return one validated export by opaque id."""
        item = next(
            (
                item
                for item in await self._async_load_entries()
                if item["id"] == backup_id
            ),
            None,
        )
        if item is None or not await self._async_validate_entry(item):
            return None
        return item

    async def async_create(
        self, raw_yaml: str, *, created_at: datetime
    ) -> dict[str, Any]:
        """Validate through the import parser before rotating atomically."""
        config = await self._hass.async_add_executor_job(parse_config_yaml, raw_yaml)
        timestamp = created_at.astimezone(UTC).isoformat()
        backup = {
            "id": uuid4().hex,
            "created_at": timestamp,
            "yaml": raw_yaml,
            "rules": len(config["rules"]),
        }
        current: list[dict[str, Any]] = []
        for item in await self._async_load_entries():
            if await self._async_validate_entry(item):
                current.append(item)
        await self._store.async_save(
            {"backups": [backup, *current][:CONFIG_BACKUP_LIMIT]}
        )
        return {
            "id": backup["id"],
            "created_at": backup["created_at"],
            "rules": backup["rules"],
        }


def _load_variation_baselines(raw: Any) -> tuple[dict[str, float], bool]:
    """Load finite numeric variation references and discard malformed entries."""
    if not isinstance(raw, dict):
        return {}, True
    baselines: dict[str, float] = {}
    changed = False
    for key, value in raw.items():
        if (
            not isinstance(key, str)
            or not key
            or isinstance(value, bool)
            or not isinstance(value, int | float)
            or not math.isfinite(value)
        ):
            changed = True
            continue
        baselines[key] = float(value)
    return baselines, changed


class AlertManagerHistoryStorage:
    """Own history persistence independently from live runtime alerts."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Initialize the dedicated atomic history store."""
        self._hass = hass
        self._store = _CheckedStore(
            hass,
            HISTORY_STORAGE_VERSION,
            HISTORY_STORAGE_KEY,
            atomic_writes=True,
            serialize_in_event_loop=False,
        )

    async def async_load(self) -> tuple[list[AlertHistoryEntry], bool]:
        """Load valid history entries and discard malformed records safely."""
        raw = await self._store.async_load()
        if raw is None:
            return [], False
        if not isinstance(raw, dict) or not isinstance(raw.get("events"), list):
            _LOGGER.warning("Ignoring invalid persisted alert history")
            return [], True
        events = raw["events"]
        if len(events) >= _HISTORY_EXECUTOR_THRESHOLD:
            return await self._hass.async_add_executor_job(self._decode, events)
        return self._decode(events)

    @staticmethod
    def _decode(events: list[Any]) -> tuple[list[AlertHistoryEntry], bool]:
        """Validate and order the detached data returned by the native store."""
        entries: list[AlertHistoryEntry] = []
        changed = False
        seen: set[str] = set()
        for raw_entry in events:
            if isinstance(raw_entry, dict) and raw_entry.get("source") == "none":
                raw_entry = {**raw_entry, "source": "jinja"}
                changed = True
            try:
                entry = AlertHistoryEntry.from_dict(raw_entry)
            except KeyError, TypeError, ValueError:
                _LOGGER.warning("Ignoring invalid persisted alert history entry")
                changed = True
                continue
            if entry.event_id in seen:
                changed = True
                continue
            seen.add(entry.event_id)
            entries.append(entry)
        sorted_entries = sort_history(entries)
        if sorted_entries != entries:
            changed = True
        return sorted_entries, changed

    async def async_serialize(
        self, entries: tuple[AlertHistoryEntry, ...]
    ) -> list[dict[str, Any]]:
        """Prepare the same stable snapshot for WebSocket responses and storage."""
        if len(entries) >= _HISTORY_EXECUTOR_THRESHOLD:
            return await self._hass.async_add_executor_job(_serialize_history, entries)
        return _serialize_history(entries)

    async def async_save(self, entries: list[AlertHistoryEntry]) -> None:
        """Atomically save only the bounded historical event collection."""
        events = await self.async_serialize(tuple(entries))
        await self._store.async_save({"events": events})


def _serialize_history(entries: tuple[AlertHistoryEntry, ...]) -> list[dict[str, Any]]:
    return [entry.as_dict() for entry in sort_history(entries)]


def sort_history(entries: Iterable[AlertHistoryEntry]) -> list[AlertHistoryEntry]:
    """Sort newest first with stable deterministic timestamp tie breakers."""
    ordered = sorted(
        entries,
        key=lambda entry: (
            entry.resolved_at,
            entry.detected_at,
            entry.event_id,
        ),
        reverse=True,
    )
    seen: set[str] = set()
    unique: list[AlertHistoryEntry] = []
    for entry in ordered:
        if entry.event_id in seen:
            continue
        seen.add(entry.event_id)
        unique.append(entry)
    return unique


def _merge_dict(defaults: dict[str, Any], stored: Any) -> dict[str, Any]:
    """Merge stored dictionaries over defaults without losing new keys."""
    if not isinstance(stored, dict):
        return defaults
    for key, value in stored.items():
        if (
            key in defaults
            and isinstance(defaults[key], dict)
            and isinstance(value, dict)
        ):
            defaults[key] = _merge_dict(defaults[key], value)
        else:
            defaults[key] = value
    return defaults


def _migrate_config_shape(stored: Any) -> tuple[dict[str, Any], bool]:
    """Convert 2.2+ rule sources and pack settings; safe to run repeatedly."""
    if not isinstance(stored, dict):
        return {}, True
    config = deepcopy(stored)
    changed = False

    rules = config.get("rules")
    if isinstance(rules, list):
        for rule in rules:
            if not isinstance(rule, dict):
                continue
            try:
                normalized_target = normalize_rule_source(rule)
            except ValueError:
                # Leave invalid legacy attributes for the existing recovery path.
                normalized_target = rule
            if normalized_target != rule:
                rule.update(normalized_target)
                changed = True
            analysis = rule.get("analysis")
            if not isinstance(analysis, dict):
                continue
            if rule.get("source") == "period" and "parts" in analysis:
                del analysis["parts"]
                changed = True
            elif rule.get("source") == "anomaly":
                changed |= migrate_anomaly_sensitivity(analysis)
    version = config.get("pack_config_version", 1)
    if (
        isinstance(version, bool)
        or not isinstance(version, int)
        or version not in (1, 2)
    ):
        raise ConfigStorageError("Unsupported pack configuration version")
    if version < 2:
        config = migrate_flapping_precedence(migrate_pack_config(config))
        config["pack_config_version"] = 2
        changed = True
    changed |= migrate_battery_hysteresis(config.setdefault("automatic", {}))
    if removed := remove_unknown_stored_config_fields(config):
        _LOGGER.warning(
            "Removed unknown stored configuration fields: %s", ", ".join(removed)
        )
        changed = True
    return config, changed


def _migrate_alert_value_sources(stored: Any) -> bool:
    """Rename legacy sources in persisted active records."""
    if not isinstance(stored, dict):
        return False
    changed = False
    for record in stored.values():
        if not isinstance(record, dict):
            continue
        details = record.get("details")
        if not isinstance(details, dict):
            continue
        # Normalize before AlertRecord deserialization and startup reconciliation.
        # Display parameters must agree with the target on the active record too.
        for target in (details, details.get("condition_params")):
            if not isinstance(target, dict) or "source" not in target:
                continue
            source = target["source"]
            if not isinstance(source, str) or source not in LEGACY_RULE_SOURCES:
                continue
            try:
                normalized = normalize_rule_source(target)
            except ValueError:
                # Malformed legacy metadata must not prevent loading other records.
                continue
            if normalized != target:
                target.update(normalized)
                changed = True
    return changed
