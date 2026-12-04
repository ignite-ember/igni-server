"""Connections an admin added from the portal — shared or one organisation's: add, read, change, remove.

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

from app.api.base_v1.schema.audit_detail import Change, ConnectionAvailabilityAudit
from app.api.base_v1.schema.pinned_nodes import PinnedNodeCreate
from app.api.base_v1.schema.portal.user import PortalUser
from app.db.sql.inference_nodes import InferenceNodeDB
from app.db.sql.models.inference_node import InferenceNode
from app.db.sql.schemas.available_to import AvailableTo
from app.db.sql.schemas.inference_node import NodeChanges, NodeIdAlreadyRegistered
from app.services.ai.backend import BackendInvalid, InferenceBackend
from app.services.ai.chat.catalog import ChatModelCatalog
from app.services.ai.connection_ownership import ConnectionOwnership
from app.services.ai.connection_reach import ConnectionReach
from app.services.ai.connection_saved import ConnectionSaved
from app.services.ai.connection_viewer import ConnectionViewer
from app.services.ai.fleet_schemas import (
    ConnectionNameTaken,
    ModelsNotListed,
    NodeDefinitionInvalid,
    NodeNotAdded,
    ScopeNotAllowed,
    SharedConnectionReadOnly,
)
from app.services.ai.health import NodeHealthProbe
from app.services.ai.node_edit import NodeEdit
from app.services.ai.node_registry import NodeRegistry
from app.services.ai.org_connection_rules import OrgConnectionRules
from app.services.ai.pool_manager import PoolManager
from app.services.ai.schemas import HealthState, ProbedNode
from app.services.portal.availability_errors import AvailabilityNotChoosable
from app.services.portal.chosen_organisations import ChosenOrganisationCheck

logger = logging.getLogger(__name__)

#: Fresh ids tried before giving up; one random suffix colliding is already a 1 in 4 billion event.
_ID_ATTEMPTS = 5
#: The longest name kept in an id, leaving room for the suffix within the 128 characters an id may have.
_ID_NAME_PART = 119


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
        catalog: ChatModelCatalog | None = None,
        check: ChosenOrganisationCheck | None = None,
    ) -> None:
        self._catalog = catalog
        self._check = check or ChosenOrganisationCheck()
        self._nodes = nodes or InferenceNodeDB()
        self._registry = registry or NodeRegistry()
        self._manager = manager or PoolManager()
        self._ownership = ownership or ConnectionOwnership()
        self._rules = rules or OrgConnectionRules()

    async def add(self, node: PinnedNodeCreate, *, by: PortalUser) -> ConnectionSaved:
        """Store a connection under a new id of its own; it is routed to immediately and never expires.

        *node.node_id* is the name the admin chose. Raises `ConnectionNameTaken`
        when a connection in the same scope — the owning organisation's, or
        the shared ones — already has it, `NodeDefinitionInvalid`
        for a node the router could not use — checked by the backend's own
        rules, so the portal and the config file cannot disagree —
        `ScopeNotAllowed` or `OwnerOrgUnknown` for an owner the user may not
        give it, and `OrgConnectionRefused` for an organisation admin's
        connection that would sign as the server or reach the server itself.
        A shared one's organisations are a super admin's to choose
        (`AvailabilityNotChoosable`, `UnknownOrganisations`).
        """
        name = node.node_id
        try:
            backend = node.backend()
        except BackendInvalid as exc:
            raise NodeDefinitionInvalid(name, reason=str(exc), adding=True) from exc
        owner = await self._ownership.owner_for(node, by=by)
        reach = await self._reach(node.available_to, node.org_ids, owner=owner, by=by, current=None)
        if not by.is_super_admin:
            self._rules.refuse_server_identity(backend)
            await self._rules.refuse_internal_address(backend.base_url)
        if await self._nodes.is_named(name, owner_org_id=owner):
            raise ConnectionNameTaken(name, shared=owner is None)
        found = None if backend.kind.is_cloud else node.discovered_models
        created = await self._create(backend, name=name, owner=owner, by=by, discovered_models=found)
        node_id = str(created.node_id)
        change = None
        if reach is not None and reach.available_to == AvailableTo.CHOSEN:
            await self._nodes.put_availability(node_id, reach.available_to, reach.org_ids)
            change = self._audit(node_id, AvailableTo.ALL, set(), reach)
            created = await self._nodes.get_by_node_id(node_id) or created
        self._fleet_changed()
        logger.info('Admin %s added inference node %s (owner %s)', by.user_id, node_id, owner or 'shared')
        return ConnectionSaved(
            node=created, available_org_ids=sorted(reach.org_ids) if reach else [], availability_change=change
        )

    async def get(self, node_id: str, *, by: PortalUser) -> ConnectionSaved:
        """The stored definition. Raises `NodeNotAdded` for any other node, or one *by* may not see."""
        node = await self._visible(node_id, by=by)
        return ConnectionSaved(node=node, available_org_ids=sorted(await self._nodes.org_ids_of(node_id)))

    async def edit(
        self,
        node_id: str,
        changes: NodeChanges,
        *,
        by: PortalUser,
        available_to: AvailableTo | None = None,
        org_ids: list[str] | None = None,
    ) -> ConnectionSaved:
        """Apply a partial edit. Raises `NodeNotAdded` for any other node, or one *by* may not see.

        The edited node must still be a node the router can use, checked
        before anything is written: changing a Vertex node's region to
        nothing would otherwise store a definition every request then fails on.
        Raises `NodeDefinitionInvalid` when it is not, `SharedConnectionReadOnly`
        when *by* may see it but not change it, and `OrgConnectionRefused`
        when an organisation admin's edit would sign as the server or point
        at the server itself. *available_to* and *org_ids* are as in `add`.
        """
        stored = await self._manageable(node_id, by=by)
        chosen = await self._nodes.org_ids_of(node_id)
        reach = await self._reach(available_to, org_ids, owner=stored.owner_org_id, by=by, current=(stored, chosen))
        current = self._nodes.to_backend(stored, chosen)
        try:
            edited, changes = NodeEdit(current, changes).result()
        except BackendInvalid as exc:
            raise NodeDefinitionInvalid(str(stored.name or stored.node_id), reason=str(exc)) from exc
        if not by.is_super_admin:
            if edited.auth != current.auth:
                self._rules.refuse_server_identity(edited)
            if edited.base_url != current.base_url:
                await self._rules.refuse_internal_address(edited.base_url)
        node = await self._nodes.update(node_id, changes)
        if node is None:
            raise NodeNotAdded(node_id)
        change = None
        if reach is not None:
            was = AvailableTo(stored.available_to)
            await self._nodes.put_availability(node_id, reach.available_to, reach.org_ids)
            if (was, chosen if was == AvailableTo.CHOSEN else set()) != (reach.available_to, reach.org_ids):
                change = self._audit(node_id, was, chosen, reach)
            node = await self._nodes.get_by_node_id(node_id) or node
            chosen = reach.org_ids
        self._fleet_changed()
        return ConnectionSaved(node=node, available_org_ids=sorted(chosen), availability_change=change)

    async def rediscover(self, node_id: str, *, by: PortalUser, probe: NodeHealthProbe) -> ProbedNode:
        """Ask an own server what it serves now, with its stored address and key, and remember the answer.

        Kept only when it answered with a list: an unreachable server or a
        refused key leaves what was found before. Raises `ModelsNotListed`
        for a cloud's connection, and `NodeNotAdded` or
        `SharedConnectionReadOnly` as `edit` does.
        """
        stored = await self._manageable(node_id, by=by)
        backend = self._nodes.to_backend(stored)
        if backend.kind.is_cloud:
            raise ModelsNotListed(node_id)
        served = await probe.list_models(base_url=backend.base_url, api_key=backend.api_key)
        if served.health.state is not HealthState.UNREACHABLE and not served.needs_credentials:
            await self._nodes.put_discovered(node_id, served.models)
        return served

    async def remove(self, node_id: str, *, by: PortalUser) -> None:
        """Delete the connection. Already gone is success for a super admin: it is out of rotation either way.

        An organisation admin gets `NodeNotAdded` for an id that is not one
        of the connections they see — gone, another organisation's, or a
        shared one their organisation is not chosen for — and
        `SharedConnectionReadOnly` for a shared one they see.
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
        if node is None:
            raise NodeNotAdded(node_id)
        if not ConnectionViewer.of(by).sees_reach(node.owner_org_id, await self._nodes.reach_of(node)):
            raise NodeNotAdded(node_id)
        return node

    async def _reach(
        self,
        available_to: AvailableTo | None,
        org_ids: list[str] | None,
        *,
        owner: str | None,
        by: PortalUser,
        current: tuple[InferenceNode, set[str]] | None,
    ) -> ConnectionReach | None:
        """The reach asked for, checked; None when nothing about it was asked."""
        if available_to is None and org_ids is None:
            return None
        if not by.is_super_admin:
            raise ScopeNotAllowed('Only a super admin chooses which organisations may use a shared connection')
        mode = available_to or (AvailableTo(current[0].available_to) if current else AvailableTo.ALL)
        if mode == AvailableTo.ALL:
            return ConnectionReach(available_to=mode, org_ids=set())
        if owner is not None:
            raise AvailabilityNotChoosable(
                "Only a shared connection can be made available to chosen organisations; an organisation's own "
                'serves only that organisation'
            )
        if org_ids is None:
            return ConnectionReach(available_to=mode, org_ids=current[1] if current else set())
        return ConnectionReach(available_to=mode, org_ids=await self._check.checked(org_ids))

    @staticmethod
    def _audit(
        node_id: str, was: AvailableTo, was_ids: set[str], reach: ConnectionReach
    ) -> ConnectionAvailabilityAudit:
        return ConnectionAvailabilityAudit(
            connection=node_id,
            mode=Change(was=was, now=reach.available_to),
            organisations=Change(was=', '.join(sorted(was_ids)), now=', '.join(sorted(reach.org_ids))),
        )

    async def _manageable(self, node_id: str, *, by: PortalUser) -> InferenceNode:
        node = await self._visible(node_id, by=by)
        if not ConnectionViewer.of(by).manages_owner(node.owner_org_id):
            raise SharedConnectionReadOnly(node_id)
        return node

    def _fleet_changed(self) -> None:
        """This process just changed the fleet, so its backend cache and model listings are wrong.

        Other workers catch up on their own reload interval and listing TTL.
        """
        self._manager.provider.invalidate()
        if self._catalog is not None:
            self._catalog.clear()

    async def _create(
        self,
        backend: InferenceBackend,
        *,
        name: str,
        owner: str | None,
        by: PortalUser,
        discovered_models: list[str] | None,
    ) -> InferenceNode:
        """Store *backend* as *name* under a fresh id no other source holds."""
        static = self._manager.provider.static_backend_ids()
        for _ in range(_ID_ATTEMPTS):
            node_id = f'{name[:_ID_NAME_PART]}-{secrets.token_hex(4)}'
            if node_id in static or await self._registry.get(node_id) is not None:
                continue
            try:
                # ``None``, not ``''``, for the org: the column is a nullable
                # foreign key to ``organizations.id`` (provenance, not
                # ownership), and no organisation has an empty id.
                return await self._nodes.create(
                    backend.model_copy(update={'id': node_id, 'name': name}),
                    org_id=by.org_id or None,
                    owner_org_id=owner,
                    created_by_user_id=by.user_id,
                    discovered_models=discovered_models,
                )
            except NodeIdAlreadyRegistered:
                continue
        raise RuntimeError(f'No free id for connection {name!r} after {_ID_ATTEMPTS} attempts')
