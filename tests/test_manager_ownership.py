"""Protect state ownership across the manager's remaining mixins."""

import ast
from pathlib import Path


def test_private_runtime_state_stays_with_its_owner():
    """Other mixins must use the owner's operations, including during rollback."""
    private = {
        "manager_transitions": {
            "_sequence_progress",
            "_sequence_timers",
            "_transition_observations",
            "_transition_confirmed",
            "_transition_rules_by_id",
        },
        "manager_templates": {
            "_template_dependents",
            "_template_domain_dependents",
            "_template_dynamic_infos",
            "_template_rate_limit_timers",
            "_template_time_dependencies",
            "_rule_template_render_info",
            "_rule_message_render_info",
        },
        "manager_runtime": {
            "_rule_next_evaluation",
            "_rule_recheck_timers",
            "_queued_expired_alert_ids",
            "_queued_public_refresh",
        },
        "manager_state": {
            "_timers",
            "_pending_history",
            "_history_archive_lock",
            "_administratively_removed",
            "_last_public_snapshot",
            "_public_snapshot_dirty",
        },
    }
    package = Path(__file__).parents[1] / "custom_components" / "alert_manager"
    for path in package.glob("manager_*.py"):
        used = {
            node.attr
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
            if isinstance(node, ast.Attribute)
            and isinstance(node.value, ast.Name)
            and node.value.id == "self"
        }
        for owner, fields in private.items():
            if path.stem != owner:
                assert not (used & fields), (path.name, owner, used & fields)
