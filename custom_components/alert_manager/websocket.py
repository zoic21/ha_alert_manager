"""Internal WebSocket API used by the dedicated panel."""

from __future__ import annotations

import logging
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.components.websocket_api import ActiveConnection
from homeassistant.core import HomeAssistant

from .coherence import async_run_coherence_scan
from .const import DATA_COHERENCE_RESULT, DATA_MANAGER, MAX_NOTIFICATION_TARGETS
from .entity_export import EntityExportAttributeError, async_export_entities
from .manager import AlertManager

_LOGGER = logging.getLogger(__name__)

ERR_NOT_LOADED = "not_loaded"
ERR_VALIDATION = "invalid_format"
ALERT_IDS_SCHEMA = vol.All(
    [vol.All(str, vol.Length(min=1, max=512))],
    vol.Length(min=1, max=1000),
)

REPLACEMENT_SELECTION_SCHEMA = {
    vol.Required("preview_id"): vol.All(str, vol.Length(min=32, max=32)),
    vol.Required("occurrence_ids"): vol.All(
        [vol.All(str, vol.Length(min=1, max=4096))], vol.Length(min=1)
    ),
}


def _manager(
    hass: HomeAssistant, connection: ActiveConnection, message_id: int
) -> AlertManager | None:
    """Resolve the single manager and report reload windows cleanly."""
    manager: AlertManager | None = hass.data.get(DATA_MANAGER)
    if manager is None:
        connection.send_error(message_id, ERR_NOT_LOADED, "Alert Manager is not loaded")
    return manager


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command({vol.Required("type"): "alert_manager/config/get"})
async def websocket_config_get(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return complete configuration to an administrator."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(msg["id"], manager.get_config())


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/config/update",
        vol.Required("config"): dict,
    }
)
async def websocket_config_update(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Validate and apply a partial configuration update."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        await manager.async_update_config(msg["config"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], manager.get_config())


@websocket_api.async_response
@websocket_api.websocket_command({vol.Required("type"): "alert_manager/alerts/list"})
async def websocket_alerts_list(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return active and pending alerts to an authenticated user."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(msg["id"], manager.frontend_snapshot())


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/alerts/acknowledgement/update",
        vol.Required("alert_ids"): ALERT_IDS_SCHEMA,
        vol.Required("acknowledged"): bool,
        vol.Optional("duration"): vol.All(int, vol.Range(min=1, max=31536000)),
    }
)
async def websocket_alert_acknowledgements_update(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Update several acknowledgement states in one durable transaction."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        updated = await manager.async_set_acknowledgements(
            msg["alert_ids"],
            msg["acknowledged"],
            getattr(connection.user, "name", None) or None,
            duration=msg.get("duration"),
            actor_user_id=getattr(connection.user, "id", None),
        )
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], {"updated": updated})


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/alerts/reevaluate",
        vol.Required("alert_id"): vol.All(str, vol.Length(min=1, max=512)),
    }
)
async def websocket_alert_reevaluate(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Reevaluate the current state behind one alert."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        present = await manager.async_reevaluate_alert(msg["alert_id"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], {"present": present})


@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/history/list",
        vol.Optional("statistics_days"): vol.All(int, vol.In([7, 30])),
    }
)
async def websocket_history_list(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return the newest-first completed history to an authenticated user."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        result = await manager.async_history_snapshot(msg.get("statistics_days"))
        connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/coherence/scan",
        vol.Optional("after_current"): bool,
    }
)
async def websocket_coherence_scan(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Scan Home Assistant configuration for missing entity references."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    report = await async_run_coherence_scan(
        hass, after_current=msg.get("after_current", False)
    )
    connection.send_result(msg["id"], await manager.async_coherence_snapshot(report))


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/coherence/ignored_entities/add",
        vol.Required("entity_id"): str,
    }
)
async def websocket_coherence_ignored_entity_add(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Persist an entity exclusion for coherence scans."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        ignored = await manager.async_ignore_coherence_entity(msg["entity_id"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], {"ignored_entity_references": ignored})


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/coherence/ignored_entities/remove",
        vol.Required("entity_id"): str,
    }
)
async def websocket_coherence_ignored_entity_remove(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Remove an exclusion from future coherence scans."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        ignored = await manager.async_unignore_coherence_entity(msg["entity_id"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], {"ignored_entity_references": ignored})


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command({vol.Required("type"): "alert_manager/coherence/get"})
async def websocket_coherence_get(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return the latest persisted coherence report without starting a scan."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(
            msg["id"],
            await manager.async_coherence_snapshot(
                hass.data.get(DATA_COHERENCE_RESULT)
            ),
        )


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/coherence/corrections/preview",
        vol.Required("scanned_at"): str,
        vol.Required("row_indices"): vol.All(
            [vol.All(int, vol.Range(min=0))], vol.Length(min=1)
        ),
    }
)
async def websocket_coherence_corrections_preview(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Preview selected correctable rows through the existing replacement engine."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.async_preview_coherence_corrections(
            msg["scanned_at"], msg["row_indices"]
        )
    except ValueError as err:
        connection.send_error(msg["id"], str(err), str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/coherence/entity_replacement/preview",
        vol.Required("old_entity_id"): vol.All(str, vol.Length(min=3, max=255)),
        vol.Required("new_entity_id"): vol.All(str, vol.Length(min=3, max=255)),
    }
)
async def websocket_entity_replacement_preview(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Preview exact reference occurrences without writing configuration."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.entity_replacement.async_preview(
            msg["old_entity_id"],
            msg["new_entity_id"],
            scan_esphome=manager.config["coherence_scan_esphome"],
        )
    except ValueError as err:
        connection.send_error(msg["id"], str(err), str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/coherence/entity_replacement/prepare",
        **REPLACEMENT_SELECTION_SCHEMA,
    }
)
async def websocket_entity_replacement_prepare(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Prepare validated changes for the native HA configuration REST APIs."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.entity_replacement.async_prepare_apply(
            msg["preview_id"], msg["occurrence_ids"]
        )
    except ValueError as err:
        connection.send_error(msg["id"], str(err), str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/coherence/entity_replacement/apply",
        **REPLACEMENT_SELECTION_SCHEMA,
    }
)
async def websocket_entity_replacement_apply(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Apply only occurrences retained in the server-side preview."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.entity_replacement.async_apply(
            msg["preview_id"], msg["occurrence_ids"]
        )
    except ValueError as err:
        connection.send_error(msg["id"], str(err), str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {vol.Required("type"): "alert_manager/coherence/deleted_entities/list"}
)
async def websocket_deleted_entities_list(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return deleted entities retained by Home Assistant's entity registry."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(msg["id"], manager.deleted_entities_snapshot())


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {vol.Required("type"): "alert_manager/coherence/entity_renames/list"}
)
async def websocket_entity_renames_list(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return recorded entity-ID changes to an administrator."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(msg["id"], manager.entity_renames_snapshot())


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {vol.Required("type"): "alert_manager/coherence/entities/export"}
)
async def websocket_entities_export(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Download all known entities without changing HA or running a scan."""
    if _manager(hass, connection, msg["id"]) is None:
        return
    try:
        result = await async_export_entities(hass)
    except EntityExportAttributeError as err:
        _LOGGER.error("Cannot export entity attribute as JSON: %s", err)
        connection.send_error(msg["id"], "entity_export_failed", str(err))
        return
    except (TypeError, ValueError) as err:
        # Exception messages can contain private attribute values.
        _LOGGER.error("Cannot build entity inventory (%s)", type(err).__name__)
        connection.send_error(msg["id"], "entity_export_failed", "entity_export_failed")
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {vol.Required("type"): "alert_manager/history/config/get"}
)
async def websocket_history_config_get(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return history retention configuration to an administrator."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(msg["id"], manager.get_history_config())


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/history/config/update",
        vol.Required("retention_limit"): int,
    }
)
async def websocket_history_config_update(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Validate and apply a bounded history retention limit."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.async_set_history_limit(msg["retention_limit"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/history/clear",
        vol.Required("confirmed"): True,
    }
)
async def websocket_history_clear(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Clear history only after an explicit client confirmation marker."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(msg["id"], await manager.async_clear_history())


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/history/delete",
        vol.Required("event_ids"): ALERT_IDS_SCHEMA,
        vol.Required("confirmed"): True,
    }
)
async def websocket_history_delete(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Delete selected history occurrences after client confirmation."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(
            msg["id"], await manager.async_delete_history(msg["event_ids"])
        )


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command({vol.Required("type"): "alert_manager/packs/list"})
async def websocket_packs_list(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return automatic pack metadata and availability to an administrator."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(msg["id"], manager.get_packs())


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command({vol.Required("type"): "alert_manager/rules/list"})
async def websocket_rules_list(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return custom rules to an administrator."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(msg["id"], manager.get_config()["rules"])


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/rules/test",
        vol.Optional("history_days"): vol.In([1, 7, 30]),
        vol.Required("rule"): dict,
        vol.Optional("rule_id"): str,
    }
)
async def websocket_rule_test(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Evaluate a draft rule without changing Alert Manager state."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.async_test_rule(
            msg["rule"],
            rule_id=msg.get("rule_id"),
            **({"history_days": msg["history_days"]} if "history_days" in msg else {}),
        )
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/notifications/test",
        vol.Required("profile_id"): vol.All(str, vol.Length(min=1, max=64)),
        vol.Optional("expected_targets"): vol.All(
            [vol.All(str, vol.Length(min=1, max=255))],
            vol.Length(min=1, max=MAX_NOTIFICATION_TARGETS),
        ),
    }
)
async def websocket_notification_test(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Send a stateless test notification for one configured profile."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.async_test_notification_profile(
            msg["profile_id"], expected_targets=msg.get("expected_targets")
        )
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/notifications/stats/get",
        vol.Optional("include_disk_usage", default=False): bool,
    }
)
async def websocket_notification_stats_get(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return recent per-profile delivery counts without configuration data."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        disk_usage = (
            await manager.storage.async_disk_usage()
            if msg.get("include_disk_usage", False)
            else None
        )
        diagnostics = manager.statistics.snapshot()
        if disk_usage is not None:
            diagnostics["disk_usage"] = disk_usage
        connection.send_result(
            msg["id"],
            {
                **manager.notification_runtime.usage_snapshot(),
                "diagnostics": diagnostics,
            },
        )


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/rules/create",
        vol.Required("rule"): dict,
    }
)
async def websocket_rule_create(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Create a validated rule."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        rule = await manager.async_create_rule(msg["rule"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], rule)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/rules/update",
        vol.Required("rule_id"): str,
        vol.Required("rule"): dict,
    }
)
async def websocket_rule_update(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Update a validated rule without changing its id."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        rule = await manager.async_update_rule(msg["rule_id"], msg["rule"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], rule)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/notifications/yaml/validate",
        vol.Required("yaml"): str,
        vol.Required("profile_id"): str,
    }
)
async def websocket_notification_yaml_validate(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Validate a profile draft without changing the saved configuration."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        profile = await manager.async_validate_notification_profile_yaml(
            msg["yaml"], msg["profile_id"]
        )
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], profile)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/config/field/yaml/validate",
        vol.Required("yaml"): str,
        vol.Required("field_id"): str,
        vol.Optional("pack_id"): str,
    }
)
async def websocket_configuration_field_yaml_validate(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Validate one configuration panel without exposing a mutation path."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        value = await manager.async_validate_configuration_field_yaml(
            msg["yaml"], msg["field_id"], msg.get("pack_id")
        )
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], {"value": value})


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/rules/yaml/validate",
        vol.Required("yaml"): str,
        vol.Optional("rule_id"): str,
    }
)
async def websocket_rule_yaml_validate(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Validate YAML before switching back to the visual rule editor."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        rule = await manager.async_validate_rule_yaml(
            msg["yaml"], rule_id=msg.get("rule_id")
        )
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], rule)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/rules/yaml/create",
        vol.Required("yaml"): str,
    }
)
async def websocket_rule_yaml_create(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Create a custom rule from its YAML representation."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        rule = await manager.async_create_rule_yaml(msg["yaml"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], rule)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/rules/yaml/update",
        vol.Required("rule_id"): str,
        vol.Required("yaml"): str,
    }
)
async def websocket_rule_yaml_update(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Update a custom rule from YAML while retaining its id."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        rule = await manager.async_update_rule_yaml(msg["rule_id"], msg["yaml"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], rule)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command({vol.Required("type"): "alert_manager/config/export"})
async def websocket_config_export(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return a runtime-free YAML configuration export to an administrator."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        raw_yaml = await manager.async_export_config_yaml()
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], {"yaml": raw_yaml})


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {vol.Required("type"): "alert_manager/config/recovery/get"}
)
async def websocket_config_recovery_get(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return recovery state and automatic backup metadata."""
    if (manager := _manager(hass, connection, msg["id"])) is not None:
        connection.send_result(msg["id"], await manager.async_get_recovery_status())


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {vol.Required("type"): "alert_manager/config/backups/create"}
)
async def websocket_config_backup_create(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Snapshot the saved configuration and return updated metadata."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.async_create_config_backup()
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/config/backups/download",
        vol.Required("backup_id"): vol.All(str, vol.Length(min=1, max=64)),
    }
)
async def websocket_config_backup_download(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Download one validated configuration backup."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.async_get_config_backup_download(msg["backup_id"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/config/backups/restore",
        vol.Required("backup_id"): vol.All(str, vol.Length(min=1, max=64)),
        vol.Required("confirmed"): True,
    }
)
async def websocket_config_backup_restore(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Restore one backup only after explicit administrator confirmation."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.async_restore_config_backup(msg["backup_id"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    result["config"] = manager.get_config()
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/config/import/validate",
        vol.Required("yaml"): str,
    }
)
async def websocket_config_import_validate(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Prevalidate an import without modifying integration state."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        summary = await manager.async_preview_config_import(msg["yaml"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], summary)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/config/import",
        vol.Required("yaml"): str,
        vol.Required("confirmed"): True,
    }
)
async def websocket_config_import(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Replace the configuration after client-side explicit confirmation."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        result = await manager.async_import_config(msg["yaml"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    result["config"] = manager.get_config()
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@websocket_api.websocket_command(
    {
        vol.Required("type"): "alert_manager/rules/delete",
        vol.Required("rule_id"): str,
    }
)
async def websocket_rule_delete(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Delete a rule and resolve its active alert."""
    if (manager := _manager(hass, connection, msg["id"])) is None:
        return
    try:
        await manager.async_delete_rule(msg["rule_id"])
    except ValueError as err:
        connection.send_error(msg["id"], ERR_VALIDATION, str(err))
        return
    connection.send_result(msg["id"], {"deleted": True})


def async_register_websocket_commands(hass: HomeAssistant) -> None:
    """Register each command once for the Home Assistant process lifetime."""
    for command in (
        websocket_config_get,
        websocket_config_update,
        websocket_alerts_list,
        websocket_alert_acknowledgements_update,
        websocket_alert_reevaluate,
        websocket_history_list,
        websocket_coherence_get,
        websocket_coherence_scan,
        websocket_coherence_ignored_entity_add,
        websocket_coherence_ignored_entity_remove,
        websocket_coherence_corrections_preview,
        websocket_entity_replacement_preview,
        websocket_entity_replacement_prepare,
        websocket_entity_replacement_apply,
        websocket_deleted_entities_list,
        websocket_entity_renames_list,
        websocket_entities_export,
        websocket_history_config_get,
        websocket_history_config_update,
        websocket_history_clear,
        websocket_history_delete,
        websocket_packs_list,
        websocket_rules_list,
        websocket_rule_test,
        websocket_notification_test,
        websocket_notification_stats_get,
        websocket_rule_create,
        websocket_rule_update,
        websocket_rule_yaml_validate,
        websocket_notification_yaml_validate,
        websocket_configuration_field_yaml_validate,
        websocket_rule_yaml_create,
        websocket_rule_yaml_update,
        websocket_rule_delete,
        websocket_config_export,
        websocket_config_recovery_get,
        websocket_config_backup_create,
        websocket_config_backup_download,
        websocket_config_backup_restore,
        websocket_config_import_validate,
        websocket_config_import,
    ):
        websocket_api.async_register_command(hass, command)
