"""Connections an admin added from the portal — shared or one organisation's: add, read, change, remove.

Only these have a definition this deployment owns. A registered node is
defined by whatever started the cluster and a static one by the config
file, so neither can be edited or removed here — but both still claim
their ids, which is why adding checks all three sources.
"""

import logging

from app.api.base_v1.schema.pinned_nodes import PinnedNodeCreate
from app.api.base_v1.schema.portal.user import PortalUser
from app.db.sql.inference_nodes import InferenceNodeDB
from app.db.sql.models.inference_node import InferenceNode
from app.db.sql.schemas.inference_node import NodeChanges, NodeIdAlreadyRegistered
from app.services.ai.backend import BackendInvalid
from app.services.ai.connection_ownership import ConnectionOwnership
from app.services.ai.connection_viewer import ConnectionViewer
from app.services.ai.fleet_schemas import (
    NodeDefinitionInvalid,
    NodeIdAlreadyAdded,
    NodeIdInStaticConfig,
    NodeIdRegisteredByCluster,
    NodeNotAdded,
    SharedConnectionReadOnly,
)
from app.services.ai.node_edit import NodeEdit
from app.services.ai.node_registry import NodeRegistry
from app.services.ai.org_connection_rules import OrgConnectionRules
from app.services.ai.pool_manager import PoolManager

logger = logging.getLogger(__name__)


class PinnedNodes:
    """The portal-added connections, who may see and change each, and the id policy that guards adding one.

    An organisation admin sees its own and the shared connections and
    changes only its own; a super admin sees and changes every one. A
    connection the user may not see answers exactly as one that does not
    exist, so nobody learns another organisation's connections by probing.
    """

    def __init__(
        self,
        *,
        nodes: InferenceNodeDB | None = None,
        registry: NodeRegistry | None = None,
        manager: PoolManager | None = None,
        ownership: ConnectionOwnership | None = None,
        rules: OrgConnectionRules | None = None,
    ) -> None:
        self._nodes = nodes or InferenceNodeDB()
        self._registry = registry or NodeRegistry()
        self._manager = manager or PoolManager()
        self._ownership = ownership or ConnectionOwnership()
        self._rules = rules or OrgConnectionRules()

    async def add(self, node: PinnedNodeCreate, *, by: PortalUser) -> InferenceNode:
        """Store a connection; it is routed to immediately and never expires.

        Raises a `NodeIdTaken` subclass naming the source that already
        holds the id, `NodeDefinitionInvalid` for a node the router
        could not use — checked by the backend's own rules, so the portal
        and the config file cannot disagree — `ScopeNotAllowed` or
        `OwnerOrgUnknown` for an owner the user may not give it, and
        `OrgConnectionRefused` for an organisation admin's connection that
        would sign as the server or reach the server itself.
        """
        try:
            backend = node.backend()
        except BackendInvalid as exc:
            raise NodeDefinitionInvalid(node.node_id, reason=str(exc), adding=True) from exc
        owner = await self._ownership.owner_for(node, by=by)
        if not by.is_super_admin:
            self._rules.refuse_server_identity(backend)
            await self._rules.refuse_internal_address(backend.base_url)
        await self._refuse_if_taken(node.node_id)
        try:
            # ``None``, not ``''``, for the org: the column is a nullable
            # foreign key to ``organizations.id`` (provenance, not
            # ownership), and no organisation has an empty id.
            created = await self._nodes.create(
                backend, org_id=by.org_id or None, owner_org_id=owner, created_by_user_id=by.user_id
            )
        except NodeIdAlreadyRegistered as exc:
            # Another request won the race between the check and the insert.
            raise NodeIdAlreadyAdded(node.node_id) from exc
        self._fleet_changed()
        logger.info('Admin %s added inference node %s (owner %s)', by.user_id, node.node_id, owner or 'shared')
        return created

    async def get(self, node_id: str, *, by: PortalUser) -> InferenceNode:
        """The stored definition. Raises `NodeNotAdded` for any other node, or one *by* may not see."""
        return await self._visible(node_id, by=by)

    async def edit(self, node_id: str, changes: NodeChanges, *, by: PortalUser) -> InferenceNode:
        """Apply a partial edit. Raises `NodeNotAdded` for any other node, or one *by* may not see.

        The edited node must still be a node the router can use, checked
        before anything is written: changing a Vertex node's region to
        nothing would otherwise store a definition every request then fails on.
        Raises `NodeDefinitionInvalid` when it is not, `SharedConnectionReadOnly`
        when *by* may see it but not change it, and `OrgConnectionRefused`
        when an organisation admin's edit would sign as the server or point
        at the server itself.
        """
        stored = await self._manageable(node_id, by=by)
        current = self._nodes.to_backend(stored)
        try:
            edited, changes = NodeEdit(current, changes).result()
        except BackendInvalid as exc:
            raise NodeDefinitionInvalid(str(stored.node_id), reason=str(exc)) from exc
        if not by.is_super_admin:
            if edited.auth != current.auth:
                self._rules.refuse_server_identity(edited)
            if edited.base_url != current.base_url:
                await self._rules.refuse_internal_address(edited.base_url)
        node = await self._nodes.update(node_id, changes)
        if node is None:
            raise NodeNotAdded(node_id)
        self._fleet_changed()
        return node

    async def remove(self, node_id: str, *, by: PortalUser) -> None:
        """Delete the connection. Already gone is success for a super admin: it is out of rotation either way.

        An organisation admin gets `NodeNotAdded` for an id that is not one
        of the connections they see — gone, or another organisation's — and
        `SharedConnectionReadOnly` for a shared one.
        """
        if by.is_super_admin:
            await self._nodes.delete(node_id)
        else:
            await self._manageable(node_id, by=by)
            await self._nodes.delete(node_id)
        self._fleet_changed()
        logger.info('Admin %s removed inference node %s', by.user_id, node_id)

    async def _visible(self, node_id: str, *, by: PortalUser) -> InferenceNode:
        node = await self._nodes.get_by_node_id(node_id)
        if node is None or not ConnectionViewer.of(by).sees_owner(node.owner_org_id):
            raise NodeNotAdded(node_id)
        return node

    async def _manageable(self, node_id: str, *, by: PortalUser) -> InferenceNode:
        node = await self._visible(node_id, by=by)
        if not ConnectionViewer.of(by).manages_owner(node.owner_org_id):
            raise SharedConnectionReadOnly(node_id)
        return node

    def _fleet_changed(self) -> None:
        """This process just changed the fleet, so its backend cache is wrong.

        Other workers catch up on their own reload interval.
        """
        self._manager.provider.invalidate()

    async def _refuse_if_taken(self, node_id: str) -> None:
        if node_id in self._manager.provider.static_backend_ids():
            raise NodeIdInStaticConfig(node_id)
        if await self._nodes.get_by_node_id(node_id) is not None:
            raise NodeIdAlreadyAdded(node_id)
        if await self._registry.get(node_id) is not None:
            raise NodeIdRegisteredByCluster(node_id)
