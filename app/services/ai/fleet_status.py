"""How busy the customer's GPUs are, and what they serve.

Read-only. Every node is probed whatever its source, so a machine that
has been switched off reads as unreachable rather than looking exactly
like one serving traffic.
"""

import logging

from app.services.ai.backend_provider import BackendConfigError
from app.services.ai.connection_viewer import ConnectionViewer
from app.services.ai.fleet_schemas import FleetSnapshot
from app.services.ai.health import NodeHealthProbe
from app.services.ai.node_registry import NodeRegistry
from app.services.ai.pool_manager import PoolManager
from app.services.ai.providers.kinds import Wire

logger = logging.getLogger(__name__)


class FleetStatus:
    """The fleet's live state, for the portal's inference page."""

    def __init__(
        self,
        *,
        manager: PoolManager | None = None,
        registry: NodeRegistry | None = None,
        probe: NodeHealthProbe,
    ) -> None:
        self._manager = manager or PoolManager()
        self._registry = registry or NodeRegistry()
        self._probe = probe

    async def snapshot(self, *, viewer: ConnectionViewer) -> FleetSnapshot:
        """Every node *viewer* may see, with its load, health and the node's own gauges.

        An organisation admin sees the shared connections and its own; a
        super admin every one. Another organisation's are not even probed.

        A deployment that has configured no GPUs yet, or whose config file
        is currently broken, gets an empty fleet — the page shows the
        reason, rather than a 500 that tells them nothing.
        """
        provider = self._manager.provider
        registered = {node.backend.id: node for node in await self._registry.list_nodes()}
        try:
            backends = [backend for backend in await provider.load() if viewer.sees(backend)]
            sources = await provider.source_of()
        except BackendConfigError:
            backends, sources = [], {}
        health = await self._probe.check_all(backends)
        # Asked for separately because a healthy node that is not vLLM
        # simply has none, which is not a failure of anything.
        metrics = await self._probe.metrics_for(backends)

        try:
            statuses = await self._manager.get_pool().backend_statuses(
                registered=registered, sources=sources, health=health, metrics=metrics, viewer=viewer
            )
        except BackendConfigError:
            statuses = []
        return FleetSnapshot.of(statuses)

    async def chat_model_ids(self, *, org_id: str | None) -> list[str]:
        """Every model id a node *org_id* may use serves on `/v1/chat/completions`, sorted; empty when none."""
        try:
            return sorted(await self._manager.get_pool().models_on(Wire.OPENAI, org_id=org_id))
        except BackendConfigError:
            return []

    async def model_ids(self, *, org_id: str | None) -> list[str]:
        """Every model id a node *org_id* may use serves — its own and the shared — sorted; empty when none."""
        try:
            pairs = await self._manager.get_pool().list_available_models(org_id=org_id)
        except BackendConfigError:
            return []
        return sorted({name for name, _ in pairs})
