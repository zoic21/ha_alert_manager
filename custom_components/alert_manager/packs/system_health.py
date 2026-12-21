"""System faults explicitly reported by Home Assistant and the Supervisor."""

from __future__ import annotations

from typing import Any

from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import State
from homeassistant.helpers import issue_registry as ir

from ..const import MAX_DELAY
from .base import AutomaticPack, PackConfigField, PackNeutral, entity_exclusions

PACK_ID = "system_health"
PREFIX = f"{PACK_ID}:"
RESTART = PREFIX + "restart"
REBOOT = PREFIX + "reboot"
APP_PREFIX = PREFIX + "app_start:"
APP_STOPPED = "automatic.system_app_stopped"
_SUPERVISOR_KEYS = {
    "issue_system_free_space": "disk_space",
    "issue_system_disk_lifetime": "disk_wear",
    "issue_system_ntp_sync_failed": "clock",
    "issue_system_reboot_required": "reboot",
    "issue_addon_boot_fail": "app_start",
}


def issue_source(issue: ir.IssueEntry) -> str | None:
    """Use a stable category, except for independent application failures."""
    if issue.domain == "hassio":
        if issue.issue_id.startswith("unhealthy_system_"):
            return PREFIX + "supervisor"
        category = _SUPERVISOR_KEYS.get(issue.translation_key)
        if category == "app_start":
            return APP_PREFIX + issue.issue_id
        return PREFIX + category if category else None
    if issue.domain == "homeassistant" and issue.issue_id.startswith(
        "storage_corruption_"
    ):
        return PREFIX + "storage"
    if issue.domain == "recorder" and issue.severity == ir.IssueSeverity.CRITICAL:
        return PREFIX + "database"
    if issue.domain == "marketplace" and issue.translation_key in (
        "restart_required",
        "restart_required_uninstall",
    ):
        return RESTART
    return None


def app_condition(
    issue: ir.IssueEntry | None, state: State | None, config: dict[str, Any]
) -> tuple[str, int] | PackNeutral | None:
    """A boot failure takes priority over an ordinary stopped sensor."""
    if issue is not None:
        return "automatic.system_app_start", 0
    if state is None or state.state not in (STATE_ON, STATE_OFF):
        return PackNeutral()
    if state.state == STATE_OFF:
        return APP_STOPPED, config["app_stop_delay"]
    return None


def condition(source: str, config: dict[str, Any]) -> tuple[str, int]:
    """Apply the configured grace period to restart and reboot requests."""
    category = source.removeprefix(PREFIX).partition(":")[0]
    delay = config["restart_delay"] if source in (RESTART, REBOOT) else 0
    return f"automatic.system_{category}", delay


PACK = AutomaticPack(
    id=PACK_ID,
    order=8,
    translation_key=PACK_ID,
    prerequisites=(),
    default_enabled=False,
    uses_delay=False,
    target_filter={
        "domain": "binary_sensor",
        "integration": "hassio",
        "device_class": "running",
    },
    exception_targets=("entity",),
    state_based=False,
    applies=lambda *_: False,
    evaluate=lambda *_: None,
    config_fields=(
        PackConfigField(
            "restart_delay", "number", "restart_delay", 86400, 0, MAX_DELAY, 1, "s"
        ),
        PackConfigField(
            "monitor_stopped_apps", "boolean", "monitor_stopped_apps", False
        ),
        PackConfigField(
            "app_stop_delay", "number", "app_stop_delay", 900, 0, MAX_DELAY, 1, "s"
        ),
        entity_exclusions("binary_sensor", "excluded_apps"),
    ),
)
