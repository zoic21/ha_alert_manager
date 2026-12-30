"""Configuration backup scheduling and explicit recovery operations."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from typing import Any

from homeassistant.components.persistent_notification import (
    async_create as async_create_persistent_notification,
)
from homeassistant.components.persistent_notification import (
    async_dismiss as async_dismiss_persistent_notification,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.helpers.translation import async_get_translations
from homeassistant.util import dt as dt_util

from .const import (
    CONFIG_BACKUP_INTERVAL_SECONDS,
    CONFIG_BACKUP_RETRY_SECONDS,
    DOMAIN,
    RECOVERY_NOTIFICATION_ID,
    SIGNAL_MONITORING_UPDATED,
)
from .storage import AlertManagerConfigBackupStorage

_LOGGER = logging.getLogger(__name__)


def _backup_age(backup: dict[str, Any], now: datetime) -> float:
    """Return elapsed seconds from a stored UTC timestamp."""
    latest = datetime.fromisoformat(backup["created_at"]).astimezone(UTC)
    return (now - latest).total_seconds()


class ConfigRecovery:
    """Own the rejected-store guard and the single daily backup deadline."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        storage: AlertManagerConfigBackupStorage,
        *,
        mutation_lock: asyncio.Lock,
        stopping: Callable[[], bool],
        export_backup: Callable[[], Awaitable[str]],
    ) -> None:
        self._hass = hass
        self._entry = entry
        self._storage = storage
        self._mutation_lock = mutation_lock
        self._stopping = stopping
        self._export_backup = export_backup
        self._active = False
        self._cancel_deadline: Callable[[], None] | None = None

    @property
    def active(self) -> bool:
        """Return whether startup rejected the persisted configuration."""
        return self._active

    def enter(self) -> None:
        """Protect the rejected store until an administrator restores a backup."""
        self._active = True
        self.cancel()

    @contextmanager
    def importing(self) -> Iterator[bool]:
        """Permit the locked import and reinstate the guard before any rollback."""
        previous = self._active
        self._active = False
        try:
            yield previous
        except BaseException:
            self._active = previous
            raise

    async def _async_list(self) -> list[dict[str, Any]]:
        """Isolate backup-store failures from the administrator panel."""
        try:
            return await self._storage.async_list()
        except Exception:
            _LOGGER.exception("Unable to read Alert Manager configuration backups")
            return []

    async def async_status(self) -> dict[str, Any]:
        """Return the storage guard state and shared backup list."""
        return {"active": self.active, "backups": await self._async_list()}

    async def _async_get(self, backup_id: str) -> dict[str, Any]:
        backup = await self._storage.async_get(backup_id)
        if backup is None:
            raise ValueError("Unknown or invalid configuration backup")
        return backup

    async def async_download(self, backup_id: str) -> dict[str, str]:
        """Return one validated YAML export through the admin transport."""
        backup = await self._async_get(backup_id)
        timestamp = backup["created_at"].replace(":", "").replace("+00:00", "Z")
        return {
            "content": backup["yaml"],
            "content_type": "application/yaml;charset=utf-8",
            "filename": f"alert-manager-backup-{timestamp}.yaml",
        }

    async def async_restore(
        self,
        backup_id: str,
        import_config: Callable[[str], Awaitable[dict[str, Any]]],
    ) -> dict[str, Any]:
        """Restore through the exact complete-import transaction."""
        backup = await self._async_get(backup_id)
        return await import_config(backup["yaml"])

    async def async_create_if_due(
        self, *, manual: bool = False
    ) -> dict[str, Any] | None:
        """Create a validated export on schedule or at an admin's request."""
        if self.active or self._stopping():
            return None
        async with self._mutation_lock:
            if self.active or self._stopping():
                return None
            backups = [] if manual else await self._storage.async_list()
            now = dt_util.now().astimezone(UTC)
            if (
                backups
                and _backup_age(backups[0], now) < CONFIG_BACKUP_INTERVAL_SECONDS
            ):
                return None
            raw_yaml = await self._export_backup()
            backup = await self._storage.async_create(raw_yaml, created_at=now)
            if manual:
                # The newest snapshot anchors the daily deadline, also on restart.
                self._schedule(CONFIG_BACKUP_INTERVAL_SECONDS)
            return backup

    async def async_initialize(self) -> None:
        """Catch up after downtime and schedule the next daily deadline."""
        self.cancel()
        if self.active or self._stopping():
            return
        await self._async_run(startup=True)

    async def _async_run(self, *, startup: bool = False) -> None:
        """Retry I/O failures and account for partial days after a restart."""
        try:
            await self.async_create_if_due()
        except Exception:
            _LOGGER.exception("Unable to create Alert Manager configuration backup")
            self._schedule(CONFIG_BACKUP_RETRY_SECONDS)
            return
        delay = CONFIG_BACKUP_INTERVAL_SECONDS
        if startup and not self._stopping():
            backups = await self._async_list()
            if backups:
                age = _backup_age(backups[0], dt_util.now().astimezone(UTC))
                delay = max(1, delay - age)
        self._schedule(delay)

    def _schedule(self, delay: float) -> None:
        """Schedule one deadline instead of polling for backup age."""
        self.cancel()
        if self.active or self._stopping():
            return
        when = dt_util.now().astimezone(UTC) + timedelta(seconds=delay)

        @callback
        def backup_due(_now: datetime) -> None:
            # A queued callback can outlive cancellation or a replacement timer.
            if self._cancel_deadline is not cancel:
                return
            self._cancel_deadline = None
            if self.active or self._stopping():
                return
            self._entry.async_create_task(
                self._hass, self._async_run(), name=f"{DOMAIN} configuration backup"
            )

        cancel = async_track_point_in_utc_time(self._hass, backup_due, when)
        self._cancel_deadline = cancel

    def cancel(self) -> None:
        """Cancel the single outstanding daily backup deadline."""
        if self._cancel_deadline is not None:
            cancel, self._cancel_deadline = self._cancel_deadline, None
            cancel()

    async def async_sync_notification(self) -> None:
        """Keep one localized persistent recovery notification in sync."""
        if not self.active:
            async_dismiss_persistent_notification(self._hass, RECOVERY_NOTIFICATION_ID)
            return
        try:
            resources = await async_get_translations(
                self._hass,
                self._hass.config.language,
                "config_panel",
                integrations=[DOMAIN],
            )
        except Exception:  # pragma: no cover - Home Assistant loader failure
            _LOGGER.exception("Unable to load recovery notification translations")
            resources = {}
        prefix = f"component.{DOMAIN}.config_panel.recovery"
        title = resources.get(
            f"{prefix}.notification_title",
            "Alert Manager configuration problem",
        )
        message = resources.get(
            f"{prefix}.notification_message",
            "Alert Manager could not load its configuration and started with the "
            "default configuration. No backup was restored automatically. Open "
            "Alert Manager settings, then Export / Import, to choose a backup.",
        )
        async_create_persistent_notification(
            self._hass,
            message,
            title=title,
            notification_id=RECOVERY_NOTIFICATION_ID,
        )

    def resolve(self) -> None:
        """Resume normal notifications and scheduling after a valid import."""
        async_dismiss_persistent_notification(self._hass, RECOVERY_NOTIFICATION_ID)
        async_dispatcher_send(self._hass, SIGNAL_MONITORING_UPDATED)
        self._schedule(1)
