"""Legacy configuration converts once, or remains recoverable without data loss."""

import asyncio
from copy import deepcopy
from types import SimpleNamespace

import pytest
import yaml
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from custom_components.alert_manager.config_defaults import DEFAULT_CONFIG
from custom_components.alert_manager.pack_migration import migrate_exclusions
from custom_components.alert_manager.pack_settings import resolve_settings
from custom_components.alert_manager.storage import _migrate_config_shape
from custom_components.alert_manager.validation import validate_config
from custom_components.alert_manager.yaml_io import (
    dump_config_yaml,
    import_summary,
    parse_config_yaml,
    parse_configuration_field_yaml,
)


def legacy_config():
    return {
        "global_delay": 123,
        "entity_delays": {"sensor.battery": 0},
        "excluded_entities": ["sensor.battery"],
        "excluded_devices": ["a" * 32],
        "excluded_labels": ["existing"],
        "automatic": {
            "battery": {
                "enabled": False,
                "delay": None,
                "device_thresholds": {"a" * 32: 20},
            },
            "execution_errors": {"failure_thresholds": {"automation.test": 3}},
            "flapping": {
                "entity_overrides": {
                    "sensor.battery": {
                        "enabled": False,
                        "occurrences": 7,
                        "window": 120,
                        "recovery": 60,
                    }
                },
                "source_packs": {"unavailable": {"window": 300}},
            },
        },
    }


def add_targets(hass):
    er.async_get(hass).entries["sensor.battery"] = SimpleNamespace(
        labels={"keep"}, device_id="a" * 32
    )
    dr.async_get(hass).entries["a" * 32] = SimpleNamespace(labels={"device_keep"})


def _assert_health_defaults(pack_id, pack):
    assert not pack["enabled"] and "delay" not in pack
    assert "device_overrides" not in pack
    if pack_id == "system_health":
        assert pack["entity_overrides"] == {}
        assert pack["monitor_stopped_apps"] is False
        assert pack["app_stop_delay"] == 900
    else:
        assert "entity_overrides" not in pack


def test_conversion_preserves_effective_values_and_sparse_inheritance():
    raw = legacy_config()
    before = deepcopy(raw)
    converted, changed = _migrate_config_shape(raw)
    assert changed and raw == before
    for key in ("excluded_entities", "excluded_devices"):
        converted.pop(key)
    config = validate_config(converted)
    for pack_id, pack in config["automatic"].items():
        if pack_id in ("integration_errors", "backups", "system_health"):
            _assert_health_defaults(pack_id, pack)
            continue
        if pack_id == "update_available":
            assert pack["delay"] == 300
            assert pack["entity_overrides"] == {}
            continue
        if pack_id == "flapping":
            continue
        assert pack["delay"] == (0 if pack_id == "execution_errors" else 123)
        if pack_id in ("connectivity", "unifi", "execution_errors"):
            assert "sensor.battery" not in pack["entity_overrides"]
        else:
            assert pack["entity_overrides"]["sensor.battery"] == {"delay": 0}
    assert config["automatic"]["battery"]["device_overrides"]["a" * 32] == {
        "threshold": 20
    }
    assert config["automatic"]["execution_errors"]["entity_overrides"][
        "automation.test"
    ] == {"failure_threshold": 3}
    values, _ = resolve_settings(
        config["automatic"]["flapping"], "sensor.battery", None, source_id="unavailable"
    )
    assert values["window"] == 300
    assert values["enabled"] is False
    repeated, changed = _migrate_config_shape(config)
    assert repeated == config and not changed


def test_exclusions_become_disabled_pack_exceptions_without_registry_writes(hass):
    add_targets(hass)
    converted, _ = _migrate_config_shape(legacy_config())
    before = deepcopy(converted)
    config = migrate_exclusions(converted)
    assert converted == before
    assert config["excluded_labels"] == ["existing"]
    assert "excluded_entities" not in config and "excluded_devices" not in config
    for pack_id, pack in config["automatic"].items():
        if pack_id in ("integration_errors", "backups", "system_health"):
            _assert_health_defaults(pack_id, pack)
            continue
        if pack_id == "update_available":
            assert pack["entity_overrides"] == {}
            assert "device_overrides" not in pack
            continue
        if pack_id in ("connectivity", "unifi", "execution_errors"):
            assert "sensor.battery" not in pack["entity_overrides"]
        else:
            assert pack["entity_overrides"]["sensor.battery"]["enabled"] is False
        if pack_id == "execution_errors":
            assert pack["device_overrides"] == {}
        else:
            assert pack["device_overrides"]["a" * 32]["enabled"] is False
    assert (
        config["automatic"]["battery"]["device_overrides"]["a" * 32]["threshold"] == 20
    )
    assert (
        config["automatic"]["unavailable"]["entity_overrides"]["sensor.battery"][
            "delay"
        ]
        == 0
    )
    assert er.async_get(hass).entries["sensor.battery"].labels == {"keep"}
    assert dr.async_get(hass).entries["a" * 32].labels == {"device_keep"}
    assert not lr.async_get(hass).labels
    for registry in (lr.async_get(hass), er.async_get(hass), dr.async_get(hass)):
        assert registry.saved is None
    assert migrate_exclusions(converted) == config
    assert migrate_exclusions(config) == config
    assert parse_config_yaml(dump_config_yaml(config)) == config


def test_orphan_exclusions_are_retained_and_override_enabled_exceptions():
    converted, _ = _migrate_config_shape(legacy_config())
    converted["automatic"]["unavailable"]["entity_overrides"]["sensor.battery"][
        "enabled"
    ] = True
    converted["automatic"]["flapping"]["source_packs"]["unavailable"][
        "entity_overrides"
    ]["sensor.battery"]["enabled"] = True
    config = migrate_exclusions(converted)
    for pack_id, pack in config["automatic"].items():
        if pack_id in ("integration_errors", "backups", "system_health"):
            _assert_health_defaults(pack_id, pack)
            continue
        if pack_id == "update_available":
            assert pack["entity_overrides"] == {}
            assert "device_overrides" not in pack
            continue
        if pack_id in ("connectivity", "unifi", "execution_errors"):
            assert "sensor.battery" not in pack["entity_overrides"]
        else:
            assert resolve_settings(pack, "sensor.battery", None)[0]["enabled"] is False
        if pack_id == "execution_errors":
            assert pack["device_overrides"] == {}
        else:
            assert (
                resolve_settings(pack, "sensor.future", "a" * 32)[0]["enabled"] is False
            )
    assert (
        resolve_settings(
            config["automatic"]["flapping"],
            "sensor.battery",
            None,
            source_id="unavailable",
        )[0]["enabled"]
        is False
    )


@pytest.mark.parametrize(
    "field,value",
    [
        ("excluded_entities", "sensor.a"),
        ("excluded_entities", ["not-an-entity"]),
        ("excluded_devices", {}),
        ("excluded_devices", [None]),
    ],
)
def test_invalid_exclusions_preserve_original_for_retry(field, value):
    converted, _ = _migrate_config_shape(legacy_config())
    converted[field] = value
    before = deepcopy(converted)
    with pytest.raises(ValueError):
        migrate_exclusions(converted)
    assert converted == before


def test_old_yaml_uses_the_same_boundary_conversion(hass):
    add_targets(hass)
    raw = legacy_config()
    for pack in ("unavailable", "connectivity", "unifi"):
        raw["automatic"][pack] = {"enabled": True, "delay": None}
    imported = parse_config_yaml(
        yaml.safe_dump({"version": 1, "config": raw, "rules": []})
    )
    assert "excluded_entities" not in imported
    assert "excluded_devices" not in imported
    assert imported["automatic"]["battery"]["hysteresis"] == 0
    assert import_summary(imported)["pack_exceptions"] == 10
    loaded, _ = _migrate_config_shape(raw)
    assert validate_config(migrate_exclusions(imported)) == validate_config(
        migrate_exclusions(loaded)
    )


def test_battery_hysteresis_migrates_storage_and_yaml_only_when_absent():
    current = deepcopy(DEFAULT_CONFIG)
    current["automatic"]["battery"]["hysteresis"] = 2.5
    exported = yaml.safe_load(dump_config_yaml(current))
    assert parse_config_yaml(yaml.safe_dump(exported)) == current
    del exported["config"]["automatic"]["battery"]["hysteresis"]
    old = deepcopy(current)
    del old["automatic"]["battery"]["hysteresis"]
    migrated, changed = _migrate_config_shape(old)
    assert changed and "hysteresis" not in old["automatic"]["battery"]
    assert migrated["automatic"]["battery"]["hysteresis"] == 0
    assert _migrate_config_shape(migrated) == (migrated, False)
    assert parse_config_yaml(yaml.safe_dump(exported)) == migrated
    pack = parse_configuration_field_yaml("pack: {threshold: 15}", "pack", "battery")
    assert pack["hysteresis"] == 0


@pytest.mark.parametrize("value", [-1, 101, float("nan"), True])
def test_invalid_battery_hysteresis_is_rejected(value):
    with pytest.raises(ValueError, match="hysteresis"):
        validate_config({"automatic": {"battery": {"hysteresis": value}}})


def test_canonical_ui_rejects_legacy_fields_and_duplicate_yaml_targets():
    for key, value in (
        ("global_delay", 20),
        ("entity_delays", {}),
        ("excluded_entities", ["sensor.a"]),
        ("excluded_devices", ["a" * 32]),
    ):
        with pytest.raises(ValueError):
            validate_config({**deepcopy(DEFAULT_CONFIG), key: value})
    with pytest.raises(ValueError):
        parse_config_yaml(
            "version: 2\nconfig:\n  automatic:\n    battery:\n"
            "      entity_overrides:\n        sensor.a: {threshold: 10}\n"
            "        sensor.a: {threshold: 20}\nrules: []\n"
        )


def test_failed_startup_migration_keeps_original_store_without_reconciliation(
    hass, entry
):
    from custom_components.alert_manager.manager import AlertManager

    original = {"config": legacy_config(), "alerts": {}}
    original["config"]["excluded_entities"] = ["invalid entity id"]
    hass.stores["alert_manager"] = deepcopy(original)
    hass.states.set("sensor.battery", "unavailable")
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    assert manager.recovery_active
    assert not manager.records
    assert hass.stores["alert_manager"] == original
    assert not hass.bus.fired


@pytest.mark.parametrize(
    "pack_id,expected",
    [
        (
            "unavailable",
            {
                "sensor.future",
                "binary_sensor.future",
                "device_tracker.future",
                "automation.future",
                "script.future",
                "update.future",
            },
        ),
        (
            "flapping",
            {
                "sensor.future",
                "binary_sensor.future",
                "device_tracker.future",
                "automation.future",
                "script.future",
                "update.future",
            },
        ),
        ("battery", {"sensor.future", "binary_sensor.future"}),
        ("connectivity", {"binary_sensor.future"}),
        ("unifi", {"device_tracker.future"}),
        ("execution_errors", {"automation.future", "script.future"}),
        ("update_available", {"update.future"}),
    ],
)
def test_exclusion_migration_filters_each_pack_without_losing_possible_targets(
    pack_id, expected
):
    raw = {
        "excluded_entities": [
            "sensor.future",
            "binary_sensor.future",
            "device_tracker.future",
            "automation.future",
            "script.future",
            "update.future",
        ],
        "excluded_devices": ["a" * 32],
    }
    config = migrate_exclusions(raw)
    pack = config["automatic"][pack_id]
    assert pack["entity_overrides"] == {
        target: {"enabled": False} for target in expected
    }
    devices = (
        {}
        if pack_id in ("execution_errors", "update_available")
        else {"a" * 32: {"enabled": False}}
    )
    assert pack.get("device_overrides", {}) == devices
    assert migrate_exclusions(config) == config


def test_already_migrated_exceptions_are_cleaned_and_persisted(hass, entry):
    from custom_components.alert_manager.manager import AlertManager

    config = deepcopy(DEFAULT_CONFIG)
    config["automatic"]["execution_errors"]["entity_overrides"] = {
        "sensor.impossible": {"enabled": False, "delay": 12},
        "automation.future": {"enabled": False, "failure_threshold": 3},
    }
    config["automatic"]["execution_errors"]["device_overrides"] = {
        "a" * 32: {"enabled": False}
    }
    config["automatic"]["flapping"]["source_packs"].update(
        {
            "execution_errors": {
                "entity_overrides": {
                    "binary_sensor.impossible": {"enabled": False},
                    "script.future": {"enabled": False, "occurrences": 4},
                },
                "device_overrides": {"a" * 32: {"enabled": False}},
            }
        }
    )
    before = deepcopy(config)
    cleaned = migrate_exclusions(config)
    assert config == before
    execution = cleaned["automatic"]["execution_errors"]
    assert execution["entity_overrides"] == {
        "automation.future": {"enabled": False, "failure_threshold": 3}
    }
    assert execution["device_overrides"] == {}
    source = cleaned["automatic"]["flapping"]["source_packs"]["execution_errors"]
    assert source["entity_overrides"] == {
        "script.future": {"enabled": False, "occurrences": 4}
    }
    assert source["device_overrides"] == {}
    assert validate_config(config) == cleaned
    assert parse_config_yaml(dump_config_yaml(config)) == cleaned
    hass.stores["alert_manager"] = {"config": config, "alerts": {}}
    manager = AlertManager(hass, entry)
    asyncio.run(manager.async_setup())
    assert not manager.recovery_active
    assert manager.config == cleaned
    assert hass.stores["alert_manager"]["config"] == cleaned
