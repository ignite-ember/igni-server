"""Who owns a connection being added: shared for a super admin by default, the admin's own organisation otherwise."""

from __future__ import annotations

from app.api.base_v1.schema.pinned_nodes import PinnedNodeCreate
from app.api.base_v1.schema.portal.user import PortalUser
from app.db.sql.organizations import OrganizationDB
from app.services.ai.connection_scope import ConnectionScope
from app.services.ai.fleet_schemas import OwnerOrgUnknown, ScopeNotAllowed


class ConnectionOwnership:
    """Resolves a new connection's owner from its requested scope and who is adding it."""

    def __init__(self, *, orgs: OrganizationDB | None = None) -> None:
        self._orgs = orgs or OrganizationDB()

    async def owner_for(self, node: PinnedNodeCreate, *, by: PortalUser) -> str | None:
        """The owning organisation's id, or None for a shared connection.

        A super admin adds a shared connection unless they ask for an
        organisation's (theirs, or the one they name); an organisation admin
        adds only to their own organisation.
        """
        if by.is_super_admin:
            return await self._for_super_admin(node, by=by)
        if node.scope is ConnectionScope.SHARED:
            raise ScopeNotAllowed('Only a super admin can add a shared connection: it serves every organisation')
        if node.org_id and node.org_id != by.org_id:
            raise ScopeNotAllowed('An organisation admin adds connections to their own organisation only')
        return by.org_id

    async def _for_super_admin(self, node: PinnedNodeCreate, *, by: PortalUser) -> str | None:
        if node.scope is not ConnectionScope.ORGANIZATION:
            if node.org_id:
                raise ScopeNotAllowed('A shared connection has no owning organisation: leave org_id out')
            return None
        owner = node.org_id or by.org_id
        if await self._orgs.get_by_id(owner) is None:
            raise OwnerOrgUnknown(owner)
        return owner
