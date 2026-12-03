"""Claude signs each thinking block for its conversation; this asks it to drop one that no longer fits.

A history that changed under a thinking block — compacted, edited, resumed
elsewhere — is refused with a 400: "Invalid signature in thinking block.
The block is bound to a different conversation." Claude drops the block
instead when the request sets ``thinking.block_binding.prefix_mismatch_behavior``
to ``drop_block`` under the ``thinking-binding-controls-2026-08-01`` beta.
Every Claude kind takes the beta its own way (`calls.py`): a header for
Anthropic, Foundry and Vertex, ``anthropic_beta`` in the body for Bedrock,
so this only adds it to the caller's betas. Only the kinds named in
``AI__THINKING_DROP_BLOCK_BACKENDS`` are asked — Anthropic and Foundry by
default; Bedrock and Vertex are untested and asked only when listed. A
caller that chose a behaviour of its own is left alone.
"""

from __future__ import annotations

from typing import Any, TYPE_CHECKING

from app.api.base_v1.schema.messages import MessagesRequest
from app.config import settings
from app.services.ai.backend import BackendLease
from app.services.ai.providers.kinds import BackendKind

if TYPE_CHECKING:
    from app.services.ai.messages.calls import CallerHeaders

BINDING_BETA = 'thinking-binding-controls-2026-08-01'
DROP_BLOCK = 'drop_block'
#: The kinds whose Messages API takes the beta, each its own way.
BINDING_KINDS = frozenset(
    {BackendKind.ANTHROPIC, BackendKind.AZURE_ANTHROPIC, BackendKind.VERTEX_ANTHROPIC, BackendKind.BEDROCK}
)


class BoundRequest:
    """A request and its betas, with mismatched thinking blocks dropped where Claude takes the setting."""

    def __init__(self, *, request: MessagesRequest, asked: CallerHeaders) -> None:
        self.request = request
        self.asked = asked

    @classmethod
    def of(cls, lease: BackendLease, *, request: MessagesRequest, asked: CallerHeaders) -> BoundRequest:
        """*request* and *asked*, with ``drop_block`` and its beta added when they apply."""
        thinking = (request.model_extra or {}).get('thinking')
        if not _applies(lease, request=request, thinking=thinking):
            return cls(request=request, asked=asked)
        assert isinstance(thinking, dict)
        binding = thinking.get('block_binding')
        bound = {**(binding if isinstance(binding, dict) else {}), 'prefix_mismatch_behavior': DROP_BLOCK}
        dropped = request.model_copy(update={'thinking': {**thinking, 'block_binding': bound}})
        betas = asked.betas if BINDING_BETA in asked.betas else (*asked.betas, BINDING_BETA)
        return cls(request=dropped, asked=asked.model_copy(update={'betas': betas}))


def _applies(lease: BackendLease, *, request: MessagesRequest, thinking: Any) -> bool:
    """A Claude model on a kind that takes the beta, thinking on, and no behaviour the caller chose."""
    if not settings.ai.thinking_drop_mismatched_blocks or lease.kind not in _listed_kinds():
        return False
    if not isinstance(thinking, dict) or thinking.get('type') == 'disabled':
        return False
    binding = thinking.get('block_binding')
    if isinstance(binding, dict) and 'prefix_mismatch_behavior' in binding:
        return False
    names = f'{request.model} {lease.upstream_model(request.model)}'.lower()
    return 'claude' in names


def _listed_kinds() -> frozenset[BackendKind]:
    """The kinds `AI__THINKING_DROP_BLOCK_BACKENDS` names that take the beta; an unknown name is ignored."""
    names = {name.strip().lower() for name in settings.ai.thinking_drop_block_backends.split(',')}
    return frozenset(kind for kind in BINDING_KINDS if kind.value in names)
