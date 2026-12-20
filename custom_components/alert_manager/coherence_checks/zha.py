"""Static ZHA trigger references checked only during coherence scans.

snapshot runs on the event loop using HA registries. references runs in the
scanner executor and never accesses Home Assistant or live registry objects.
"""

from __future__ import annotations

import logging
import re

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from yaml.nodes import MappingNode, ScalarNode, SequenceNode

from ..registry_metadata import device_entries
from .native import literal, mapping

_LOGGER = logging.getLogger(__name__)
REFERENCE_TYPE = "zha_device_ieee"


def references(node: MappingNode, scope: str | None) -> tuple[ScalarNode, ...]:
    """Return valid static IEEE nodes only in actual event trigger contexts."""
    if scope != "triggers" or node.tag != "tag:yaml.org,2002:map":
        return ()
    values = mapping(node)
    if literal(values.get("trigger", values.get("platform"))) != "event":
        return ()
    event_type = values.get("event_type")
    if (
        isinstance(event_type, SequenceNode)
        and event_type.tag != "tag:yaml.org,2002:seq"
    ):
        return ()
    event_types = (
        event_type.value if isinstance(event_type, SequenceNode) else [event_type]
    )
    if not event_types or any(literal(item) is None for item in event_types):
        return ()
    if "zha_event" not in [literal(item) for item in event_types]:
        return ()
    data = values.get("event_data")
    if not isinstance(data, MappingNode) or data.tag != "tag:yaml.org,2002:map":
        return ()
    ieee_node = next(
        (value for key, value in data.value if literal(key) == "device_ieee"), None
    )
    ieee = literal(ieee_node)
    if ieee is None or not re.fullmatch(r"(?:[0-9a-fA-F]{2}:){7}[0-9a-fA-F]{2}", ieee):
        return ()
    return (ieee_node,)


def snapshot(hass: HomeAssistant) -> tuple[frozenset[str] | None, str]:
    """Copy registry metadata on the event loop; isolate integration failures."""
    try:
        entries = hass.config_entries.async_entries("zha")
        if not entries:
            return None, "not_applicable"
        if any(entry.state is not ConfigEntryState.LOADED for entry in entries):
            return None, "not_loaded"
        entry_ids = {entry.entry_id for entry in entries}
        registry = dr.async_get(hass)
        ieees = frozenset(
            identifier.lower()
            for device in device_entries(registry)
            if device.config_entry_id in entry_ids
            for domain, identifier in device.identifiers
            if domain == "zha"
        )
        return ieees, "executed"
    except Exception:
        _LOGGER.exception("Unable to collect ZHA metadata for coherence scan")
        return None, "metadata_error"
