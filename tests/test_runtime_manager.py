"""Loop-safety and event-coalescing tests for the runtime manager."""

from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from itertools import pairwise
from types import SimpleNamespace
from unittest.mock import Mock
from zoneinfo import ZoneInfo

import pytest
from homeassistant.const import ATTR_DEVICE_CLASS
from homeassistant.core import Event, State
from pack_test_helpers import automatic_settings

from custom_components.alert_manager import manager_runtime
from custom_components.alert_manager.const import EVENT_ALERT_RESOLVED
from custom_components.alert_manager.manager import AlertManager
from custom_components.alert_manager.models import AlertStatus
from custom_components.alert_manager.packs import PACKS
from custom_components.alert_manager.sensor import AlertManagerSensor
from custom_components.alert_manager.yaml_io import dump_config_yaml


def run(coroutine):
    return asyncio.run(coroutine)


def make_manager(hass, entry):
    manager = AlertManager(hass, entry)
    run(manager.async_setup())
    return manager


def _rule(**changes):
    rule = {
        "name": "Runtime guard",
        "entity_ids": ["sensor.source"],
        "operator": "equals",
        "value": "on",
        "duration": 900,
        "source": "state",
    }
    rule.update(changes)
    return rule


def _state_event(entity_id, old_state, new_state):
    return Event(
        {
            "entity_id": entity_id,
            "old_state": old_state,
            "new_state": new_state,
        }
    )


@pytest.mark.parametrize("source", ["automatic", "custom", "record"])
@pytest.mark.parametrize(
    "exclusion",
    [None, "entity_label", "device_label", "entity_disabled", "device_disabled"],
)
def test_source_routing_preserves_eligibility_boundaries(
    hass, entry, registry_entry, device_entry, source, exclusion
):
    """Labels only filter automatic sources; registry disablers filter all sources."""
    entity_id = "sensor.source"
    hass.label_registry.labels["skip"] = SimpleNamespace(label_id="skip")
    device = device_entry(hass)
    entity = registry_entry(hass, entity_id, device_id=device.id)
    hass.states.set(entity_id, "unavailable" if source == "record" else "on")

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager.async_update_config({"excluded_labels": ["skip"]})
        if source == "custom":
            await manager.async_create_rule(_rule(value="off"))
        if source == "record":
            assert "unavailable:sensor.source" in manager.records
        else:
            assert not manager.records

        if exclusion == "entity_label":
            entity.labels.add("skip")
        elif exclusion == "device_label":
            device.labels.add("skip")
        elif exclusion == "entity_disabled":
            entity.disabled_by = "user"
        elif exclusion == "device_disabled":
            device.disabled_by = "user"

        expected = exclusion is None or (
            exclusion in ("entity_label", "device_label") and source != "automatic"
        )
        assert manager._state_event_affects_source(Event(), entity_id) is expected
        await manager.async_unload()

    asyncio.run(scenario())


def test_jinja_condition_rejects_alert_manager_entity(hass, entry):
    """A self-referential condition is rejected before configuration changes."""
    hass.states.set("sensor.source", "on")
    manager = make_manager(hass, entry)

    with pytest.raises(ValueError, match="cannot reference Alert Manager entities"):
        run(
            manager.async_create_rule(
                _rule(
                    condition_template=(
                        "{{ states('sensor.alert_manager_main_active') == '0' }}"
                    )
                )
            )
        )

    assert manager.config["rules"] == []


def test_jinja_message_rejects_renamed_alert_manager_entity(
    hass, entry, registry_entry
):
    """Registry-renamed integration entities are rejected in message Jinja too."""
    hass.states.set("sensor.source", "on")
    registry_entry(hass, "sensor.renamed_alert_count", platform="alert_manager")
    manager = make_manager(hass, entry)

    with pytest.raises(ValueError, match=r"sensor\.renamed_alert_count"):
        run(
            manager.async_create_rule(
                _rule(message="Count: {{ states('sensor.renamed_alert_count') }}")
            )
        )


def test_plain_message_can_name_alert_manager_entity(hass, entry):
    """A plain message is not Jinja and therefore is not falsely rejected."""
    hass.states.set("sensor.source", "on")
    manager = make_manager(hass, entry)

    created = run(
        manager.async_create_rule(
            _rule(message="See sensor.alert_manager_main_active for details")
        )
    )

    assert created["message"] == "See sensor.alert_manager_main_active for details"


@pytest.mark.parametrize("mutation", ["rule", "import"])
def test_explicit_message_edit_refreshes_active_alert_once(hass, entry, mutation):
    """Editing a rule refreshes its active message without tracking it afterward."""

    async def scenario():
        hass.states.set("sensor.source", "on")
        hass.states.set("binary_sensor.cloudflared_running", "off")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(_rule(duration=0, message=None))
        alert_id = f"rule:{created['id']}:sensor.source"
        assert manager.records[alert_id].details.message is None

        changes = {
            "message": "Status {{ states('binary_sensor.cloudflared_running') }}"
        }
        if mutation == "rule":
            await manager.async_update_rule(created["id"], changes)
        else:
            config = manager.get_config()
            config["rules"][0].update(changes)
            await manager.async_import_config(dump_config_yaml(config))

        record = manager.records[alert_id]
        assert record.status is AlertStatus.ACTIVE
        assert record.details.message == "Status off"
        assert record.details.condition != record.details.message
        assert record.details.condition_key == "rule.generated"
        assert "binary_sensor.cloudflared_running" not in manager._template_dependents

        hass.states.set("binary_sensor.cloudflared_running", "on")
        manager._state_changed(
            Event({"entity_id": "binary_sensor.cloudflared_running"})
        )
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        assert manager.records[alert_id].details.message == "Status off"

    asyncio.run(scenario())


def test_numeric_threshold_edit_immediately_resolves_active_rule(hass, entry, set_now):
    """An edited comparison is applied to the current state immediately."""

    async def scenario():
        start = datetime(2026, 9, 2, 19, 47, 34, tzinfo=UTC)
        set_now(start)
        hass.states.set("sensor.source", "9.2", {"unit_of_measurement": "°C"})
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(
            _rule(operator="above", value=9, duration=2400)
        )
        alert_id = f"rule:{created['id']}:sensor.source"

        set_now(start + timedelta(minutes=40))
        await manager.async_evaluate_entity("sensor.source")
        assert manager.records[alert_id].status is AlertStatus.ACTIVE

        hass.bus.fired.clear()
        await manager.async_update_rule(created["id"], {"value": 9.5})

        assert alert_id not in manager.records
        assert any(event == EVENT_ALERT_RESOLVED for event, _data in hass.bus.fired)

    asyncio.run(scenario())


def test_legacy_self_referential_rule_is_disabled(hass, entry):
    """Unsafe rules persisted by older versions are retained but disabled."""
    hass.states.set("sensor.source", "on")
    manager = make_manager(hass, entry)
    created = run(manager.async_create_rule(_rule()))
    manager.config["rules"][0]["condition_template"] = (
        "{{ states('sensor.alert_manager_main_pending') }}"
    )
    manager.config["rules"][0]["enabled"] = True

    assert manager._remove_own_rule_sources() is True
    assert manager.config["rules"][0]["id"] == created["id"]
    assert manager.config["rules"][0]["enabled"] is False


def test_own_state_change_never_schedules_evaluation(hass, entry):
    """Alert Manager publications cannot feed back into the detection engine."""
    manager = make_manager(hass, entry)
    before = list(entry.created_task_names)

    manager._state_changed(Event({"entity_id": "sensor.alert_manager_main_active"}))

    assert entry.created_task_names == before


def test_coherence_sensor_state_change_evaluates_its_custom_rule(hass, entry):
    """The sole loop-safe integration sensor remains event driven."""

    async def scenario():
        entity_id = "sensor.alert_manager_coherence_issue"
        hass.states.set(entity_id, "0", {"scanned_at": "2026-08-24T12:00:00+00:00"})
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(
            _rule(
                name="Coherence",
                entity_ids=[entity_id],
                operator="above",
                value=0,
                duration=0,
            )
        )
        old_state = hass.states.get(entity_id)
        hass.states.set(entity_id, "1", {"scanned_at": "2026-08-24T13:00:00+00:00"})
        manager._state_changed(
            _state_event(entity_id, old_state, hass.states.get(entity_id))
        )
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        assert f"rule:{created['id']}:{entity_id}" in manager.records

    asyncio.run(scenario())


def test_sensors_reuse_last_published_snapshot(hass, entry, monkeypatch):
    """Aggregate sensors consume the manager snapshot without rebuilding it."""
    manager = make_manager(hass, entry)
    calls = 0
    original = manager.public_snapshot

    def count_snapshot():
        nonlocal calls
        calls += 1
        return original()

    monkeypatch.setattr(manager, "public_snapshot", count_snapshot)
    sensor = AlertManagerSensor(
        manager,
        "main_active",
        "alert_manager_main_active",
        "mdi:alert-circle",
        "active_count",
        "alerts",
        "alerts",
    )
    snapshot = manager._last_public_snapshot
    sensor._last_written_partition = (
        manager.monitoring_enabled,
        snapshot["active_count"],
        snapshot["alerts"],
        snapshot["tracked_count"],
        snapshot["startup"]["in_progress"],
        snapshot["startup"]["stabilization_until"],
    )
    sensor._async_manager_updated()

    assert calls == 0


def test_ordinary_state_change_skips_unavailable_only_evaluation(
    hass, entry, monkeypatch
):
    """Normal value churn is ignored when only unavailable could match it."""

    async def scenario():
        hass.states.set("sensor.noisy", "1")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        old_state = hass.states.get("sensor.noisy")
        before = list(entry.created_task_names)
        base_eligible = Mock(wraps=manager._is_base_eligible)
        automatic_eligible = Mock(wraps=manager._is_automatic_eligible)
        monkeypatch.setattr(manager, "_is_base_eligible", base_eligible)
        monkeypatch.setattr(manager, "_is_automatic_eligible", automatic_eligible)

        hass.states.set("sensor.noisy", "2")
        new_state = hass.states.get("sensor.noisy")
        manager._state_changed(_state_event("sensor.noisy", old_state, new_state))

        assert base_eligible.call_count == 0
        assert automatic_eligible.call_count == 0
        assert entry.created_task_names == before
        assert manager._evaluation_flush_scheduled is False

    asyncio.run(scenario())


def test_runtime_checks_pack_applicability_before_should_evaluate(
    hass, entry, monkeypatch
):
    """A pack callback is never invoked for an unrelated entity domain."""

    async def scenario():
        hass.states.set("sensor.unrelated", "1")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        calls = 0

        def should_evaluate(_hass, _old_state, _new_state, _config):
            nonlocal calls
            calls += 1
            return True

        patched_packs = tuple(
            replace(pack, should_evaluate=should_evaluate)
            if pack.id == "execution_errors"
            else pack
            for pack in PACKS
        )
        # Exercise the pack's own guard even if the domain index is bypassed.
        monkeypatch.setattr(manager_runtime, "state_packs", lambda _: patched_packs)

        old_state = hass.states.get("sensor.unrelated")
        hass.states.set("sensor.unrelated", "2")
        new_state = hass.states.get("sensor.unrelated")
        manager._state_changed(_state_event("sensor.unrelated", old_state, new_state))

        assert calls == 0

    asyncio.run(scenario())


def test_unavailable_transition_remains_evaluated(hass, entry, monkeypatch):
    """Entering unavailable still opens the automatic alert after filtering."""

    async def scenario():
        hass.states.set("sensor.noisy", "1")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        old_state = hass.states.get("sensor.noisy")
        base_eligible = Mock(wraps=manager._is_base_eligible)
        automatic_eligible = Mock(wraps=manager._is_automatic_eligible)
        monkeypatch.setattr(manager, "_is_base_eligible", base_eligible)
        monkeypatch.setattr(manager, "_is_automatic_eligible", automatic_eligible)

        hass.states.set("sensor.noisy", "unavailable")
        new_state = hass.states.get("sensor.noisy")
        manager._state_changed(_state_event("sensor.noisy", old_state, new_state))

        assert base_eligible.call_count == 1
        assert automatic_eligible.call_count == 1
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        assert "unavailable:sensor.noisy" in manager.records

    asyncio.run(scenario())


def test_battery_pack_transition_remains_evaluated(hass, entry):
    """Relevant automatic pack sources are not dropped by the early filter."""

    async def scenario():
        attributes = {ATTR_DEVICE_CLASS: "battery"}
        hass.states.set("sensor.battery", "50", attributes)
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        old_state = hass.states.get("sensor.battery")

        hass.states.set("sensor.battery", "10", attributes)
        new_state = hass.states.get("sensor.battery")
        manager._state_changed(_state_event("sensor.battery", old_state, new_state))
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        assert "battery:sensor.battery" in manager.records

    asyncio.run(scenario())


def test_new_entity_lifecycle_updates_automatic_tracking(hass, entry):
    """Entity creation remains relevant so tracked_count cannot become stale."""

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        before = manager._tracked_count()

        hass.states.set("sensor.new_source", "ok")
        new_state = hass.states.get("sensor.new_source")
        manager._state_changed(_state_event("sensor.new_source", None, new_state))
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        assert manager._tracked_count() == before + 1
        assert manager._last_public_snapshot["tracked_count"] == before + 1

    asyncio.run(scenario())


def test_noop_jinja_batch_skips_publication(hass, entry, monkeypatch):
    """A dependency re-evaluation with no output change does not build a snapshot."""

    async def scenario():
        hass.states.set("sensor.source", "on")
        hass.states.set("binary_sensor.guard", "off")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager.async_create_rule(
            _rule(condition_template="{{ is_state('binary_sensor.guard', 'on') }}")
        )
        publish_calls = 0

        def count_publish(*, force=False):
            nonlocal publish_calls
            publish_calls += 1

        monkeypatch.setattr(manager, "_publish_if_changed", count_publish)
        old_state = hass.states.get("binary_sensor.guard")
        hass.states.set("binary_sensor.guard", "off")
        new_state = hass.states.get("binary_sensor.guard")
        manager._state_changed(
            _state_event("binary_sensor.guard", old_state, new_state)
        )
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        assert publish_calls == 0

    asyncio.run(scenario())


def test_pending_visibility_timer_still_publishes_without_store_change(hass, entry):
    """Presentation-only timers publish even when the record itself is unchanged."""

    async def scenario():
        hass.states.set("sensor.source", "on")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(_rule())
        alert_id = f"rule:{created['id']}:sensor.source"
        record = manager.records[alert_id]
        assert manager._last_public_snapshot["pending_count"] == 0
        before_saves = hass.store_save_count

        record.visible_at = record.detected_at
        manager._timer_due(alert_id)
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        assert hass.store_save_count == before_saves
        assert manager._last_public_snapshot["pending_count"] == 1

    asyncio.run(scenario())


def test_jinja_dependencies_are_reverse_indexed_and_batched(hass, entry):
    """One dependency event evaluates all sources without storing fresh pending."""

    async def scenario():
        hass.states.set("sensor.one", "on")
        hass.states.set("sensor.two", "on")
        hass.states.set("binary_sensor.guard", "off")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager.async_create_rule(
            _rule(
                entity_ids=["sensor.one", "sensor.two"],
                condition_template="{{ is_state('binary_sensor.guard', 'on') }}",
            )
        )

        dependents = manager._template_dependents["binary_sensor.guard"]
        assert {dependency[2] for dependency in dependents} == {
            "sensor.one",
            "sensor.two",
        }
        assert manager._template_dynamic_infos == {}

        before_saves = hass.store_save_count
        hass.states.set("binary_sensor.guard", "on")
        manager._state_changed(Event({"entity_id": "binary_sensor.guard"}))
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        rule_id = manager.config["rules"][0]["id"]
        assert f"rule:{rule_id}:sensor.one" in manager.records
        assert f"rule:{rule_id}:sensor.two" in manager.records
        assert hass.store_save_count == before_saves
        assert entry.created_task_names[-1] == "alert_manager state-change batch"
        assert entry.created_task_eager_starts[-1] is False

    asyncio.run(scenario())


def test_variation_reference_follows_required_jinja_window(hass, entry):
    """The reference is captured on true, reused, then reset on false."""

    async def scenario():
        hass.states.set("sensor.source", "10")
        hass.states.set("binary_sensor.guard", "off")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(
            _rule(
                source="state_variation",
                operator="above",
                value=5,
                duration=0,
                condition_template=("{{ is_state('binary_sensor.guard', 'on') }}"),
            )
        )
        baseline_key = f"{created['id']}:sensor.source"
        alert_id = f"rule:{created['id']}:sensor.source"
        assert baseline_key not in manager._variation_baselines

        hass.states.set("binary_sensor.guard", "on")
        await manager.async_evaluate_entity("sensor.source")
        assert manager._variation_baselines[baseline_key] == 10
        assert alert_id not in manager.records

        before_saves = hass.store_save_count
        hass.states.set("sensor.source", "14")
        await manager.async_evaluate_entity("sensor.source")
        assert alert_id not in manager.records
        assert hass.store_save_count == before_saves

        hass.states.set("sensor.source", "16")
        await manager.async_evaluate_entity("sensor.source")
        assert manager.records[alert_id].details.value == 6

        hass.states.set("binary_sensor.guard", "off")
        await manager.async_evaluate_entity("sensor.source")
        assert baseline_key not in manager._variation_baselines
        assert alert_id not in manager.records

        hass.states.set("sensor.source", "20")
        await manager.async_evaluate_entity("sensor.source")
        hass.states.set("binary_sensor.guard", "on")
        await manager.async_evaluate_entity("sensor.source")
        assert manager._variation_baselines[baseline_key] == 20

        hass.states.set("sensor.source", "26")
        await manager.async_evaluate_entity("sensor.source")
        assert manager.records[alert_id].details.value == 6

    asyncio.run(scenario())


def test_variation_template_error_preserves_reference(hass, entry, monkeypatch):
    """An indeterminate gate preserves the window until a confirmed false result."""

    async def scenario():
        hass.states.set("sensor.source", "10")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(
            _rule(
                source="state_variation",
                operator="above",
                value=5,
                duration=0,
                condition_template="{{ true }}",
            )
        )
        baseline_key = f"{created['id']}:sensor.source"
        assert manager._variation_baselines[baseline_key] == 10

        original = manager._evaluate_rule_condition_template
        monkeypatch.setattr(
            manager,
            "_evaluate_rule_condition_template",
            lambda _rule, _state, _current, *, track: (None, "render failed"),
        )
        evaluation = manager._evaluate_custom_rule(
            manager._rules[0],
            hass.states.get("sensor.source"),
            dry_run=True,
        )
        assert evaluation.error_code == "condition_template_error"
        assert manager._variation_baselines[baseline_key] == 10

        await manager.async_evaluate_entity("sensor.source")

        assert manager._variation_baselines[baseline_key] == 10
        hass.states.set("sensor.source", "16")
        monkeypatch.setattr(manager, "_evaluate_rule_condition_template", original)
        await manager.async_evaluate_entity("sensor.source")
        alert_id = f"rule:{created['id']}:sensor.source"
        assert manager.records[alert_id].details.value == 6
        monkeypatch.setattr(
            manager,
            "_evaluate_rule_condition_template",
            lambda _rule, _state, _current, *, track: (False, None),
        )
        await manager.async_evaluate_entity("sensor.source")
        assert baseline_key not in manager._variation_baselines
        assert alert_id not in manager.records

    asyncio.run(scenario())


def test_variation_reference_survives_restart_while_gate_remains_true(hass, entry):
    """A restart cannot silently move the beginning of an ongoing window."""

    async def scenario():
        hass.states.set("sensor.source", "10")
        hass.states.set("binary_sensor.guard", "on")
        first = AlertManager(hass, entry)
        await first.async_setup()
        created = await first.async_create_rule(
            _rule(
                source="state_variation",
                operator="above",
                value=5,
                duration=0,
                condition_template=("{{ is_state('binary_sensor.guard', 'on') }}"),
            )
        )
        baseline_key = f"{created['id']}:sensor.source"
        assert hass.stores["alert_manager"]["variation_baselines"] == {
            baseline_key: 10.0
        }

        hass.states.set("sensor.source", "16")
        restarted = AlertManager(hass, entry)
        await restarted.async_setup()
        reconciliation_timer = next(
            timer
            for timer in hass.timers
            if not timer["cancelled"]
            and "_schedule_startup_reconciliation" in timer["action"].__qualname__
        )
        reconciliation_timer["action"](reconciliation_timer["point"])
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        alert_id = f"rule:{created['id']}:sensor.source"
        assert restarted._variation_baselines[baseline_key] == 10
        assert restarted.records[alert_id].details.value == 6

    asyncio.run(scenario())


def test_variation_threshold_edit_does_not_move_the_window_start(hass, entry):
    """Changing alert criteria keeps the start chosen by the unchanged gate."""

    async def scenario():
        hass.states.set("sensor.source", "10")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(
            _rule(
                source="state_variation",
                operator="above",
                value=5,
                duration=0,
                condition_template="{{ true }}",
            )
        )
        baseline_key = f"{created['id']}:sensor.source"
        hass.states.set("sensor.source", "12")
        await manager.async_evaluate_entity("sensor.source")

        await manager.async_update_rule(created["id"], {"value": 20})
        assert manager._variation_baselines[baseline_key] == 10

        await manager.async_update_rule(
            created["id"], {"condition_template": "{{ false }}"}
        )
        assert baseline_key not in manager._variation_baselines

    asyncio.run(scenario())


def test_attribute_variation_uses_one_nested_numeric_attribute(hass, entry):
    """Attribute variation keeps its own reference and tolerates missing data."""

    async def scenario():
        hass.states.set(
            "sensor.source",
            "online",
            {"metrics": {"power": "100"}},
        )
        hass.states.set("binary_sensor.guard", "off")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(
            _rule(
                source="attribute_variation",
                attribute="metrics.power",
                operator="above",
                value=20,
                duration=0,
                condition_template=("{{ is_state('binary_sensor.guard', 'on') }}"),
            )
        )
        baseline_key = f"{created['id']}:sensor.source"
        alert_id = f"rule:{created['id']}:sensor.source"
        assert baseline_key not in manager._variation_baselines

        hass.states.set("binary_sensor.guard", "on")
        await manager.async_evaluate_entity("sensor.source")
        assert manager._variation_baselines[baseline_key] == 100

        hass.states.set("sensor.source", "online", {})
        await manager.async_evaluate_entity("sensor.source")
        assert manager._variation_baselines[baseline_key] == 100
        assert alert_id not in manager.records

        hass.states.set(
            "sensor.source",
            "online",
            {"metrics": {"power": "125"}},
        )
        await manager.async_evaluate_entity("sensor.source")
        assert manager.records[alert_id].details.value == 25
        assert manager.records[alert_id].details.attribute == "metrics.power"

        hass.states.set("binary_sensor.guard", "off")
        await manager.async_evaluate_entity("sensor.source")
        assert baseline_key not in manager._variation_baselines
        assert alert_id not in manager.records

        hass.states.set(
            "sensor.source",
            "online",
            {"metrics": {"power": "130", "voltage": "230"}},
        )
        hass.states.set("binary_sensor.guard", "on")
        await manager.async_evaluate_entity("sensor.source")
        assert manager._variation_baselines[baseline_key] == 130

        await manager.async_update_rule(created["id"], {"attribute": "metrics.voltage"})
        # Updating the source attribute clears the old reference, then the
        # update's immediate evaluation captures the new attribute value.
        assert manager._variation_baselines[baseline_key] == 230

    asyncio.run(scenario())


def test_registry_changes_are_coalesced(hass, entry):
    """Multiple registry events before the worker runs schedule one full scan."""

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        before = len(entry.created_task_names)

        manager._registry_changed(Event())
        manager._registry_changed(Event())
        manager._registry_changed(Event())
        assert len(entry.created_task_names) == before + 1

        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert manager._registry_evaluation_scheduled is False

    asyncio.run(scenario())


def _render_info(**changes):
    values = {
        "entities": frozenset(),
        "all_states": False,
        "all_states_lifecycle": False,
        "domains": frozenset(),
        "domains_lifecycle": frozenset(),
        "has_time": False,
        "rate_limit": None,
        "filter": lambda _entity_id: False,
        "filter_lifecycle": lambda _entity_id: False,
    }
    values.update(changes)
    return SimpleNamespace(**values)


def test_jinja_time_dependency_refreshes_at_next_minute(hass, entry, set_now):
    """A now()/utcnow() dependency refreshes on the next minute boundary."""
    start = datetime(2026, 8, 27, 12, 34, 17, tzinfo=UTC)
    set_now(start)
    manager = make_manager(hass, entry)
    dependency_key = ("condition", "rule-id", "sensor.source")
    manager._index_render_info(
        "condition",
        ("rule-id", "sensor.source"),
        _render_info(has_time=True),
    )

    assert dependency_key in manager._template_time_dependencies
    timer = hass.timers[-1]
    assert timer["point"] == datetime(2026, 8, 27, 12, 35, tzinfo=UTC)
    queued = []
    manager._queue_entity_evaluations = lambda entity_ids, **_kwargs: queued.extend(
        entity_ids
    )
    timer["action"](timer["point"])
    assert queued == ["sensor.source"]


def test_jinja_lifecycle_uses_the_lifecycle_filter_only(hass, entry):
    """Entity creation follows RenderInfo.filter_lifecycle, like Home Assistant."""
    manager = make_manager(hass, entry)
    manager._index_render_info(
        "condition",
        ("watched-domain", "sensor.source"),
        _render_info(
            domains_lifecycle=frozenset({"sensor"}),
            filter_lifecycle=lambda entity_id: entity_id.startswith("sensor."),
        ),
    )
    manager._index_render_info(
        "condition",
        ("states-only", "sensor.other"),
        _render_info(
            all_states=True,
            filter=lambda _entity_id: True,
            filter_lifecycle=lambda _entity_id: False,
        ),
    )
    queued = []
    manager._queue_entity_evaluations = lambda entity_ids, **_kwargs: queued.extend(
        entity_ids
    )

    manager._state_changed(_state_event("sensor.new", None, State("sensor.new", "on")))

    assert "sensor.source" in queued
    assert "sensor.other" not in queued


@pytest.mark.parametrize(
    "start",
    [
        datetime(2026, 8, 27, 12, tzinfo=UTC),
        datetime(2026, 3, 29, 1, 59, 30, tzinfo=ZoneInfo("Europe/Paris")),
        datetime(2026, 10, 25, 2, 59, 30, tzinfo=ZoneInfo("Europe/Paris")),
        datetime(2026, 10, 25, 2, 10, tzinfo=ZoneInfo("Europe/Paris"), fold=1),
    ],
)
def test_dynamic_jinja_rate_limit_queues_one_trailing_refresh(
    hass, entry, set_now, start
):
    """Broad templates coalesce state churn until RenderInfo's limit expires."""
    set_now(start)
    manager = make_manager(hass, entry)
    info = _render_info(
        all_states=True,
        rate_limit=60,
        filter=lambda _entity_id: True,
    )
    dependency_key = ("condition", "rule-id", "sensor.source")
    manager._index_render_info("condition", ("rule-id", "sensor.source"), info)
    queued = []
    manager._queue_entity_evaluations = lambda entity_ids, **_kwargs: queued.extend(
        entity_ids
    )

    assert not manager._dynamic_dependency_matches(
        dependency_key,
        info,
        "binary_sensor.changed",
        lifecycle=False,
    )
    assert dependency_key in manager._template_rate_limit_timers
    first_timer = hass.timers[-1]
    until = start.astimezone(UTC) + timedelta(seconds=60)
    assert first_timer["point"].astimezone(UTC) == until

    manager._dynamic_dependency_matches(
        dependency_key,
        info,
        "binary_sensor.changed_again",
        lifecycle=False,
    )
    assert len(manager._template_rate_limit_timers) == 1
    set_now(until.astimezone(start.tzinfo))
    first_timer["action"](first_timer["point"])
    assert queued == ["sensor.source"]
    assert manager._dynamic_dependency_matches(
        dependency_key, info, "binary_sensor.changed", lifecycle=False
    )
    assert manager._template_rate_limit_until[dependency_key].astimezone(UTC) == (
        until + timedelta(seconds=60)
    )


@pytest.mark.parametrize("stopping", [False, True])
def test_failed_rule_edit_preserves_deferred_jinja_refresh_until_shutdown(
    hass, entry, monkeypatch, set_now, stopping
):
    """Undo an edit without losing a delayed render or reviving cancelled timers."""
    start = datetime(2026, 8, 27, 12, 34, 17, tzinfo=UTC)
    set_now(start)
    hass.states.set("sensor.source", "on")
    manager = make_manager(hass, entry)
    rule = run(manager.async_create_rule(_rule(condition_template="{{ true }}")))
    pair = (rule["id"], "sensor.source")
    key = ("condition", *pair)
    info = _render_info(
        all_states=True,
        has_time=True,
        rate_limit=60,
        filter=lambda _entity_id: True,
    )
    manager._rule_template_render_info[pair] = info
    manager._index_render_info("condition", pair, info)
    tick = hass.timers[-1]
    assert not manager._template_targets("binary_sensor.changed", lifecycle=False)
    deferred = hass.timers[-1]
    assert deferred["point"] == start + timedelta(seconds=60)

    async def fail():
        if stopping:
            manager._begin_shutdown()
        raise OSError("storage unavailable")

    set_now(start + timedelta(seconds=20))
    monkeypatch.setattr(manager, "_async_save_state", fail)
    with pytest.raises(OSError):
        run(manager.async_update_rule(rule["id"], {"enabled": False}))

    assert tick["cancelled"] and deferred["cancelled"]
    queued = []
    manager._queue_entity_evaluations = lambda entity_ids, **_kwargs: queued.extend(
        entity_ids
    )
    set_now(deferred["point"])
    tick["action"](tick["point"])
    deferred["action"](deferred["point"])
    assert not queued
    if stopping:
        assert manager._template_time_timer is None
        assert not manager._template_rate_limit_timers
        return

    assert manager._template_time_timer is not None
    assert manager._template_rate_limit_until[key] == deferred["point"]
    assert set(manager._template_rate_limit_timers) == {key}
    (restored,) = (
        item
        for item in hass.timers
        if item["point"] == deferred["point"] and not item["cancelled"]
    )
    restored["action"](restored["point"])
    assert queued == ["sensor.source"]
    assert not manager._template_rate_limit_timers


@pytest.mark.parametrize(
    "entity_id", ["sensor.alert_manager_coherence_issue", "sensor.renamed_coherence"]
)
@pytest.mark.parametrize("kind", ["condition", "message"])
def test_coherence_dependency_reacts_without_source_change(
    hass, entry, registry_entry, entity_id, kind
):
    """Allowed own dependencies update other entities' rules and live messages."""

    async def scenario():
        registry_entry(
            hass,
            entity_id,
            platform="alert_manager",
            unique_id="alert_manager_coherence_issue",
        )
        hass.states.set("sensor.source", "on")
        hass.states.set(entity_id, "0")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        options = (
            {"condition_template": "{{ is_state('" + entity_id + "', '1') }}"}
            if kind == "condition"
            else {
                "message": "{{ states('" + entity_id + "') }}",
                "update_message_when_active": True,
            }
        )
        created = await manager.async_create_rule(_rule(duration=0, **options))
        alert_id = f"rule:{created['id']}:sensor.source"
        assert (kind, created["id"], "sensor.source") in manager._template_dependents[
            entity_id
        ]
        if kind == "condition":
            assert alert_id not in manager.records
        else:
            assert manager.records[alert_id].details.message == "0"
        old_state = hass.states.get(entity_id)
        hass.states.set(entity_id, "1")
        manager._state_changed(
            _state_event(entity_id, old_state, hass.states.get(entity_id))
        )
        await manager._async_flush_queued_evaluations()
        assert manager.records[alert_id].status is AlertStatus.ACTIVE
        if kind == "message":
            assert manager.records[alert_id].details.message == "1"
        else:
            old_state = hass.states.get(entity_id)
            hass.states.set(entity_id, "0")
            manager._state_changed(
                _state_event(entity_id, old_state, hass.states.get(entity_id))
            )
            await manager._async_flush_queued_evaluations()
            assert alert_id not in manager.records
        await manager.async_unload()

    asyncio.run(scenario())


def test_entity_rename_migrates_config_and_active_occurrence(hass, entry, set_now):
    """A registry rename preserves references and the current alert lifecycle."""

    async def scenario():
        start = datetime(2026, 8, 27, 12, tzinfo=UTC)
        set_now(start)
        hass.states.set("sensor.old", "on")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(
            _rule(entity_ids=["sensor.old"], duration=0)
        )
        old_alert_id = f"rule:{created['id']}:sensor.old"
        await manager.async_acknowledge(old_alert_id, "Admin")
        await manager.async_update_config(
            {
                **automatic_settings(delays={"sensor.old": 123}),
                "excluded_labels": ["excluded"],
            }
        )
        original = manager.records[old_alert_id]
        detected_at = original.detected_at
        active_since = original.active_since

        renamed_state = hass.states.data.pop("sensor.old")
        renamed_state.entity_id = "sensor.new"
        hass.states.data["sensor.new"] = renamed_state
        manager._registry_changed(
            Event(
                {
                    "action": "update",
                    "entity_id": "sensor.new",
                    "old_entity_id": "sensor.old",
                    "changes": {"entity_id": "sensor.new"},
                }
            )
        )
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        new_alert_id = f"rule:{created['id']}:sensor.new"
        assert manager.config["rules"][0]["entity_ids"] == ["sensor.new"]
        assert manager.config["automatic"]["unavailable"]["entity_overrides"] == {
            "sensor.new": {"delay": 123}
        }
        assert manager.config["excluded_labels"] == ["excluded"]
        assert old_alert_id not in manager.records
        record = manager.records[new_alert_id]
        assert old_alert_id not in manager._record_ids_by_entity.get(
            "sensor.old", set()
        )
        assert manager._record_ids_by_entity == {"sensor.new": {new_alert_id}}
        assert record.detected_at == detected_at
        assert record.active_since == active_since
        assert record.acknowledged_by == "Admin"

    asyncio.run(scenario())


@pytest.mark.parametrize("repeated_hour", [False, True])
def test_entity_rename_collision_keeps_retained_record_provenance(
    hass, entry, set_now, repeated_hour
):
    """A rename collision cannot strip startup protection from the kept record."""

    async def scenario():
        start = datetime(2026, 8, 27, 12, tzinfo=UTC)
        if repeated_hour:
            start = datetime(2026, 10, 25, 2, 55, tzinfo=ZoneInfo("Europe/Paris"))
        set_now(start)
        hass.states.set("sensor.old", "on")
        hass.states.set("sensor.new", "on")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(
            _rule(entity_ids=["sensor.old", "sensor.new"])
        )
        old_alert_id = f"rule:{created['id']}:sensor.old"
        new_alert_id = f"rule:{created['id']}:sensor.new"
        manager.records[old_alert_id].detected_at = (
            start.astimezone(UTC) + timedelta(minutes=10)
        ).astimezone(start.tzinfo)
        manager._unverified_restored_alert_ids = {new_alert_id}
        manager._pending_entity_renames = {"sensor.old": "sensor.new"}

        assert manager._apply_pending_entity_renames() is True

        assert old_alert_id not in manager.records
        assert set(manager.records) == {new_alert_id}
        assert manager.records[new_alert_id].detected_at == start
        assert manager._unverified_restored_alert_ids == {new_alert_id}

    asyncio.run(scenario())


def test_runtime_keeps_delay_recheck_semantics(hass, entry, set_now):
    """Changing a duration still rechecks an already active occurrence."""

    async def scenario():
        start = datetime(2026, 8, 27, 12, tzinfo=UTC)
        set_now(start)
        hass.states.set("sensor.source", "on")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(_rule(duration=0))

        await manager.async_update_rule(created["id"], {"duration": 60})

        record = manager.records[f"rule:{created['id']}:sensor.source"]
        assert record.status is AlertStatus.PENDING
        assert record.due_at == start + timedelta(seconds=60)

    asyncio.run(scenario())


def test_runtime_rule_cleanup_remains_silent(hass, entry):
    """Disabling a rule is configuration cleanup, not condition recovery."""

    async def scenario():
        hass.states.set("sensor.source", "on")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        created = await manager.async_create_rule(_rule(duration=0))
        hass.bus.fired.clear()

        await manager.async_update_rule(created["id"], {"enabled": False})

        assert manager.records == {}
        assert manager._record_ids_by_entity == {}
        assert not [
            event for event, _data in hass.bus.fired if event == EVENT_ALERT_RESOLVED
        ]

    asyncio.run(scenario())


@pytest.mark.parametrize(
    ("changes", "evaluations", "presentation", "notifications"),
    [
        ({"coherence_schedule": "daily"}, 0, 0, 0),
        ({"coherence_scan_esphome": False}, 0, 0, 0),
        ({"coherence_report_disabled_entities": True}, 0, 0, 0),
        ({"coherence_ignored_entity_references": ["sensor.missing"]}, 0, 0, 0),
        ({"pending_display_delay": 23}, 0, 1, 0),
        (
            {
                "notification_profiles": [
                    {
                        "id": "test",
                        "name": "Test",
                        "enabled": True,
                        "targets": ["notify.test"],
                        "label_ids": [],
                        "default_policy": {
                            "notify_on_start": True,
                            "notify_on_resolved": True,
                            "reminder_interval": None,
                        },
                        "exceptions": [],
                    }
                ]
            },
            0,
            0,
            1,
        ),
        (automatic_settings(delay=123), 1, 0, 1),
        (
            automatic_settings(delay=123, automatic={"battery": {"threshold": 23}}),
            1,
            0,
            1,
        ),
    ],
)
def test_config_update_work_matches_changed_values(
    hass, entry, monkeypatch, changes, evaluations, presentation, notifications
):
    """One save does only the necessary runtime work and one main-store write."""
    from unittest.mock import AsyncMock

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        evaluate = AsyncMock(wraps=manager.async_evaluate_all)
        visibility = Mock(wraps=manager._reschedule_hidden_pending_visibility)
        notify = AsyncMock()
        save = AsyncMock(wraps=manager.storage._store.async_save)
        monkeypatch.setattr(manager, "async_evaluate_all", evaluate)
        monkeypatch.setattr(
            manager, "_reschedule_hidden_pending_visibility", visibility
        )
        monkeypatch.setattr(manager, "_async_refresh_notification_runtime", notify)
        monkeypatch.setattr(manager.storage._store, "async_save", save)
        # The UI includes unchanged detection fields in a general settings save.
        await manager.async_update_config(
            {"automatic": manager.get_config()["automatic"], **changes}
        )
        assert evaluate.await_count == evaluations
        assert visibility.call_count == presentation
        assert notify.await_count == notifications
        assert save.await_count == 1
        await manager.async_update_config(changes)
        assert save.await_count == 1

    run(scenario())


def test_large_scan_yields_during_tracking_and_evaluation(hass, entry, monkeypatch):
    """Thousands of states allow another task to run within each bounded batch."""
    from unittest.mock import AsyncMock

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        for index in range(3000):
            hass.states.set(f"sensor.load_{index}", "unavailable")
        all_states = Mock(wraps=hass.states.async_all)
        evaluate = AsyncMock(wraps=manager.async_evaluate_entity)
        monkeypatch.setattr(hass.states, "async_all", all_states)
        monkeypatch.setattr(manager, "async_evaluate_entity", evaluate)
        progress = []
        task = asyncio.create_task(manager.async_evaluate_all(save=False))
        while not task.done():
            progress.append(
                (len(manager._automatic_tracked_entities), evaluate.await_count)
            )
            await asyncio.sleep(0)
        await task
        assert all_states.call_count == 1
        assert evaluate.await_count == 3000
        assert len(manager.records) == 3000
        assert any(0 < tracked < 3000 for tracked, _ in progress)
        counts = [evaluated for _, evaluated in progress]
        assert max(b - a for a, b in pairwise(counts)) <= 50

    run(scenario())


@pytest.mark.parametrize("reconciling", [False, True])
def test_queued_evaluations_yield_without_extra_writes(
    hass, entry, monkeypatch, reconciling
):
    """Live and startup queues yield in bounded batches and keep one final write."""
    from unittest.mock import AsyncMock

    from custom_components.alert_manager.runtime_phase import RuntimePhase

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        for index in range(300):
            entity_id = f"sensor.batch_{index:03}"
            hass.states.set(entity_id, "unavailable")
            manager._queued_evaluation_entities.add(entity_id)
        save = AsyncMock(wraps=manager._async_save_state)
        monkeypatch.setattr(manager, "_async_save_state", save)
        if reconciling:
            manager._runtime_phase = RuntimePhase.RECONCILING
            operation = manager._async_drain_startup_state_events()
        else:
            operation = manager._async_flush_queued_evaluations()
        task = asyncio.create_task(operation)
        progress = []
        while not task.done():
            progress.append(len(manager.records))
            await asyncio.sleep(0)
        await task
        progress.append(len(manager.records))
        assert progress[-1] == 300
        assert max(b - a for a, b in pairwise(progress)) <= 50
        assert save.await_count == (0 if reconciling else 1)
        assert not manager._queued_evaluation_entities
        await manager.async_unload()

    run(scenario())


@pytest.mark.parametrize("shutdown", [False, True])
def test_state_batch_handles_events_and_shutdown_at_yield(hass, entry, shutdown):
    """A yield retains newer observations and stops work at the shutdown boundary."""

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        for index in range(100):
            entity_id = f"sensor.batch_{index:03}"
            hass.states.set(entity_id, "unavailable")
            manager._queued_evaluation_entities.add(entity_id)
        task = asyncio.create_task(manager._async_flush_queued_evaluations())
        await asyncio.sleep(0)
        assert len(manager.records) == 50
        if shutdown:
            manager._begin_shutdown()
        else:
            entity_id = "sensor.batch_000"
            old_state = hass.states.get(entity_id)
            new_state = hass.states.set(entity_id, "ok")
            manager._state_changed(_state_event(entity_id, old_state, new_state))
        await task
        await asyncio.sleep(0)
        assert not manager._evaluation_flush_scheduled
        if shutdown:
            assert len(manager.records) == 50
        else:
            assert len(manager.records) == 99
            assert "unavailable:sensor.batch_000" not in manager.records
        await manager.async_unload()

    run(scenario())


@pytest.mark.parametrize("broad_event", [False, True])
def test_registry_entity_targets_and_broad_fallback(
    hass, entry, monkeypatch, broad_event
):
    """Known entity changes coalesce; an ambiguous event upgrades to a full scan."""
    from unittest.mock import AsyncMock

    async def scenario():
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        hass.states.set("sensor.target", "unavailable")
        hass.states.set("sensor.other", "unavailable")
        evaluate = AsyncMock(wraps=manager.async_evaluate_all)
        entity = AsyncMock(wraps=manager.async_evaluate_entity)
        monkeypatch.setattr(manager, "async_evaluate_all", evaluate)
        monkeypatch.setattr(manager, "async_evaluate_entity", entity)
        manager._registry_changed(
            Event(data={"action": "update", "entity_id": "sensor.target"})
        )
        manager._registry_changed(
            Event(data={"action": "update", "entity_id": "sensor.target"})
        )
        if broad_event:
            manager._registry_changed(Event())
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert evaluate.await_count == int(broad_event)
        assert {call.args[0] for call in entity.await_args_list} == (
            {"sensor.target", "sensor.other"} if broad_event else {"sensor.target"}
        )
        assert "unavailable:sensor.target" in manager.records

    run(scenario())


def test_delete_rule_while_paused_does_not_resolve_on_resume(hass, entry):
    hass.states.set("sensor.source", "on")
    manager = make_manager(hass, entry)
    rule = run(manager.async_create_rule(_rule(duration=0)))
    key = f"rule:{rule['id']}:sensor.source"
    assert manager.records[key].status is AlertStatus.ACTIVE
    run(manager.async_set_monitoring(False))
    run(manager.async_delete_rule(rule["id"]))
    assert key not in hass.stores["alert_manager"]["alerts"]
    run(manager.async_set_monitoring(True))
    assert key not in manager.records
    assert not manager.history
    assert not any(name == EVENT_ALERT_RESOLVED for name, _ in hass.bus.fired)


@pytest.mark.parametrize("attribute", [None, "data.power"])
@pytest.mark.parametrize("intermediate", ["0", "21", "unavailable", "unknown"])
def test_batched_values_only_restart_interrupted_delays(
    hass, entry, set_now, attribute, intermediate
):
    def reading(value):
        if attribute and value not in ("unknown", "unavailable"):
            return hass.states.set("sensor.source", "on", {"data": {"power": value}})
        return hass.states.set("sensor.source", value)

    async def scenario():
        old = reading("20")
        manager = AlertManager(hass, entry)
        await manager.async_setup()

        async def threshold(limit):
            rule = await manager.async_create_rule(
                _rule(
                    source="value",
                    attribute=attribute,
                    duration=60,
                    operator="above",
                    value=limit,
                )
            )
            return f"rule:{rule['id']}:sensor.source"

        key = await threshold(10)
        other = await threshold(-1)
        original = manager.records[key]
        start = original.detected_at
        before = hass.store_save_count
        set_now(start + timedelta(seconds=59))
        for value in (intermediate, "22"):
            new = reading(value)
            manager._state_changed(_state_event("sensor.source", old, new))
            old = new
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        record = manager.records[key]
        uninterrupted = intermediate == "21"
        assert (record is original) == uninterrupted
        assert record.due_at == start + timedelta(seconds=60 if uninterrupted else 119)
        assert hass.store_save_count <= before + 1
        assert not manager.history
        assert not manager._interrupted_pending
        set_now(original.due_at)
        await manager.async_evaluate_entity("sensor.source")
        assert (record.status is AlertStatus.ACTIVE) == uninterrupted
        assert (manager.records[other].status is AlertStatus.ACTIVE) == (
            intermediate in ("0", "21")
        )
        set_now(record.due_at)
        await manager.async_evaluate_entity("sensor.source")
        assert record.status is AlertStatus.ACTIVE
        assert not manager.history

    run(scenario())


@pytest.mark.parametrize(
    "gap", ["unknown", "unavailable", "removed", "missing_attribute", "invalid"]
)
@pytest.mark.parametrize("new_cycle", [True, False])
def test_variation_window_during_measurement_gap(hass, entry, gap, new_cycle):
    async def scenario():
        source = "sensor.source"
        guard = "binary_sensor.guard"
        hass.states.set(source, "on", {"data": {"power": "10"}})
        hass.states.set(guard, "on")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        rule = await manager.async_create_rule(
            _rule(
                source="value_variation",
                attribute="data.power",
                operator="above",
                value=5,
                duration=0,
                condition_template="{{ is_state('binary_sensor.guard', 'on') }}",
            )
        )
        key = f"{rule['id']}:{source}"

        async def change(entity_id, value, attrs=None):
            old = hass.states.get(entity_id)
            if value is None:
                hass.states.data.pop(entity_id)
                new = None
            else:
                new = hass.states.set(entity_id, value, attrs)
            manager._state_changed(_state_event(entity_id, old, new))
            await asyncio.sleep(0)
            await asyncio.sleep(0)

        if gap == "removed":
            await change(source, None)
        elif gap == "missing_attribute":
            await change(source, "on")
        elif gap == "invalid":
            await change(source, "on", {"data": {"power": "invalid"}})
        else:
            await change(source, gap, {"data": {"power": "10"}})
        assert manager._variation_baselines[key] == 10
        if new_cycle:
            await change(guard, "off")
            assert key not in manager._variation_baselines
            assert key not in hass.stores["alert_manager"].get(
                "variation_baselines", {}
            )
            await change(guard, "on")
            assert key not in manager._variation_baselines
        await change(source, "on", {"data": {"power": "20"}})
        assert manager._variation_baselines[key] == (20 if new_cycle else 10)
        assert (f"rule:{key}" in manager.records) == (not new_cycle)

    run(scenario())


def test_unrelated_overrides_skip_resolution_on_events_and_full_scans(
    hass, entry, registry_entry, device_entry, monkeypatch
):
    """No inheritance work is needed for sensors without matching overrides."""
    source = "sensor.power"
    registry_entry(hass, source, device_id=device_entry(hass).id)
    old = hass.states.set(source, "409")
    manager = make_manager(hass, entry)
    resolve = Mock(wraps=manager_runtime.resolve_settings)
    monkeypatch.setattr(manager_runtime, "resolve_settings", resolve)
    manager._state_changed(_state_event(source, old, hass.states.set(source, "410")))
    resolve.assert_not_called()
    pack = {
        "device_overrides": {"b" * 32: {"delay": 120}},
        "entity_overrides": {"sensor.other": {"enabled": False}},
    }
    run(manager.async_update_config({"automatic": {"unavailable": pack}}))
    old = hass.states.get(source)
    manager._state_changed(_state_event(source, old, hass.states.set(source, "411")))
    run(manager.async_evaluate_all())
    resolve.assert_not_called()
    assert not manager._queued_evaluation_entities


def test_pack_settings_follow_current_parent_and_entity_exceptions(
    hass, entry, registry_entry, device_entry
):
    """A device reassignment must not reuse settings from its previous parent."""
    source = "sensor.power"
    child = device_entry(hass)
    parent = device_entry(hass, device_id="b" * 32)
    registry_entry(hass, source, device_id=child.id)
    manager = make_manager(hass, entry)
    pack = {"delay": 900, "device_overrides": {parent.id: {"delay": 300}}}
    run(manager.async_update_config({"automatic": {"unavailable": pack}}))
    assert manager._pack_settings("unavailable", source)["delay"] == 900
    child.parent_device_id = parent.id
    assert manager._pack_settings("unavailable", source)["delay"] == 300
    run(
        manager.async_update_config(
            {"automatic": {"unavailable": {"entity_overrides": {source: {"delay": 0}}}}}
        )
    )
    assert manager._pack_settings("unavailable", source)["delay"] == 0
    assert not manager._pack_settings("flapping", source, source_id="missing")[
        "enabled"
    ]


def test_disabled_rule_skips_events_and_scans_but_retains_edits_and_renames(
    hass, entry, monkeypatch
):
    """Inactive custom sources stay editable without participating in detection."""

    async def scenario():
        old = hass.states.set("sensor.source", "10")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager.async_update_config(
            {"automatic": {"unavailable": {"enabled": False}}}
        )
        rule = await manager.async_create_rule(
            _rule(enabled=False, operator="above", value=5, duration=0)
        )
        await manager.async_update_rule(rule["id"], {"label_ids": ["power"]})
        assert manager._tracked_count() == 0
        new = hass.states.set("sensor.source", "11")
        with monkeypatch.context() as patch:
            evaluate = Mock(wraps=manager.async_evaluate_entity)
            patch.setattr(manager, "async_evaluate_entity", evaluate)
            manager._state_changed(_state_event("sensor.source", old, new))
            assert not manager._queued_evaluation_entities
            await manager._async_periodic_check(new.last_updated)
            await manager.async_evaluate_all()
            evaluate.assert_not_called()
        hass.states.data.pop("sensor.source")
        hass.states.set("sensor.renamed", "11")
        manager._pending_entity_renames["sensor.source"] = "sensor.renamed"
        assert manager._apply_pending_entity_renames()
        [stored] = manager.get_config()["rules"]
        assert stored["entity_ids"] == ["sensor.renamed"]
        assert not stored["enabled"]
        await manager.async_update_rule(rule["id"], {"enabled": True})
        assert manager._tracked_count() == 1
        key = f"rule:{rule['id']}:sensor.renamed"
        assert manager.records[key].details.labels == ["power"]
        await manager.async_update_rule(rule["id"], {"enabled": False})
        assert key not in manager.records
        assert manager._tracked_count() == 0

    run(scenario())


def test_disabled_rule_does_not_hide_enabled_rule_or_automatic_pack(hass, entry):
    async def scenario():
        old = hass.states.set("sensor.source", "off")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        disabled = await manager.async_create_rule(_rule(enabled=False))
        enabled = await manager.async_create_rule(_rule(duration=0))
        assert manager._tracked_count() == 2
        on = hass.states.set("sensor.source", "on")
        manager._state_changed(_state_event("sensor.source", old, on))
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert f"rule:{enabled['id']}:sensor.source" in manager.records
        assert f"rule:{disabled['id']}:sensor.source" not in manager.records
        await manager.async_update_rule(enabled["id"], {"enabled": False})
        assert manager._tracked_count() == 1
        unavailable = hass.states.set("sensor.source", "unavailable")
        manager._state_changed(_state_event("sensor.source", on, unavailable))
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert "unavailable:sensor.source" in manager.records

    run(scenario())


def test_excluded_update_skips_scans_until_another_pack_applies(
    hass, entry, monkeypatch
):
    """Effective monitoring is the union of enabled packs after exceptions."""

    async def scenario():
        source = "update.test"
        old = hass.states.set(source, "off")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        packs = {pack.id: {"enabled": pack.id == "update_available"} for pack in PACKS}
        packs["update_available"]["entity_overrides"] = {source: {"enabled": False}}
        await manager.async_update_config({"automatic": packs})
        assert manager.public_snapshot()["tracked_count"] == 0
        new = hass.states.set(source, "on")
        manager._state_changed(_state_event(source, old, new))
        assert not manager._queued_evaluation_entities
        with monkeypatch.context() as patch:
            evaluate = Mock(wraps=manager.async_evaluate_entity)
            patch.setattr(manager, "async_evaluate_entity", evaluate)
            await manager._async_periodic_check(new.last_updated)
            await manager.async_evaluate_all()
            evaluate.assert_not_called()
        await manager.async_update_config(
            {"automatic": {"unavailable": {"enabled": True}}}
        )
        assert manager.public_snapshot()["tracked_count"] == 1
        assert not manager.records
        unavailable = hass.states.set(source, "unavailable")
        manager._state_changed(_state_event(source, new, unavailable))
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert f"unavailable:{source}" in manager.records

    run(scenario())


def test_effective_parent_exclusion_and_dynamic_battery_tracking(
    hass, entry, registry_entry, device_entry
):
    """Changes of device class must consider the actual enabled pack per entity."""

    async def scenario():
        source = "sensor.power"
        child = device_entry(hass)
        parent = device_entry(hass, device_id="b" * 32)
        child.parent_device_id = parent.id
        registry_entry(hass, source, device_id=child.id)
        old = hass.states.set(source, "60")
        manager = AlertManager(hass, entry)
        await manager.async_setup()
        await manager.async_update_config(
            {
                "automatic": {
                    "unavailable": {
                        "device_overrides": {parent.id: {"enabled": False}},
                        "entity_overrides": {source: {"enabled": True}},
                    }
                }
            }
        )
        assert source not in manager._automatic_tracked_entities
        battery = hass.states.set(source, "60", {"device_class": "battery"})
        manager._state_changed(_state_event(source, old, battery))
        assert source in manager._automatic_tracked_entities
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert manager.public_snapshot()["tracked_count"] == 1
        sensor = hass.states.set(source, "60")
        manager._state_changed(_state_event(source, battery, sensor))
        assert source not in manager._automatic_tracked_entities
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert manager.public_snapshot()["tracked_count"] == 0

    run(scenario())


def test_event_checks_one_matching_override_once(hass, entry, monkeypatch):
    source = "sensor.power"
    old = hass.states.set(source, "409")
    manager = make_manager(hass, entry)
    run(manager.async_update_config(automatic_settings(delays={source: 120})))
    resolve = Mock(wraps=manager_runtime.resolve_settings)
    monkeypatch.setattr(manager_runtime, "resolve_settings", resolve)
    manager._state_changed(_state_event(source, old, hass.states.set(source, "410")))
    assert resolve.call_count == 1
    assert not manager._queued_evaluation_entities


@pytest.mark.parametrize(
    ("domain", "specialized"),
    [
        ("light", None),
        ("custom", None),
        ("sensor", "battery"),
        ("binary_sensor", "connectivity"),
        ("automation", "execution_errors"),
        ("script", "execution_errors"),
        ("update", "update_available"),
        ("device_tracker", "unifi"),
    ],
)
def test_state_pack_routing(hass, entry, monkeypatch, domain, specialized):
    """Filter before settings resolution, without dropping generic packs."""
    manager = make_manager(hass, entry)
    state = State(f"{domain}.example", "on")
    build = Mock(return_value=False)
    monkeypatch.setattr(manager, "_add_pack_candidate", build)
    manager._build_candidates(state)
    expected = ["unavailable"] + ([specialized] if specialized else [])
    if domain == "binary_sensor":
        expected.append("battery")
    assert [call.args[2] for call in build.call_args_list] == expected
    available = Mock(return_value=False)
    monkeypatch.setattr(manager, "_pack_is_available", available)
    assert not list(manager._applicable_pack_settings(state))
    assert [call.args[0] for call in available.call_args_list] == expected


@pytest.mark.parametrize("value", ["unknown", "unavailable"])
def test_state_gaps_keep_neutral_observations(hass, entry, value):
    manager = make_manager(hass, entry)
    state = State("light.test", value)
    _, uncertain = manager._build_candidates(state)
    assert "battery:light.test" in uncertain


@pytest.mark.parametrize(
    ("message", "condition", "targeted"),
    [
        ("Fixed message", None, True),
        ("{{ states('sensor.room') }}", None, False),
        ("Fixed message", "{{ true }}", False),
    ],
)
def test_registry_fallback_only_for_nonstatic_templates(
    hass, entry, monkeypatch, message, condition, targeted
):
    """Plain messages don't force full reconciliation after a registry edit."""
    manager = make_manager(hass, entry)
    run(manager.async_create_rule(_rule(message=message, condition_template=condition)))
    monkeypatch.setattr(manager, "_schedule_registry_evaluation", lambda: None)
    manager._registry_changed(Event(data={"action": "update", "entity_id": "light.x"}))
    assert manager._registry_evaluation_entities == ({"light.x"} if targeted else None)


def test_dynamic_template_routing_and_reindex(hass, entry, monkeypatch):
    manager = make_manager(hass, entry)
    queued = []
    monkeypatch.setattr(
        manager, "_queue_entity_evaluations", lambda ids, **kwargs: queued.extend(ids)
    )
    pair = ("rule", "sensor.source")
    key = ("condition", *pair)
    normal = Mock(return_value=True)
    lifecycle = Mock(return_value=True)
    manager._index_render_info(
        "condition",
        pair,
        _render_info(
            domains={"light"},
            domains_lifecycle={"switch"},
            entities={"fan.exact"},
            filter=normal,
            filter_lifecycle=lifecycle,
        ),
    )

    def changed(entity, *, added=False):
        queued.clear()
        old = None if added else State(entity, "off")
        manager._state_changed(_state_event(entity, old, State(entity, "on")))
        return pair[1] in queued

    assert not changed("switch.room")
    assert not changed("light.room", added=True)
    assert changed("fan.exact")
    normal.assert_not_called()
    lifecycle.assert_not_called()
    assert changed("light.room")
    normal.assert_called_once_with("light.room")
    assert changed("switch.room", added=True)
    lifecycle.assert_called_once_with("switch.room")

    manager._index_render_info(
        "condition",
        pair,
        _render_info(domains={"sensor"}, all_states=True, filter=normal),
    )
    assert changed("sensor.test")
    assert normal.call_count == 2  # A wildcard must not also match by domain.
    assert not changed("switch.room", added=True)
    manager._remove_dependency_key(key)
    assert not manager._template_domain_dependents
    assert not changed("fan.exact")


def test_failed_dynamic_render_keeps_open_filters(hass, entry, monkeypatch):
    manager = make_manager(hass, entry)
    info = _render_info(
        domains={"sensor"},
        exception=ValueError(),
        filter=Mock(return_value=True),
        filter_lifecycle=Mock(return_value=True),
    )
    manager._rule_template_render_info[("rule", "sensor.target")] = info
    manager._rebuild_template_dependency_index()
    monkeypatch.setattr(manager, "_queue_entity_evaluations", Mock())
    state = State("light.other", "on")
    manager._state_changed(_state_event(state.entity_id, state, state))
    manager._state_changed(_state_event(state.entity_id, state, None))
    info.filter.assert_called_once_with(state.entity_id)
    info.filter_lifecycle.assert_called_once_with(state.entity_id)
    manager._rule_template_render_info.clear()
    manager._rebuild_template_dependency_index()
    assert not manager._template_domain_dependents
