"""Native coherence references use one HA snapshot and one configuration walk."""

import asyncio
from threading import get_ident
from types import SimpleNamespace

import pytest
from homeassistant.config_entries import ConfigEntry, ConfigEntryState

from custom_components.alert_manager.coherence import async_scan_configuration
from custom_components.alert_manager.coherence_alert import prepare_alert_report
from custom_components.alert_manager.coherence_checks import native


@pytest.fixture
def scan(hass, tmp_path):
    hass.config.path = lambda: str(tmp_path)
    for service in (
        "light.turn_on",
        "homeassistant.reload_config_entry",
        "script.send",
    ):
        hass.services.async_register(*service.split("."), None)

    def run(content, filename="automations.yaml"):
        path = tmp_path / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return asyncio.run(async_scan_configuration(hass))

    return run


def issues(report):
    return [(row["reference_type"], row["reference"]) for row in report["results"]]


def test_all_seven_types_have_distinct_locations_and_an_editor(scan):
    report = scan("""- id: morning
  alias: Morning
  triggers:
    - trigger: device
      device_id: removed
  conditions:
    - condition: trigger
      id: Old
  actions:
    - action: notify.mobile_app_old
    - service: light.turn_on
      target: {area_id: room, label_id: room, floor_id: upstairs}
    - action: homeassistant.reload_config_entry
      data: {entry_id: OLD_ENTRY}
""")
    assert set(issues(report)) == {
        ("service", "notify.mobile_app_old"),
        ("device_id", "removed"),
        ("area_id", "room"),
        ("floor_id", "upstairs"),
        ("label_id", "room"),
        ("trigger_id", "Old"),
        ("config_entry_id", "OLD_ENTRY"),
    }
    assert report["missing_count"] == report["missing_reference_count"] == 7
    assert report["missing_entity_count"] == 0
    assert report["files_scanned"] == 1
    assert report["references_checked"] == 9
    for row in report["results"]:
        assert report["checks"][row["reference_type"]] == "executed"
        assert "entity_id" not in row
        assert row["source_name"] == "Morning"
        assert row["source_type"] == "automation"
        assert row["link"] == {
            "type": "navigate",
            "path": "/config/automation/edit/morning",
        }
        assert row["file"] == "automations.yaml"
        assert row["line"] > 1 and row["column"] > 0
    service = next(r for r in report["results"] if r["reference_type"] == "service")
    assert (service["line"], service["column"]) == (10, 15)


def test_native_registries_and_static_lists(hass, scan):
    entry = hass.config_entries.add(ConfigEntry(domain="lights", disabled_by="user"))
    hass.device_registry.devices = (
        SimpleNamespace(id="device", composite_device_id="before_split"),
    )
    hass.device_registry.child_devices = [SimpleNamespace(id="child")]
    hass.area_registry.entries["office"] = SimpleNamespace(id="office")
    hass.floor_registry.entries["first"] = SimpleNamespace(floor_id="first")
    hass.label_registry.async_create("Important")
    report = scan(
        f"""lights:
  sequence:
    - service: light.turn_on
      target:
        device_id: [device, before_split, child, all, none, gone]
        area_id: [office, !input room, "{{{{ room }}}}"]
        floor_id: first
        label_id: important
    - service: homeassistant.reload_config_entry
      data: {{entry_id: stale}}
      data_template: {{entry_id: {entry.entry_id}}}
    - action: light.turn_on
      data: {{config_entry_id: OLD_ID}}
""",
        "scripts.yaml",
    )
    assert issues(report) == [("device_id", "gone"), ("config_entry_id", "OLD_ID")]
    assert report["results"][0]["link"]["path"] == "/config/script/edit/lights"


def test_trigger_ids_are_local_case_sensitive_and_include_disabled_positions(scan):
    report = scan("""- id: one
  trigger:
    - platform: event
      id: Alarm
    - triggers:
        - trigger: state
          enabled: false
        - trigger: state
    - platform: event
      id: light.test
  condition:
    - condition: trigger
      id: [Alarm, alarm, 1, '2', 0, light.test]
  action:
    - choose:
        - conditions:
            - condition: and
              conditions: [{condition: trigger, id: Night}]
          sequence: []
- id: two
  triggers: {trigger: event, id: Night}
  actions:
    - if: [{condition: trigger, id: [Night, Alarm]}]
      then: []
""")
    assert {(r["source_name"], r["reference"]) for r in report["results"]} == {
        ("one", "alarm"),
        ("one", "0"),
        ("one", "Night"),
        ("two", "Alarm"),
    }
    assert report["missing_reference_count"] == 4
    assert report["missing_entity_count"] == 0


@pytest.mark.parametrize(
    "trigger",
    [
        "!include triggers.yaml",
        "{trigger: event, id: !input event_id}",
        "{trigger: state, options: {id: some_id}}",
        "{trigger: event, id: '{{ input }}'}",
    ],
)
def test_unresolved_trigger_sets_do_not_guess_ids(scan, trigger):
    report = scan(f"""- triggers: {trigger}
  conditions: [{{condition: trigger, id: other}}]
  actions: []
""")
    assert not report["results"]
    assert report["checks"]["trigger_id"] == "partial"
    previous = {"results": [{"reference_type": "trigger_id"}]}
    prepare_alert_report(report, previous, False)
    assert not report["alert_complete"]


def test_nested_steps_and_wait_triggers_belong_to_script(scan):
    report = scan(
        """button:
  sequence:
    - repeat:
        while: [{condition: device, device_id: old_condition}]
        sequence:
          - parallel:
              - sequence:
                  - service_template: notify.not_here
                  - wait_for_trigger: {platform: device, device_id: old_wait}
                  - domain: light
                    type: turn_off
                    device_id: old_action
              - if: [{condition: trigger, id: ignore_in_scripts}]
                then: []
                else: [{action: light.turn_on, target: {area_id: old_room}}]
""",
        "scripts.yaml",
    )
    assert set(issues(report)) == {
        ("device_id", "old_condition"),
        ("service", "notify.not_here"),
        ("device_id", "old_wait"),
        ("device_id", "old_action"),
        ("area_id", "old_room"),
    }


def test_disabled_steps_examples_and_event_data_are_not_native_targets(scan):
    report = scan("""- triggers:
    - trigger: event
      event_data: {device_id: remote, config_entry_id: unrelated}
  variables:
    sample: {action: light.example, target: {device_id: fake}}
  conditions:
    - condition: trigger
      id: [!input what, "{{ which }}"]
    - condition: trigger
      id: disabled
      enabled: false
  actions:
    - action: "{{ dynamic }}"
    - action: !input my_action
    - action: !secret test
    - action: script.send
      data: {entry_id: key, config_entry_id: text, device_id: value}
    - event: send
      event_data: {action: light.bad, target: {area_id: fake}}
    - action: light.turn_on
      data: {device_id: ev1527_0ddf80, entry_id: some_other_key}
      target: {area_id: !secret area, label_id: "{{ name }}"}
    - enabled: false
      sequence:
        - action: notify.disabled
        - condition: trigger
          id: skipped
        - action: light.turn_on
          target: {area_id: ignored}
- id: blueprint
  use_blueprint:
    path: test/example.yaml
    input:
      actions: [{action: notify.example}]
""")
    assert not report["results"]


def test_esphome_and_storage_do_not_become_scripts(scan):
    example = "test: {sequence: [{action: notify.example}]}\n"
    assert not scan(example, "esphome/light.yaml")["results"]
    assert not scan(example, ".storage/core.config_entries")["results"]


def test_dashboard_actions_keep_the_view_link(hass, tmp_path, scan):
    hass.data["lovelace"] = SimpleNamespace(
        dashboards={
            "home": SimpleNamespace(
                path=tmp_path / "dash.yaml", config={"title": "House"}
            )
        }
    )
    report = scan(
        """views:
  - title: Desk
    path: desk
    cards:
      - type: button
        tap_action:
          action: perform-action
          perform_action: light.turn_on
          target: {floor_id: attic}
        hold_action:
          action: call-service
          service: notify.old
        double_tap_action: {action: none, service: notify.unused}
""",
        "dash.yaml",
    )
    assert issues(report) == [("floor_id", "attic"), ("service", "notify.old")]
    assert all(r["link"]["path"] == "/home/desk" for r in report["results"])


def test_service_not_loaded_is_distinct_from_an_unknown_action(hass, scan):
    yaml = "lamp: {sequence: [{action: lights.old}]}\n"
    original = scan(yaml)
    assert issues(original) == [("service", "lights.old")]
    hass.config_entries.add(
        ConfigEntry(domain="lights", state=ConfigEntryState.NOT_LOADED)
    )
    partial = scan(yaml)
    assert not partial["results"]
    prepare_alert_report(partial, original, False)
    assert not partial["alert_complete"]
    hass.config_entries.add(ConfigEntry(domain="lights"))
    assert issues(scan(yaml)) == issues(original)
    hass.services.async_register("lights", "old", None)
    clean = scan(yaml)
    prepare_alert_report(clean, partial, False)
    assert clean["alert_complete"] and not clean["results"]


@pytest.mark.parametrize("broken", ["area_id", "service"])
def test_failed_registry_is_isolated_and_cannot_clear_an_alert(hass, scan, broken):
    def fail():
        raise RuntimeError("unavailable")

    if broken == "area_id":
        hass.area_registry.async_list_areas = fail
    else:
        hass.services.async_services = fail
    report = scan("""lamp:
  sequence:
    - action: light.turn_on
      target: {area_id: office, label_id: stale}
""")
    assert report["checks"][broken] == "metadata_error"
    assert ("label_id", "stale") in issues(report)
    assert all(kind != broken for kind, _ in issues(report))
    prepare_alert_report(report, None, False)
    assert not report["alert_complete"]


def test_registry_read_once_before_parsing_in_executor(hass, scan, monkeypatch):
    main = get_ident()
    calls = []
    original = native.references

    def labels():
        calls.append(get_ident())
        return []

    def references(*args):
        assert get_ident() != main
        yield from original(*args)

    monkeypatch.setattr(native, "references", references)
    hass.label_registry.async_list_labels = labels
    repeated = "    - action: light.turn_on\n      target: {label_id: deleted}\n" * 50
    report = scan("lights:\n  sequence:\n" + repeated)
    assert calls == [main]
    assert report["missing_count"] == 50
    assert report["missing_reference_count"] == 1
