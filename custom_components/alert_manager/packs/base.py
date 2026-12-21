"""Shared model for isolated automatic rule packs."""

from __future__ import annotations

from collections.abc import Callable
from copy import deepcopy
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, State

from ..const import DEFAULT_DELAY, MAX_DELAY
from ..models import AlertDetails


@dataclass(frozen=True, slots=True)
class PackMatch:
    """A matching automatic condition returned by one pack."""

    condition_key: str
    condition_params: dict[str, Any] = field(default_factory=dict)
    value: Any | None = None


@dataclass(frozen=True, slots=True)
class PackNeutral:
    """Signal that one pack must preserve its current occurrence unchanged."""


@dataclass(frozen=True, slots=True)
class PackRecheck:
    """Preserve the occurrence and request one delayed evaluation."""

    delay: float = 0.1


@dataclass(frozen=True, slots=True)
class PackConfigField:
    """Describe one pack-owned configuration field for validation and the UI."""

    id: str
    type: str
    translation_key: str
    default: Any
    minimum: float | None = None
    maximum: float | None = None
    step: str | float = "any"
    unit: str | None = None
    entity_domains: tuple[str, ...] | None = None
    fields: tuple[PackConfigField, ...] = ()
    sparse: bool = False
    options: tuple[str | bool, ...] = ()

    def as_public_dict(self) -> dict[str, Any]:
        """Expose a serializable description without frontend pack special cases."""
        return {
            key: value
            for key, value in {
                "sparse": self.sparse,
                "options": list(self.options) if self.options else None,
                "id": self.id,
                "type": self.type,
                "translation_key": self.translation_key,
                "default": self.default,
                "minimum": self.minimum,
                "maximum": self.maximum,
                "step": self.step,
                "unit": self.unit,
                "entity_domains": list(self.entity_domains)
                if self.entity_domains is not None
                else None,
                "fields": [field.as_public_dict() for field in self.fields]
                if self.fields
                else None,
            }.items()
            if value is not None
        }


def entity_exclusions(domain: str, translation_key: str) -> PackConfigField:
    """Keep exclusions as ordinary overrides that can only disable a target."""
    return PackConfigField(
        "entity_overrides",
        "entity_settings_map",
        translation_key,
        {},
        entity_domains=(domain,),
        fields=(
            PackConfigField(
                "enabled", "boolean", "monitoring", False, options=(False,)
            ),
        ),
    )


def exception_fields(
    *settings: PackConfigField, delay: bool = True
) -> tuple[PackConfigField, ...]:
    """Build sparse target maps for exactly the settings declared by a pack."""
    fields = (PackConfigField("enabled", "boolean", "monitoring", True),)
    if delay:
        fields += (
            PackConfigField(
                "delay", "number", "trigger_delay", 0, 0, MAX_DELAY, 1, "s"
            ),
        )
    fields += settings
    return tuple(
        PackConfigField(
            f"{kind}_overrides",
            f"{kind}_settings_map",
            f"{kind}_overrides",
            {},
            fields=fields,
            sparse=True,
        )
        for kind in ("device", "entity")
    )


def configuration_fields(
    *settings: PackConfigField, delay: bool = True
) -> tuple[PackConfigField, ...]:
    """Opt into common target exceptions without changing a pack's schema."""
    return (*settings, *exception_fields(*settings, delay=delay))


PackShouldEvaluate = Callable[
    [HomeAssistant, State | None, State, dict[str, Any]], bool
]
PackResetHandler = Callable[[HomeAssistant], None]
PackEvaluation = PackMatch | PackNeutral | PackRecheck | None


@dataclass(frozen=True, slots=True)
class PackOccurrence:
    """Describe one genuinely new source anomaly seen during normal runtime."""

    source: AlertDetails
    occurred_at: datetime
    # Shared immutable snapshot at the end of the source evaluation batch.
    active_alert_ids: frozenset[str] = frozenset()


@dataclass(frozen=True, slots=True)
class PackGeneratedAlert:
    """Describe an immediate alert emitted by an occurrence-driven pack."""

    occurrence: PackOccurrence
    key: str
    condition_key: str
    condition_params: dict[str, Any]
    value: Any
    resolve_at: datetime
    rule_name: str | None = None


PackOccurrenceBatchHandler = Callable[
    # The complete validated configuration lets an occurrence consumer select
    # and configure source packs or rules without runtime-specific coupling.
    [HomeAssistant, tuple[PackOccurrence, ...], dict[str, Any], dict[str, Any]],
    tuple[PackGeneratedAlert, ...],
]


@dataclass(frozen=True, slots=True)
class AutomaticPack:
    """Stable metadata and isolated evaluation function for an automatic pack.

    ``occurrence_batch_handler`` opts a pack into one callback after a live
    evaluation batch. It receives only anomalies whose source record was newly
    created in that batch, plus the complete validated configuration; startup
    and configuration reevaluations are excluded.
    """

    id: str
    translation_key: str
    prerequisites: tuple[str, ...]
    applies: Callable[[HomeAssistant, State], bool]
    evaluate: Callable[[HomeAssistant, State, dict[str, Any]], PackEvaluation]
    should_evaluate: PackShouldEvaluate | None = None
    reset_handler: PackResetHandler | None = None
    snapshot_handler: Callable[[HomeAssistant], Any] | None = None
    restore_handler: Callable[[HomeAssistant, Any], None] | None = None
    reset_entity_handler: Callable[[HomeAssistant, str], None] | None = None
    config_fields: tuple[PackConfigField, ...] = ()
    uses_delay: bool = True
    default_delay: int = DEFAULT_DELAY
    default_enabled: bool = True
    order: int = 100
    target_filter: dict[str, Any] = field(default_factory=dict)
    exception_targets: tuple[str, ...] = ("device", "entity")
    occurrence_batch_handler: PackOccurrenceBatchHandler | None = None
    state_based: bool = True

    @property
    def target_domains(self) -> tuple[str, ...]:
        """Return the domain restriction shared by state routing and exceptions."""
        domains = self.target_filter.get("domain")
        return (domains,) if isinstance(domains, str) else tuple(domains or ())

    def supports_exception_target(self, kind: str, target_id: str) -> bool:
        """Reject structurally impossible targets, retaining absent entities.

        Device classes and integration ownership can be unknown during startup
        or change later; only the target kind and entity domain are immutable.
        """
        if kind not in self.exception_targets:
            return False
        domains = self.target_domains
        return kind != "entity" or not domains or target_id.partition(".")[0] in domains

    def default_config(self) -> dict[str, Any]:
        """Create independent defaults from this pack's own declarations."""
        result = {"enabled": self.default_enabled, "label_ids": []}
        if self.uses_delay:
            result["delay"] = self.default_delay
        result.update(
            {setting.id: deepcopy(setting.default) for setting in self.config_fields}
        )
        return result

    def reset_runtime(self, hass: HomeAssistant) -> None:
        """Discard optional transient state owned by this pack."""
        if self.reset_handler is not None:
            self.reset_handler(hass)

    def available(self, hass: HomeAssistant) -> bool:
        """Return whether every required integration has one usable entry."""
        return all(
            any(
                entry.state is ConfigEntryState.LOADED
                for entry in hass.config_entries.async_entries(
                    domain,
                    include_ignore=False,
                    include_disabled=False,
                )
            )
            for domain in self.prerequisites
        )

    def as_public_dict(self, hass: HomeAssistant) -> dict[str, Any]:
        """Expose stable metadata and current runtime availability to the panel."""
        result = {
            "id": self.id,
            "translation_key": self.translation_key,
            "prerequisites": list(self.prerequisites),
            "available": self.available(hass),
            "target_filter": deepcopy(self.target_filter),
            "exception_targets": list(self.exception_targets),
        }
        if not self.state_based:
            result["state_based"] = False
        if not self.uses_delay:
            result["uses_delay"] = False
        if self.config_fields:
            result["config_fields"] = [
                field.as_public_dict() for field in self.config_fields
            ]
        return result
