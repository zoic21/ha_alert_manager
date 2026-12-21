"""System faults explicitly reported by Home Assistant and the Supervisor."""

from __future__ import annotations

from typing import Any

from homeassistant.helpers import issue_registry as ir

from ..const import MAX_DELAY
from .base import AutomaticPack, PackConfigField

PACK_ID = "system_health"
PREFIX = f"{PACK_ID}:"
RESTART = PREFIX + "restart"
REBOOT = PREFIX + "reboot"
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
            return f"{PREFIX}{category}:{issue.issue_id}"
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


def condition(source: str, config: dict[str, Any]) -> tuple[str, int]:
    """Only requests to restart or reboot have a waiting period."""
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
    exception_targets=(),
    state_based=False,
    applies=lambda *_: False,
    evaluate=lambda *_: None,
    config_fields=(
        PackConfigField(
            "restart_delay", "number", "restart_delay", 86400, 0, MAX_DELAY, 1, "s"
        ),
    ),
)
