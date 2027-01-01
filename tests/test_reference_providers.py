"""Contract tests for live sources and mixed replacement batches."""

import asyncio
import json

import pytest
from test_entity_replacement import apply, selected, write

from custom_components.alert_manager.coherence import async_scan_configuration
from custom_components.alert_manager.entity_replacement import EntityReplacement
from custom_components.alert_manager.reference_providers import REGISTRY


class Provider:
    name = "Wine Manager"
    panel = "wine-manager"
    option_keys = {"temperature"}
    ignored = {"schedule.internal"}
    revision = 0
    fail = False
    invalid = False

    def __init__(self):
        self.fields = {("temperature",): ("Température", "sensor.old")}

    def snapshot(self):
        return self.fields

    def prepare(self, revision, changes):
        if self.invalid:
            raise ValueError("invalid")

        async def commit():
            assert revision == self.revision
            if self.fail:
                raise OSError("write failed")
            old = self.fields.copy()
            for key, value in changes.items():
                self.fields[key] = (old[key][0], value)
            self.revision += 1

            async def undo():
                self.fields = old
                self.revision += 1

            return undo

        return commit


@pytest.fixture
def live(hass, tmp_path):
    hass.config.path = lambda *parts: str(tmp_path.joinpath(*parts))
    hass.states.set("sensor.new", "13")
    provider = Provider()
    hass.data[REGISTRY] = {"wine_manager": provider}
    return provider, EntityReplacement(hass)


def test_native_options_fallback_and_rename(hass, live, tmp_path):
    provider, replacement = live
    original = json.dumps(
        {
            "data": {
                "entries": [
                    {
                        "domain": "wine_manager",
                        "entry_id": "abc",
                        "options": {
                            "temperature": "sensor.old",
                            "other": "sensor.other",
                        },
                    }
                ]
            }
        }
    )
    path = write(tmp_path, ".storage/core.config_entries", original)

    async def run():
        report = await async_scan_configuration(hass)
        assert [r["entity_id"] for r in report["results"]] == [
            "sensor.old",
            "sensor.other",
        ]
        finding = report["results"][0]
        assert finding["source_name"] == "Wine Manager · Température"
        assert finding["link"] == {"type": "navigate", "path": "/wine-manager"}
        renames = [{"old_entity_id": "sensor.old", "current_entity_id": "sensor.new"}]
        enriched = await replacement.async_coherence_report(report, renames)
        assert enriched["results"][0]["correction_target"] == "sensor.new"
        preview = await replacement.async_preview_corrections([finding], renames)
        assert preview["replacement_count"] == 1
        result = await apply(replacement, preview)
        assert not result["yaml_changed"]
        assert provider.fields[("temperature",)][1] == "sensor.new"
        assert path.read_text() == original
        # The delayed config entry disk save must not reintroduce a stale finding.
        assert (await async_scan_configuration(hass))["missing_count"] == 1
        hass.data.pop(REGISTRY)
        assert (await async_scan_configuration(hass))["missing_count"] == 2
        assert not (await replacement.async_preview("sensor.old", "sensor.new"))[
            "replacements"
        ]

    asyncio.run(run())


def test_select_one_template_reference_and_ignore_dynamic(hass, live):
    provider, replacement = live
    template = """{{ states("sensor.old") }}
{{ states.sensor.old.state }} {{ states('sensor.old' ~ suffix) }}
{{ states("schedule.internal") }}"""
    provider.fields = {("room", 1, "rule"): ("Cuisine · Éco", template)}

    async def run():
        report = await async_scan_configuration(hass)
        assert report["missing_count"] == 1
        ignored = await async_scan_configuration(
            hass, ignored_entity_references=frozenset({"sensor.old"})
        )
        assert not ignored["results"]
        preview = await replacement.async_preview("sensor.old", "sensor.new")
        assert preview["replacement_count"] == 2
        assert "suffix" not in json.dumps(preview)
        await apply(replacement, preview, selected(preview)[:1])
        assert provider.fields[("room", 1, "rule")][1] == template.replace(
            "sensor.old", "sensor.new", 1
        )

    asyncio.run(run())


@pytest.mark.parametrize("stage", ["invalid", "changed", "unload", "reload", "write"])
def test_mixed_batch_no_partial_changes(hass, live, tmp_path, stage):
    provider, replacement = live
    other = Provider()
    hass.data[REGISTRY]["second"] = other
    original = "entity_id: sensor.old\n"
    path = write(tmp_path, "test.yaml", original)

    async def run():
        preview = await replacement.async_preview("sensor.old", "sensor.new")
        assert preview["replacement_count"] == 3
        args = preview["preview_id"], selected(preview)
        if stage == "invalid":
            other.invalid = True
            with pytest.raises(ValueError, match="replacement_integration_invalid"):
                await replacement.async_prepare_apply(*args)
            return
        await replacement.async_prepare_apply(*args)
        if stage == "changed":
            other.revision += 1
        elif stage == "unload":
            hass.data[REGISTRY].pop("second")
        elif stage == "reload":
            hass.data[REGISTRY]["second"] = Provider()
        else:
            other.fail = True
        with pytest.raises(
            ValueError,
            match="replacement_failed"
            if stage == "write"
            else "replacement_preview_stale",
        ):
            await replacement.async_apply(*args)

    asyncio.run(run())
    assert path.read_text() == original
    assert provider.fields == other.fields == Provider().fields
    assert provider.revision == (2 if stage == "write" else 0)


def test_moved_room_requires_a_fresh_report(hass, live):
    provider, replacement = live

    async def run():
        report = await async_scan_configuration(hass)
        provider.fields = {("other",): ("Séjour", "sensor.old")}
        renames = [{"old_entity_id": "sensor.old", "current_entity_id": "sensor.new"}]
        with pytest.raises(ValueError, match="replacement_preview_stale"):
            await replacement.async_preview_corrections(report["results"], renames)

    asyncio.run(run())


def test_settings_before_controls_and_unavailable_provider(hass, live):
    first, replacement = live
    first.controls_devices = True
    second = Provider()
    second.fail = True
    hass.data[REGISTRY]["second"] = second

    async def run():
        preview = await replacement.async_preview("sensor.old", "sensor.new")
        with pytest.raises(ValueError, match="replacement_failed"):
            await apply(replacement, preview)
        assert first.revision == 0
        hass.data[REGISTRY]["second"] = object()
        report = await async_scan_configuration(hass)
        assert report["files_skipped"] == 1
        assert report["missing_count"] == 1

    asyncio.run(run())
