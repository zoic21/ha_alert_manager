"""Explicit integration checks used by the single coherence traversal.

Each check exposes REFERENCE_TYPE and these functions:
- snapshot(hass) -> (identifiers, status), collected once on the event loop;
- references(node, scope) -> literal YAML nodes, inspected in the executor.

actions.child_scope tracks HA branches in the shared walk. Integration-specific
checks and the native registry checks use these scopes without rereading files.
Snapshot identifiers must be immutable, normalized strings; None skips the check.
Only snapshot may access live HA data.
The scanner owns exclusions, matching, counts, source context and persistence.
"""

from . import zha

CHECKS = (zha,)
