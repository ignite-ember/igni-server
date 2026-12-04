"""How busy the customer's GPUs are, and what they serve.

Read-only. Every node is probed whatever its source, so a machine that
has been switched off reads as unreachable rather than looking exactly
like one serving traffic.
"""

import logging

from app.services.ai.backend import InferenceBackend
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

        The organisation the viewer acts in: its own connections, then the
        operator's backends. Another organisation's are not even read.

        A deployment that has configured no GPUs yet, or whose config file
        is currently broken, gets an empty fleet — the page shows the
        reason, rather than a 500 that tells them nothing.
        """
        try:
            backends = await self._manager.provider.for_org(viewer.org_id)
        except BackendConfigError:
            backends = []
        return await self._snapshot_of(backends, viewer=viewer)

    async def overview(self, orgs: list[str]) -> tuple[list[FleetSnapshot], FleetSnapshot]:
        """Each of *orgs*' own connections, in order, and the operator's backends: a super admin's read-only view."""
        viewer = ConnectionViewer(org_id=None, every_org=True)
        provider = self._manager.provider
        each = [await self._snapshot_of(await provider.org_connections(org_id), viewer=viewer) for org_id in orgs]
        try:
            deployment = await provider.load()
        except BackendConfigError:
            deployment = []
        return each, await self._snapshot_of(deployment, viewer=viewer)

    async def _snapshot_of(self, backends: list[InferenceBackend], *, viewer: ConnectionViewer) -> FleetSnapshot:
        backends = [backend for backend in backends if viewer.sees(backend)]
        registered = {node.backend.id: node for node in await self._registry.list_nodes()}
        sources = {**await self._manager.provider.source_of(), **{b.id: 'pinned' for b in backends if b.owner_org_id}}
        health = await self._probe.check_all(backends)
        # Asked for separately because a healthy node that is not vLLM
        # simply has none, which is not a failure of anything.
        metrics = await self._probe.metrics_for(backends)
        statuses = await self._manager.get_pool().backend_statuses(
            backends, registered=registered, sources=sources, health=health, metrics=metrics, viewer=viewer
        )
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
