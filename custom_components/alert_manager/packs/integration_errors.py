"""Home Assistant config-entry failures, independent of entity availability."""

from __future__ import annotations

from collections import Counter
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant

from ..const import DOMAIN, MAX_DELAY
from .base import AutomaticPack, PackConfigField

PACK_ID = "integration_errors"
# An internal lifecycle key. No state or registry entity is created for an entry.
PREFIX = f"{PACK_ID}:"
_FAILURES = {
    ConfigEntryState.SETUP_ERROR: ("setup_delay", 900),
    ConfigEntryState.MIGRATION_ERROR: ("migration_delay", 900),
    ConfigEntryState.SETUP_RETRY: ("retry_delay", 3600),
    ConfigEntryState.FAILED_UNLOAD: ("unload_delay", 300),
}
TRANSIENT = {
    ConfigEntryState.SETUP_IN_PROGRESS,
    ConfigEntryState.UNLOAD_IN_PROGRESS,
}


def eligible(entry: ConfigEntry | None) -> bool:
    """Only monitor configured, enabled integrations other than Alert Manager."""
    return (
        entry is not None
        and entry.domain != DOMAIN
        and entry.disabled_by is None
        and entry.source != "ignore"
    )


def entry_options(hass: HomeAssistant) -> list[dict[str, str]]:
    """Offer individual config entries only to the admin pack editor."""
    options = [
        {
            "value": entry.entry_id,
            "label": f"{entry.title or entry.domain} ({entry.domain})",
        }
        for entry in hass.config_entries.async_entries()
        if eligible(entry)
    ]
    options.sort(key=lambda option: option["label"].casefold())
    counts = Counter(option["label"] for option in options)
    for option in options:
        if counts[option["label"]] > 1:
            option["label"] += f" - {option['value'][-8:]}"
    return options


def failing(entry: ConfigEntry) -> bool:
    return entry.state in _FAILURES and eligible(entry)


def failure_sources(hass: HomeAssistant) -> set[str]:
    """Seed startup and configuration reconciliation, never the state hot path."""
    return {
        PREFIX + entry.entry_id
        for entry in hass.config_entries.async_entries()
        if failing(entry)
    }


def failure(entry: ConfigEntry, config: dict[str, Any]) -> tuple[str, int]:
    """Expose the category only. HA error reasons may contain private details."""
    field, _ = _FAILURES[entry.state]
    return f"automatic.integration_{entry.state.value}", config[field]


PACK = AutomaticPack(
    id=PACK_ID,
    order=6,
    translation_key=PACK_ID,
    prerequisites=(),
    default_enabled=False,
    uses_delay=False,
    exception_targets=(),
    state_based=False,
    applies=lambda *_: False,
    evaluate=lambda *_: None,
    config_fields=(
        *(
            PackConfigField(field, "number", field, seconds, 0, MAX_DELAY, 1, "s")
            for field, seconds in _FAILURES.values()
        ),
        PackConfigField(
            "excluded_entries",
            "config_entries",
            "excluded_entries",
            [],
            options_provider=entry_options,
        ),
    ),
)
