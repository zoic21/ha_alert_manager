"""Event-driven sources for native Home Assistant health checks."""

from __future__ import annotations

from collections.abc import Callable, Collection
from typing import Any

from homeassistant.const import EVENT_COMPONENT_LOADED, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Event, HomeAssistant, State, callback, valid_entity_id
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir

from .packs import backups, integration_errors, system_health

try:
    from homeassistant.helpers import system_state
except ImportError:  # Older supported Core versions expose only repair issues.
    system_state = None

VIRTUAL_PREFIXES = (integration_errors.PREFIX, backups.PREFIX, system_health.PREFIX)
type IssueId = tuple[str, str]


def _source(issue: ir.IssueEntry) -> str | None:
    """Map only known fault codes. Never expose raw validation or error text."""
    if issue.domain == "backup" and issue.issue_id == "automatic_backup_failed":
        return backups.AUTOMATIC
    if issue.domain in ("automation", "script") and (
        issue.translation_key or ""
    ).startswith("validation_"):
        entity = (issue.translation_placeholders or {}).get("entity_id")
        if (
            isinstance(entity, str)
            and entity.startswith(issue.domain + ".")
            and valid_entity_id(entity)
        ):
            return entity
    if issue.domain == "homeassistant" and issue.issue_id.startswith(
        "config_entry_reauth_"
    ):
        # Core 2026.8 has no config_entry_id on the repair itself.
        entry_id = getattr(issue, "config_entry_id", None)
        if not entry_id and issue.issue_domain:
            prefix = f"config_entry_reauth_{issue.issue_domain}_"
            if issue.issue_id.startswith(prefix):
                entry_id = issue.issue_id.removeprefix(prefix)
        if entry_id:
            return integration_errors.PREFIX + entry_id
    return system_health.issue_source(issue)


class HealthSources:
    """Index relevant repairs once, then route changes to the existing queue."""

    def __init__(self, hass: HomeAssistant, changed: Callable[[str], None]) -> None:
        self.hass = hass
        self._changed = changed
        self._sources: dict[IssueId, str] = {}
        self._issues: dict[str, dict[IssueId, ir.IssueEntry]] = {}
        self._legacy_apps: dict[str, str] = {}
        self._app_sources: dict[str, str] = {}
        self._app_sensors: dict[str, str] = {}
        self._unsubscribers: list[Callable[[], None]] = []
        self.backup_manager: Any = None

    @callback
    def start(self, restored: Collection[str] = ()) -> None:
        """Attach only once, including when backup loads after Alert Manager."""
        for issue in ir.async_get(self.hass).issues.values():
            self._index(issue, restored)
        self._unsubscribers.append(
            self.hass.bus.async_listen(
                ir.EVENT_REPAIRS_ISSUE_REGISTRY_UPDATED, self._issue_changed
            )
        )
        if system_state is not None:
            self._unsubscribers.append(
                system_state.async_subscribe(self.hass, self._system_changed)
            )
        if "backup" in self.hass.config.components:
            self._attach_backup()
        else:
            self._unsubscribers.append(
                self.hass.bus.async_listen(EVENT_COMPONENT_LOADED, self._loaded)
            )

    @callback
    def stop(self) -> None:
        """Remove subscriptions and release the references to Core objects."""
        for unsubscribe in self._unsubscribers:
            unsubscribe()
        self._unsubscribers.clear()
        self.backup_manager = None
        self._issues.clear()
        self._sources.clear()
        self._legacy_apps.clear()
        self.clear_app_sensors()

    def _app_key(self, slug: str) -> str:
        return self._legacy_apps.get(slug, system_health.APP_PREFIX + slug)

    def clear_app_sensors(self) -> None:
        """Rebuild the two lookup directions during existing reconciliation passes."""
        self._app_sources.clear()
        self._app_sensors.clear()

    def app_sensor(self, source: str) -> str | None:
        """Also honor exclusions before the running sensor has its first state."""
        if entity_id := self._app_sensors.get(source):
            return entity_id
        issue = self.issue(source)
        if issue and (slug := (issue.translation_placeholders or {}).get("reference")):
            return er.async_get(self.hass).async_get_entity_id(
                "binary_sensor", "hassio", f"{slug}_state"
            )
        return None

    def track_app_sensor(self, entity_id: str, state: State | None) -> str | None:
        """Link Supervisor running sensors to boot repairs by stable app slug."""
        previous = self._app_sources.get(entity_id)
        running = (
            state is not None and state.attributes.get("device_class") == "running"
        )
        uncertain = state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN)
        if not (running or previous or uncertain):
            return None
        entry = er.async_get(self.hass).async_get(entity_id)
        if (
            entry
            and entry.platform == "hassio"
            and entry.unique_id
            and entry.unique_id.endswith("_state")
            and (
                running
                or (
                    uncertain and (previous or entry.original_device_class == "running")
                )
            )
        ):
            source = self._app_key(entry.unique_id.removesuffix("_state"))
            self._app_sources[entity_id] = source
            self._app_sensors[source] = entity_id
            return source
        if previous:
            del self._app_sources[entity_id]
            if self._app_sensors.get(previous) == entity_id:
                del self._app_sensors[previous]
        return previous

    def _index(
        self, issue: ir.IssueEntry, restored: Collection[str] = ()
    ) -> str | None:
        if not issue.active or not (source := _source(issue)):
            return None
        if source.startswith(system_health.APP_PREFIX) and (
            slug := (issue.translation_placeholders or {}).get("reference")
        ):
            # Keep the 2.15 repair UUID for an already active incident.
            if source in restored:
                self._legacy_apps[slug] = source
            source = self._app_key(slug)
        key = (issue.domain, issue.issue_id)
        self._sources[key] = source
        self._issues.setdefault(source, {})[key] = issue
        return source

    @callback
    def _issue_changed(self, event: Event) -> None:
        key = (event.data["domain"], event.data["issue_id"])
        old = self._sources.pop(key, None)
        if old is not None:
            del self._issues[old][key]
            if not self._issues[old]:
                del self._issues[old]
        issue = ir.async_get(self.hass).async_get_issue(*key)
        new = self._index(issue) if issue is not None else None
        if old and old != new:
            self._changed(old)
        if new:
            self._changed(new)

    def has_issue(self, source: str) -> bool:
        """Include dismissed issues when identifying a known cause."""
        return source in self._issues

    def issue(self, source: str) -> ir.IssueEntry | None:
        """Find a visible issue without walking the complete registry."""
        for issue in self._issues.get(source, {}).values():
            if issue.dismissed_version is not None:
                continue
            if entry_id := getattr(issue, "config_entry_id", None):
                entry = self.hass.config_entries.async_get_entry(entry_id)
                if entry and entry.disabled_by is not None:
                    continue
            return issue
        return None

    def ignored(self, source: str) -> bool:
        """Do not announce a recovery when an administrator dismissed a fault."""
        if source in self._issues and self.issue(source) is None:
            return True
        if system_state is None:
            return False
        if source == system_health.REBOOT:
            return system_state.async_get(self.hass).host_reboot_dismissed
        if source == system_health.RESTART:
            return system_state.async_get(self.hass).home_assistant_restart_dismissed
        return False

    def sources(self) -> set[str]:
        """Seed reconciliation; live events only affect the changed source."""
        return set(self._issues).union(
            self._app_sensors,
            backups.SOURCES,
            (system_health.RESTART, system_health.REBOOT),
        )

    @callback
    def _system_changed(self, _state: Any) -> None:
        self._changed(system_health.RESTART)
        self._changed(system_health.REBOOT)

    def restart_requested(self, source: str) -> bool:
        """Combine restart flags and repairs without duplicate alerts."""
        if source not in (system_health.RESTART, system_health.REBOOT):
            return False
        if self.ignored(source):
            return False
        if self.issue(source) is not None:
            return True
        if system_state is None:
            return False
        state = system_state.async_get(self.hass)
        if source == system_health.REBOOT:
            return state.host_reboot_required
        return state.home_assistant_restart_required

    @callback
    def _loaded(self, event: Event) -> None:
        if event.data.get("component") == "backup" and self.backup_manager is None:
            self._attach_backup()
            self._backup_changed(None)

    def _attach_backup(self) -> None:
        # Only import the component once Core has finished loading it.
        from homeassistant.components.backup import async_get_manager

        try:
            self.backup_manager = async_get_manager(self.hass)
        except HomeAssistantError:
            return
        self._unsubscribers.extend(
            (
                self.backup_manager.async_subscribe_events(self._backup_changed),
                self.backup_manager.async_subscribe_platform_events(
                    self._backup_changed
                ),
            )
        )

    @callback
    def _backup_changed(self, event: Any) -> None:
        # Creation, upload and cleanup can emit many intermediate events.
        if getattr(event, "manager_state", "idle") == "idle":
            for source in backups.SOURCES:
                self._changed(source)
