"""Checking the organisations a super admin chose for an extension or a shared connection."""

from __future__ import annotations

from app.db.sql.organizations import OrganizationDB
from app.services.portal.availability_errors import UnknownOrganisations


class ChosenOrganisationCheck:
    """Every chosen organisation must exist."""

    def __init__(self, *, orgs: OrganizationDB | None = None) -> None:
        self._orgs = orgs or OrganizationDB()

    async def checked(self, org_ids: list[str]) -> set[str]:
        """The ids as a set; raises `UnknownOrganisations` naming the ones that do not exist."""
        chosen = set(org_ids)
        unknown = sorted([org_id for org_id in chosen if await self._orgs.get_by_id(org_id) is None])
        if unknown:
            raise UnknownOrganisations(unknown)
        return chosen
