"""Connections an admin added from the portal, each one organisation's: add, read, change, remove.

Only these have a definition this deployment owns. A registered node is
defined by whatever started the cluster and a static one by the config
file, so neither can be edited or removed here.

Ids are global — they key routing, the concurrency gauge and usage — so
the server, not the admin, picks a new connection's id: the name typed,
plus a random suffix. Whether a name is used outside the caller's own
scope can then never be observed.
"""

import logging
import secrets

from app.api.base_v1.schema.pinned_nodes import PinnedNodeCreate
from app.api.base_v1.schema.portal.user import PortalUser
from app.db.sql.inference_nodes import InferenceNodeDB
from app.db.sql.models.inference_node import InferenceNode
from app.db.sql.schemas.inference_node import NodeChanges, NodeIdAlreadyRegistered
from app.services.ai.backend import BackendInvalid, InferenceBackend
from app.services.ai.chat.catalog import ChatModelCatalog
from app.services.ai.connection_ownership import ConnectionOwnership
from app.services.ai.detected_limits import DetectedLimits
from app.services.ai.fleet_schemas import (
    ConnectionNameTaken,
    ModelsNotListed,
    NodeDefinitionInvalid,
    NodeNotAdded,
)
from app.services.ai.health import NodeHealthProbe
from app.services.ai.node_edit import NodeEdit
from app.services.ai.node_registry import NodeRegistry
from app.services.ai.org_connection import OrgConnection
from app.services.ai.org_connection_rules import OrgConnectionRules
from app.services.ai.pool_manager import PoolManager
from app.services.ai.provider_models.enums import ListingState
from app.services.ai.schemas import HealthState, ProbedNode

logger = logging.getLogger(__name__)

#: Fresh ids tried before giving up; one random suffix colliding is already a 1 in 4 billion event.
_ID_ATTEMPTS = 5
#: The longest name kept in an id, leaving room for the suffix within the 128 characters an id may have.
_ID_NAME_PART = 119


class PinnedNodes:
    """The portal-added connections, who may see and change each, and the id policy that guards adding one.

    Every connection is one organisation's, with its credentials, models and
    limits: nothing added here is shared. An organisation admin sees and
    changes its own organisation's; a super admin every one (acting in the
    organisation). A connection the user may not see answers exactly as one
    that does not exist, so nobody learns another organisation's connections
    by probing.
    """

    def __init__(
        self,
        *,
        nodes: InferenceNodeDB | None = None,
        registry: NodeRegistry | None = None,
        manager: PoolManager | None = None,
        ownership: ConnectionOwnership | None = None,
        rules: OrgConnectionRules | None = None,
        catalog: ChatModelCatalog | None = None,
    ) -> None:
        self._catalog = catalog
        self._nodes = nodes or InferenceNodeDB()
        self._registry = registry or NodeRegistry()
        self._manager = manager or PoolManager()
        self._ownership = ownership or ConnectionOwnership()
        self._rules = rules or OrgConnectionRules()

    async def add(self, node: PinnedNodeCreate, *, by: PortalUser) -> OrgConnection:
        """Store an organisation's connection under a new id of its own; it is routed to immediately.

        *node.node_id* is the name the admin chose. Raises `ConnectionNameTaken`
        when one of the organisation's connections already has it,
        `NodeDefinitionInvalid` for a node the router could not use — checked
        by the backend's own rules, so the portal and the config file cannot
        disagree — `ScopeNotAllowed` or `OwnerOrgUnknown` for an owner the user
        may not give it, and `OrgConnectionRefused` for an organisation
        admin's connection that would sign as the server or reach the server
        itself.
        """
        name = node.node_id
        try:
            backend = node.backend()
        except BackendInvalid as exc:
            raise NodeDefinitionInvalid(name, reason=str(exc), adding=True) from exc
        owner = await self._ownership.owner_for(node, by=by)
        if not by.is_super_admin:
            self._rules.refuse_server_identity(backend)
            await self._rules.refuse_internal_address(backend.base_url)
        if await self._nodes.is_named(owner, name):
            raise ConnectionNameTaken(name)
        listed = backend.kind.lists_models
        created = await self._create(
            backend,
            name=name,
            owner=owner,
            by=by,
            discovered_models=node.discovered_models if listed else None,
            detected_limits=node.detected_limits if listed else [],
        )
        self._fleet_changed(owner)
        logger.info('Admin %s added inference node %s (owner %s)', by.user_id, created.node_id, owner)
        return OrgConnection(org_id=owner, node=created)

    async def get(self, node_id: str, *, by: PortalUser) -> OrgConnection:
        """The stored definition, from the organisation *by* acts in. Raises `NodeNotAdded` for any other."""
        return await self._visible(node_id, by=by)

    async def edit(self, node_id: str, changes: NodeChanges, *, by: PortalUser) -> OrgConnection:
        """Apply a partial edit. Raises `NodeNotAdded` for any other node, or one *by* may not see.

        The edited node must still be a node the router can use, checked
        before anything is written: changing a Vertex node's region to
        nothing would otherwise store a definition every request then fails on.
        Raises `NodeDefinitionInvalid` when it is not, and `OrgConnectionRefused`
        when an organisation admin's edit would sign as the server or point
        at the server itself.
        """
        org_id, stored = self._split(await self._visible(node_id, by=by))
        current = await self._nodes.to_backend(stored, org_id)
        try:
            edited, changes = NodeEdit(current, changes).result()
        except BackendInvalid as exc:
            raise NodeDefinitionInvalid(str(stored.name or stored.node_id), reason=str(exc)) from exc
        if not by.is_super_admin:
            if edited.auth != current.auth:
                self._rules.refuse_server_identity(edited)
            if edited.base_url != current.base_url:
                await self._rules.refuse_internal_address(edited.base_url)
        node = await self._nodes.update(org_id, node_id, changes)
        if node is None:
            raise NodeNotAdded(node_id)
        self._fleet_changed(org_id)
        return OrgConnection(org_id=org_id, node=node)

    async def rediscover(self, node_id: str, *, by: PortalUser, probe: NodeHealthProbe) -> ProbedNode:
        """Ask the connection's provider what it offers now, with its stored address and credentials, and remember it.

        Kept only when it answered with a list: an unreachable server, refused
        credentials or a provider that may not list leave what was found
        before. The limits it reported replace those reported before, so the
        router reads them at once. Raises `ModelsNotListed` for a kind whose
        provider does not list (Vertex AI, Azure), and `NodeNotAdded` as `edit` does.
        """
        org_id, stored = self._split(await self._visible(node_id, by=by))
        backend = await self._nodes.to_backend(stored, org_id)
        if not backend.kind.lists_models:
            raise ModelsNotListed(node_id, kind=backend.kind)
        if backend.kind.is_cloud:
            listed = await probe.provider_models(backend)
            served = ProbedNode.of_listing(listed)
            kept = listed.listing is ListingState.LISTED
        else:
            served = await probe.list_models(base_url=backend.base_url, api_key=backend.api_key)
            kept = served.health.state is not HealthState.UNREACHABLE and not served.needs_credentials
        if kept:
            await self._nodes.put_discovered(org_id, node_id, models=served.models, detected=served.detected)
            self._fleet_changed(org_id)
        return served

    async def remove(self, node_id: str, *, by: PortalUser) -> None:
        """Delete the connection from the organisation *by* acts in. Already gone is success for a super admin.

        An organisation admin gets `NodeNotAdded` for an id that is not one
        of its organisation's connections.
        """
        org_id = self._acting_org(node_id, by=by)
        if not await self._nodes.delete(org_id, node_id) and not by.is_super_admin:
            raise NodeNotAdded(node_id)
        self._fleet_changed(org_id)
        logger.info('Admin %s removed inference node %s', by.user_id, node_id)

    async def _visible(self, node_id: str, *, by: PortalUser) -> OrgConnection:
        """The connection in the organisation *by* acts in: another organisation's is not in that database at all."""
        org_id = self._acting_org(node_id, by=by)
        node = await self._nodes.get_by_node_id(org_id, node_id)
        if node is None:
            raise NodeNotAdded(node_id)
        return OrgConnection(org_id=org_id, node=node)

    @staticmethod
    def _acting_org(node_id: str, *, by: PortalUser) -> str:
        """The organisation whose connections *by* reads and changes: the one acting in (its admin, or a super admin).

        Who may manage is the endpoint's dependency (`require_connection_manager`); acting in no organisation
        there is nothing to read.
        """
        if not by.org_id:
            raise NodeNotAdded(node_id)
        return by.org_id

    @staticmethod
    def _split(found: OrgConnection) -> tuple[str, InferenceNode]:
        return found.org_id, found.node

    def _fleet_changed(self, org_id: str) -> None:
        """This process just changed the organisation's connections, so its cache and model listings are wrong.

        Other workers catch up on their own reload interval and listing TTL.
        """
        self._manager.provider.invalidate(org_id)
        if self._catalog is not None:
            self._catalog.clear()

    async def _create(
        self,
        backend: InferenceBackend,
        *,
        name: str,
        owner: str,
        by: PortalUser,
        discovered_models: list[str] | None,
        detected_limits: list[DetectedLimits],
    ) -> InferenceNode:
        """Store *backend* as *name* under a fresh id no other source holds."""
        static = self._manager.provider.static_backend_ids()
        for _ in range(_ID_ATTEMPTS):
            node_id = f'{name[:_ID_NAME_PART]}-{secrets.token_hex(4)}'
            if node_id in static or await self._registry.get(node_id) is not None:
                continue
            try:
                return await self._nodes.create(
                    owner,
                    backend.model_copy(update={'id': node_id, 'name': name}),
                    created_by_user_id=by.user_id,
                    discovered_models=discovered_models,
                    detected_limits=detected_limits,
                )
            except NodeIdAlreadyRegistered:
                continue
        raise RuntimeError(f'No free id for connection {name!r} after {_ID_ATTEMPTS} attempts')
