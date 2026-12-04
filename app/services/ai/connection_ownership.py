"""Which organisation a connection being added belongs to: the one acting in, or one a super admin names."""

from __future__ import annotations

from app.api.base_v1.schema.pinned_nodes import PinnedNodeCreate
from app.api.base_v1.schema.portal.user import PortalUser
from app.db.sql.organizations import OrganizationDB
from app.services.ai.fleet_schemas import OwnerOrgUnknown, ScopeNotAllowed


class ConnectionOwnership:
    """Resolves which organisation a new connection belongs to: every connection belongs to one."""

    def __init__(self, *, orgs: OrganizationDB | None = None) -> None:
        self._orgs = orgs or OrganizationDB()

    async def owner_for(self, node: PinnedNodeCreate, *, by: PortalUser) -> str:
        """The owning organisation's id: the one acting in, or for a super admin the one named.

        Raises `ScopeNotAllowed` for an organisation admin naming another
        organisation, or anyone acting in none, and `OwnerOrgUnknown` for a
        super admin naming one that does not exist.
        """
        if not by.is_super_admin:
            if node.org_id and node.org_id != by.org_id:
                raise ScopeNotAllowed('An organisation admin adds connections to their own organisation only')
            if not by.org_id:
                raise ScopeNotAllowed('A connection belongs to an organisation: act in one to add it')
            return by.org_id
        owner = node.org_id or by.org_id
        if not owner:
            raise ScopeNotAllowed('A connection belongs to an organisation: name one, or act in one, to add it')
        if await self._orgs.get_by_id(owner) is None:
            raise OwnerOrgUnknown(owner)
        return owner
