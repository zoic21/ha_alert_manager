"""Tests for the on-demand configuration coherence scanner."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from custom_components.alert_manager.coherence import (
    async_scan_configuration,
    scan_configuration,
)


def _write(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


@pytest.mark.parametrize("report_disabled_entities", [False, True])
def test_scan_disabled_entity_references_are_opt_in(
    hass, tmp_path, registry_entry, report_disabled_entities
):
    hass.config.path = lambda: str(tmp_path)
    registry_entry(hass, "sensor.disabled", disabled_by="user")
    hass.states.set("sensor.live", "1")
    _write(
        tmp_path / "configuration.yaml",
        "entity_id: [sensor.live, sensor.disabled, sensor.missing]\n",
    )
    options = {"report_disabled_entities": True} if report_disabled_entities else {}
    report = asyncio.run(async_scan_configuration(hass, **options))
    expected = {"sensor.missing"}
    if report_disabled_entities:
        expected.add("sensor.disabled")
    assert {row["entity_id"] for row in report["results"]} == expected

    ignored = asyncio.run(
        async_scan_configuration(
            hass,
            **options,
            ignored_entity_references=frozenset({"sensor.disabled"}),
        )
    )
    assert {row["entity_id"] for row in ignored["results"]} == {"sensor.missing"}


def test_scan_ignores_tagged_scalars_without_resolving_them(tmp_path):
    _write(
        tmp_path / "configuration.yaml",
        "entity_id: light.missing\nsecret: !secret light.secret\n"
        "input: !input light.input\ninclude: !include light.include\n"
        "environment: !env_var light.environment\n",
    )

    result = scan_configuration(tmp_path, frozenset())

    assert [row["entity_id"] for row in result["results"]] == ["light.missing"]


@pytest.mark.parametrize("bom", ["", "\ufeff"])
def test_scan_preserves_locations_with_bom_unicode_and_multiple_documents(
    tmp_path, coherence_yaml_loader, bom
):
    _write(
        tmp_path / "configuration.yaml",
        bom + "entity_id: sensor.first\r\n"
        "state: \"É 🏠 {{ states('sensor.second') }}\"\r\n"
        "secret: !secret sensor.first\r\n---\r\nentity_id: sensor.last\r\n",
    )

    result = scan_configuration(tmp_path, frozenset())

    assert [(row["entity_id"], row["line"]) for row in result["results"]] == [
        ("sensor.first", 1),
        ("sensor.last", 5),
        ("sensor.second", 2),
    ]
    assert result["files_scanned"] == 1
    assert result["files_skipped"] == 0


def test_scan_finds_missing_entities_with_editable_object_context(tmp_path):
    """Automations, scripts and templates retain useful editor targets."""
    _write(
        tmp_path / "automations.yaml",
        """- id: kettle_check
  alias: Bouilloire
  trigger:
    - trigger: state
      entity_id: sensor.present
  condition: "{{ states('sensor.removed_temperature') != '0' }}"
  action:
    - choose:
        - conditions: "{{ is_state('binary_sensor.removed_nested', 'on') }}"
          sequence:
            - action: light.turn_on
              target:
                entity_id: light.kitchen
            - variables:
                direct_state: "{{ states.sensor.removed_direct.state }}"
                direct_attribute: "{{ states.sensor.gone_attr.attributes.unit }}"
""",
    )
    _write(
        tmp_path / "scripts.yaml",
        """notify_fault:
  alias: Notifier le défaut
  sequence:
    - action: notify.send_message
      data:
        message: "{{ states('binary_sensor.removed_fault') }}"
""",
    )
    _write(
        tmp_path / "templates.yaml",
        """template:
  - sensor:
      - name: Température calculée
        unique_id: calculated_temperature
        state: "{{ states('sensor.removed_source') }}"
""",
    )

    result = scan_configuration(
        tmp_path,
        frozenset({"sensor.present", "light.kitchen"}),
        template_by_unique_id={
            "calculated_temperature": "sensor.calculated_temperature"
        },
    )

    rows = {row["entity_id"]: row for row in result["results"]}
    assert set(rows) == {
        "binary_sensor.removed_fault",
        "binary_sensor.removed_nested",
        "sensor.removed_direct",
        "sensor.gone_attr",
        "sensor.removed_source",
        "sensor.removed_temperature",
    }
    assert rows["sensor.removed_temperature"]["source_type"] == "automation"
    assert rows["sensor.removed_temperature"]["source_name"] == "Bouilloire"
    assert rows["sensor.removed_temperature"]["line"] == 6
    assert rows["sensor.removed_temperature"]["link"] == {
        "type": "navigate",
        "path": "/config/automation/edit/kettle_check",
    }
    assert rows["binary_sensor.removed_nested"]["source_type"] == "automation"
    assert rows["binary_sensor.removed_fault"]["source_type"] == "script"
    assert rows["binary_sensor.removed_fault"]["link"]["path"] == (
        "/config/script/edit/notify_fault"
    )
    assert rows["sensor.removed_source"]["source_type"] == "template"
    assert rows["sensor.removed_source"]["link"] == {
        "type": "more_info",
        "entity_id": "sensor.calculated_temperature",
    }
    assert "light.turn_on" not in rows
    assert all(row["line"] > 0 for row in rows.values())


def test_scan_links_storage_dashboards_and_ui_template_entries(tmp_path):
    """Storage dashboards and template helpers get their direct HA targets."""
    storage = tmp_path / ".storage"
    _write(
        storage / "lovelace_dashboards",
        json.dumps(
            {
                "data": {
                    "items": [
                        {
                            "id": "wall-panel",
                            "url_path": "wall",
                            "title": "Écran mural",
                        }
                    ]
                }
            }
        ),
    )
    _write(
        storage / "lovelace.wall-panel",
        json.dumps(
            {
                "data": {
                    "config": {
                        "views": [
                            {
                                "title": "État",
                                "path": "status",
                                "cards": [
                                    {
                                        "type": "entity",
                                        "entity": "sensor.removed_dashboard",
                                    }
                                ],
                            }
                        ]
                    }
                }
            },
            indent=2,
        ),
    )
    _write(
        storage / "core.config_entries",
        json.dumps(
            {
                "data": {
                    "entries": [
                        {
                            "entry_id": "template-entry",
                            "domain": "template",
                            "title": "Capteur UI",
                            "options": {
                                "state": "{{ states('sensor.removed_ui_source') }}"
                            },
                        }
                    ]
                }
            },
            indent=2,
        ),
    )
    _write(
        tmp_path / "dashboards" / "mobile.yaml",
        """views:
  - title: Mobile
    path: home
    cards:
      - type: entity
        entity: sensor.removed_yaml_dashboard
""",
    )

    result = scan_configuration(
        tmp_path,
        frozenset(),
        template_by_config_entry={"template-entry": "sensor.ui_template"},
        yaml_dashboards={
            "dashboards/mobile.yaml": ("Dashboard mobile", "/mobile-dashboard")
        },
    )

    rows = {row["entity_id"]: row for row in result["results"]}
    dashboard = rows["sensor.removed_dashboard"]
    assert dashboard["source_type"] == "dashboard"
    assert dashboard["source_name"] == "Écran mural · État"
    assert dashboard["file"] == ".storage/lovelace.wall-panel"
    assert dashboard["link"] == {
        "type": "navigate",
        "path": "/wall/status",
    }
    yaml_dashboard = rows["sensor.removed_yaml_dashboard"]
    assert yaml_dashboard["source_name"] == "Dashboard mobile · Mobile"
    assert yaml_dashboard["link"]["path"] == "/mobile-dashboard/home"
    template = rows["sensor.removed_ui_source"]
    assert template["source_type"] == "template"
    assert template["source_name"] == "Capteur UI"
    assert template["link"] == {
        "type": "more_info",
        "entity_id": "sensor.ui_template",
    }


def test_scan_ignores_unrelated_trees_descriptions_and_invalid_files(tmp_path):
    """The scan remains bounded and reports malformed configuration separately."""
    _write(
        tmp_path / "configuration.yaml",
        """description: sensor.example_only
sensor:
  - platform: command_line
    command: echo sensor.removed_command
""",
    )
    _write(tmp_path / "broken.yaml", "sensor: [broken")
    _write(
        tmp_path / "custom_components" / "demo" / "config.yaml",
        "entity_id: sensor.must_not_be_scanned\n",
    )
    _write(
        tmp_path / "bubble_card" / "modules" / "design_pastel.yaml",
        "entity_id: sensor.bubble_example\n",
    )
    _write(tmp_path / "bubble_card" / "broken.yaml", "sensor: [broken")

    result = scan_configuration(tmp_path, frozenset())

    assert [row["entity_id"] for row in result["results"]] == ["sensor.removed_command"]
    assert result["files_scanned"] == 1
    assert result["files_skipped"] == 1


def test_scan_does_not_report_current_or_disabled_entities(tmp_path):
    """Callers can treat live and deliberately disabled registry entities as valid."""
    _write(
        tmp_path / "groups.yaml",
        """entities:
  - sensor.live
  - sensor.disabled
  - sensor.gone
""",
    )

    result = scan_configuration(
        tmp_path,
        frozenset({"sensor.live", "sensor.disabled"}),
    )

    assert [row["entity_id"] for row in result["results"]] == ["sensor.gone"]


def test_missing_entity_count_is_distinct_from_reference_count(tmp_path):
    """The entity sensor count does not grow for repeated references."""
    _write(
        tmp_path / "groups.yaml",
        """first:
  entities: [sensor.gone, binary_sensor.gone]
second:
  entities: [sensor.gone]
""",
    )

    result = scan_configuration(tmp_path, frozenset())

    assert result["missing_count"] == 3
    assert result["missing_entity_count"] == 2


def test_scan_ignores_function_calls_that_resemble_entity_ids(tmp_path):
    """Method calls such as date.getTime() are not Home Assistant entities."""
    _write(
        tmp_path / "templates.yaml",
        "value: \"{{ date.getTime() }} {{ states('sensor.gone') }}\"\n",
    )

    result = scan_configuration(tmp_path, frozenset())

    assert [row["entity_id"] for row in result["results"]] == ["sensor.gone"]
    assert result["references_checked"] == 1


def test_registry_without_states_and_disabled_option(hass, tmp_path, registry_entry):
    """Reloading registry entries stay known. Deleted entries do not."""
    hass.config.path = lambda: str(tmp_path)
    registry_entry(hass, "sensor.reloading")
    registry_entry(hass, "sensor.disabled", disabled_by="user")
    hass.states.set("sensor.disabled", "unavailable")
    hass.states.set("sensor.live", "unknown")
    hass.entity_registry.deleted_entities["old"] = {"entity_id": "sensor.removed"}
    _write(
        tmp_path / "groups.yaml",
        "entities: [sensor.reloading, sensor.disabled, sensor.live, sensor.removed]",
    )
    report = asyncio.run(async_scan_configuration(hass))
    assert [r["entity_id"] for r in report["results"]] == ["sensor.removed"]
    report = asyncio.run(async_scan_configuration(hass, report_disabled_entities=True))
    assert [r["entity_id"] for r in report["results"]] == [
        "sensor.disabled",
        "sensor.removed",
    ]


@pytest.mark.parametrize("filename", ["a.yaml", "z.yaml"])
def test_created_scenes_are_known_across_files_in_either_order(tmp_path, filename):
    _write(
        tmp_path / "groups.yaml",
        "entities: [scene.before_movie, scene.legacy, scene.missing]",
    )
    _write(
        tmp_path / filename,
        """movie:
  sequence:
    - choose:
        - conditions: []
          sequence:
            - action: scene.create
              data:
                scene_id: before_movie
                snapshot_entities: [light.gone]
    - service: scene.create
      data_template: {scene_id: legacy}
""",
    )
    report = scan_configuration(tmp_path, frozenset())
    assert [r["entity_id"] for r in report["results"]] == [
        "light.gone",
        "scene.missing",
    ]
    assert report["references_checked"] == 4


def test_only_literal_scene_creations_in_enabled_action_branches_count(tmp_path):
    _write(
        tmp_path / "automations.yaml",
        """- id: movie
  triggers: []
  actions:
    - variables:
        example: {action: scene.create, data: {scene_id: example}}
    - action: scene.create
      data: {scene_id: enabled}
    - action: scene.create
      enabled: false
      data: {scene_id: disabled}
    - enabled: false
      sequence:
        - action: scene.create
          data: {scene_id: nested}
    - action: scene.create
      data: {scene_id: !input tagged}
    - action: scene.create
      data: {scene_id: dynamic}
      data_template: {scene_id: "{{ name }}"}
    - action: scene.turn_on
      target:
        entity_id: [scene.example, scene.disabled, scene.nested, scene.tagged,
                    scene.dynamic, scene.enabled]
""",
    )
    report = scan_configuration(tmp_path, frozenset())
    assert [r["entity_id"] for r in report["results"]] == [
        "scene.disabled",
        "scene.dynamic",
        "scene.example",
        "scene.nested",
        "scene.tagged",
    ]


def test_action_text_fields_and_jinja_lookups(tmp_path, coherence_yaml_loader):
    _write(
        tmp_path / "scripts.yaml",
        """notify_room:
  sequence:
    - variables:
        event: {address: here}
    - action: camera.snapshot
      data: {filename: camera.jpg}
    - service: notify.mobile_app
      data_template:
        message: "Was sensor.past {{ event.address }} {{ states('sensor.live') }}"
        title: "sensor.example"
        data: {tag: sensor.tag}
    - action: script.run_custom
      data: {message: sensor.custom_input, filename: sensor.script_file}
    - action: light.turn_on
      target: {entity_id: event.address}
    - condition: template
      value_template: "{{ event.local or is_state('event.real', 'on') }}"
    - action: persistent_notification.create
      data:
        message: >-
          sensor.note {% if event.value %} {{ states.sensor.source.state }}
          {% endif %}
""",
    )
    report = scan_configuration(tmp_path, frozenset())
    assert [r["entity_id"] for r in report["results"]] == [
        "event.address",
        "event.real",
        "sensor.custom_input",
        "sensor.live",
        "sensor.script_file",
        "sensor.source",
    ]
    assert report["references_checked"] == 6


def test_dashboard_action_text_keeps_only_template_references(tmp_path):
    _write(
        tmp_path / "dashboard.yaml",
        """views:
  - cards:
      - type: button
        tap_action:
          action: perform-action
          perform_action: notify.mobile_app
          data:
            message: "Was sensor.past {{ states('sensor.live') }}"
        hold_action:
          action: call-service
          service: notify.mobile_app
          data: {message: sensor.example}
""",
    )
    report = scan_configuration(tmp_path, frozenset())
    assert [row["entity_id"] for row in report["results"]] == ["sensor.live"]
