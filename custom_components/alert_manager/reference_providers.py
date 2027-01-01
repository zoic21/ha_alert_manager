"""Optional integrations publish selected text fields, never their storage."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from homeassistant.core import HomeAssistant

REGISTRY = "alert_manager.entity_references.v1"
_LOGGER = logging.getLogger(__name__)
type FieldPath = tuple[str | int, ...]
type Undo = Callable[[], Awaitable[None]]
type Commit = Callable[[], Awaitable[Undo]]


@dataclass(frozen=True, slots=True)
class ReferenceSource:
    """Only fields and display metadata are read by executor jobs."""

    domain: str
    name: str
    panel: str
    fields: tuple[tuple[FieldPath, str, str], ...]
    ignored: frozenset[str]
    option_keys: frozenset[str]
    provider: Any
    revision: Any

    @property
    def filename(self) -> str:
        return f"integration/{self.domain}"

    def check(self, hass: HomeAssistant) -> None:
        """Reject an edit or a reload between preview, preparation and save."""
        current = hass.data.get(REGISTRY, {}).get(self.domain)
        if current is not self.provider or current.revision != self.revision:
            raise ValueError("replacement_preview_stale")

    def prepare(self, hass: HomeAssistant, changes: dict[FieldPath, str]) -> Commit:
        self.check(hass)
        try:
            return self.provider.prepare(self.revision, changes)
        except Exception as err:
            if str(err) == "replacement_preview_stale":
                raise ValueError("replacement_preview_stale") from err
            raise ValueError("replacement_integration_invalid") from err


def snapshots(
    hass: HomeAssistant, filenames: set[str] | None = None
) -> tuple[tuple[ReferenceSource, ...], int]:
    """Take a bounded snapshot on the HA loop, once per requested integration."""
    sources = []
    skipped = 0
    for domain, provider in hass.data.get(REGISTRY, {}).items():
        if filenames is not None and f"integration/{domain}" not in filenames:
            continue
        try:
            fields = tuple(
                (key, label, value)
                for key, (label, value) in provider.snapshot().items()
            )
            if any(not isinstance(value, str) for _, _, value in fields):
                raise TypeError("Invalid reference field")
            sources.append(
                ReferenceSource(
                    domain,
                    provider.name,
                    provider.panel,
                    fields,
                    frozenset(getattr(provider, "ignored", ())),
                    frozenset(getattr(provider, "option_keys", ())),
                    provider,
                    provider.revision,
                )
            )
        except Exception:
            _LOGGER.exception("Unable to read entity references from %s", domain)
            skipped += 1
    # Save passive settings before applying edits that can send a device command.
    sources.sort(key=lambda source: getattr(source.provider, "controls_devices", False))
    return tuple(sources), skipped
