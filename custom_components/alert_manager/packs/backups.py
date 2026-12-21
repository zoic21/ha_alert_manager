"""Automatic Home Assistant backup checks, independent of Alert Manager exports."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from ..const import MAX_DELAY
from .base import AutomaticPack, PackConfigField, PackMatch, PackNeutral, PackRecheck

PACK_ID = "backups"
PREFIX = f"{PACK_ID}:"
AUTOMATIC = PREFIX + "automatic"
LOCAL_ONLY = PREFIX + "local_only"
SOURCES = (AUTOMATIC, LOCAL_ONLY)
_LOCAL_AGENTS = {"backup.local", "hassio.local"}
_FAILURES = {
    "automatic_backup_failed_create": "backup_failed",
    "automatic_backup_failed_upload_agents": "backup_upload",
    "automatic_backup_failed_addons": "backup_partial",
    "automatic_backup_failed_folders": "backup_partial",
}


def _failure(issue: Any) -> str:
    """Distinguish a missing copy from missing content without exposing paths."""
    if issue.translation_key == "automatic_backup_failed_agents_addons_folders":
        fields = issue.translation_placeholders or {}
        if fields.get("failed_agents", "-") != "-":
            return "backup_partial_upload"
        return "backup_partial"
    return _FAILURES.get(issue.translation_key, "backup_failed")


def check(
    source: str, manager: Any, issue: Any, config: dict[str, Any], now: datetime
) -> PackMatch | PackRecheck | PackNeutral | None:
    """One incident for the automatic backup and a separate destination check."""
    if source == LOCAL_ONLY and not config["check_offsite"]:
        return None
    if source == AUTOMATIC and issue is not None:
        return PackMatch(condition_key=f"automatic.{_failure(issue)}")
    if manager is None:
        return PackNeutral()
    data = manager.config.data
    destinations = data.create_backup.agent_ids
    if not destinations:
        return None
    if source == LOCAL_ONLY:
        if set(destinations) <= _LOCAL_AGENTS:
            return PackMatch(condition_key="automatic.backup_local_only")
        return None

    # A missing timestamp on a new installation is not an overdue backup.
    # An automatic backup run by an automation also updates this timestamp.
    last = data.last_completed_automatic_backup
    if last is None:
        return None
    seconds = (
        config["max_age"] or (2 if data.schedule.recurrence == "daily" else 8) * 86400
    )
    deadline = last.astimezone(UTC) + timedelta(seconds=seconds)
    remaining = (deadline - now.astimezone(UTC)).total_seconds()
    if remaining > 0:
        return PackRecheck(remaining)
    if manager.state != "idle":
        return PackNeutral()
    return PackMatch(condition_key="automatic.backup_overdue")


PACK = AutomaticPack(
    id=PACK_ID,
    order=7,
    translation_key=PACK_ID,
    prerequisites=(),
    default_enabled=False,
    uses_delay=False,
    exception_targets=(),
    state_based=False,
    applies=lambda *_: False,
    evaluate=lambda *_: None,
    config_fields=(
        PackConfigField("max_age", "number", "backup_max_age", 0, 0, MAX_DELAY, 1, "s"),
        PackConfigField("check_offsite", "boolean", "backup_check_offsite", False),
    ),
)
