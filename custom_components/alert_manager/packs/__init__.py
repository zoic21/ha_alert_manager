"""Registry of automatic Alert Manager packs."""

from __future__ import annotations

from collections.abc import Collection
from importlib import import_module
from pkgutil import iter_modules

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, State

from .base import (
    AutomaticPack,
    PackConfigField,
    PackGeneratedAlert,
    PackNeutral,
    PackOccurrence,
    PackRecheck,
)


def discover_packs() -> tuple[AutomaticPack, ...]:
    """Load pack declarations once; adding a module needs no central mapping."""
    packs = []
    ids = set()
    for module in iter_modules(__path__):
        if module.name.startswith("_") or module.name == "base":
            continue
        pack = getattr(import_module(f"{__name__}.{module.name}"), "PACK", None)
        if pack is None:
            continue
        if not isinstance(pack, AutomaticPack) or pack.id in ids:
            raise ValueError(f"Invalid or duplicate pack declaration: {module.name}")
        ids.add(pack.id)
        packs.append(pack)
    return tuple(sorted(packs, key=lambda pack: (pack.order, pack.id)))


PACKS: tuple[AutomaticPack, ...] = discover_packs()
PACKS_BY_ID = {pack.id: pack for pack in PACKS}
OCCURRENCE_PACKS = tuple(
    pack for pack in PACKS if pack.occurrence_batch_handler is not None
)

# Preserve discovery order. Device classes and registry ownership can change,
# so only the domain may rule out an otherwise eligible state pack here.
_STATE_PACKS = tuple(pack for pack in PACKS if not pack.occurrence_only)
_GENERIC_PACKS = tuple(pack for pack in _STATE_PACKS if not pack.target_domains)
_PACKS_BY_DOMAIN = {
    domain: tuple(
        pack
        for pack in _STATE_PACKS
        if not pack.target_domains or domain in pack.target_domains
    )
    for domain in {d for pack in _STATE_PACKS for d in pack.target_domains}
}


def state_packs(state: State) -> tuple[AutomaticPack, ...]:
    """Preserve all neutral observations during state gaps and restoration."""
    if state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        return PACKS
    return _PACKS_BY_DOMAIN.get(state.entity_id.partition(".")[0], _GENERIC_PACKS)


def reset_pack_runtimes(
    hass: HomeAssistant, pack_ids: Collection[str] | None = None
) -> None:
    """Reset transient state for every pack, or for a selected set of packs."""
    for pack in PACKS:
        if pack_ids is None or pack.id in pack_ids:
            pack.reset_runtime(hass)


__all__ = [
    "OCCURRENCE_PACKS",
    "PACKS",
    "PACKS_BY_ID",
    "AutomaticPack",
    "PackConfigField",
    "PackGeneratedAlert",
    "PackNeutral",
    "PackOccurrence",
    "PackRecheck",
    "reset_pack_runtimes",
    "state_packs",
]
