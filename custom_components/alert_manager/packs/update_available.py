"""Available updates, using Home Assistant's native availability state."""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant, State

from .base import AutomaticPack, PackMatch, PackNeutral, entity_exclusions


def _applies(_hass: HomeAssistant, state: State) -> bool:
    """Monitor update entities without maintaining a separate subscription."""
    return state.entity_id.partition(".")[0] == "update"


def _evaluate(
    hass: HomeAssistant, state: State, _config: dict[str, Any]
) -> PackMatch | PackNeutral | None:
    """Keep uncertain availability neutral; versions only enrich the message."""
    if not _applies(hass, state):
        return None
    if state.state in ("unknown", "unavailable"):
        return PackNeutral()
    if state.state != "on":
        return None
    installed = state.attributes.get("installed_version")
    latest = state.attributes.get("latest_version")
    params = {}
    key = "automatic.update_available"
    if latest:
        params["latest_version"] = latest
        key += "_version"
        if installed:
            params["installed_version"] = installed
            key += "_installed"
    return PackMatch(condition_key=key, condition_params=params, value=latest)


PACK = AutomaticPack(
    id="update_available",
    translation_key="update_available",
    prerequisites=(),
    applies=_applies,
    evaluate=_evaluate,
    default_delay=300,
    order=5,
    target_filter={"domain": "update"},
    exception_targets=("entity",),
    config_fields=(entity_exclusions("update", "excluded_update_entities"),),
)
