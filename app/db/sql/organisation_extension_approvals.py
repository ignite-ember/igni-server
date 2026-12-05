"""Storing each organisation's approval of an extension, in its own database. See its model.

A question across organisations — who approves a service, how many do —
reads every active organisation's database. One sweep answers all of them
for *ttl* seconds; a decision made in this process clears it at once, and
other workers see it within *ttl*. The per-request gate never reads the
sweep: it asks the one organisation's database (`approves`).
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
import time

from cachetools import TTLCache
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert

from app.db.sql.models.organisation_extension_approval import (
    ORG_APPROVED,
    ORG_REVOKED,
    OrganisationExtensionApproval,
)
from app.db.sql.schemas.organisation_extension_approval import OrganisationApprovalCount
from app.db.sql.schemas.organisation_services import OrganisationServices
from app.db.sql.schemas.tenancy import OrganisationDetached
from app.db.sql.tenancy import TenantData, TenantSessions
from app.db.sql.tenant_registry import TenantRegistryDB

_SWEEP = 'sweep'


class OrganisationExtensionApprovalDB(TenantData):
    """Each organisation's decisions; whether the server still approves the service is the gate's to add."""

    def __init__(
        self,
        *,
        sessions: TenantSessions | None = None,
        tenants: TenantRegistryDB | None = None,
        ttl: float = 30,
        timer: Callable[[], float] = time.monotonic,
    ) -> None:
        super().__init__(sessions=sessions)
        self._tenants = tenants or TenantRegistryDB()
        self._swept: TTLCache[str, tuple[OrganisationServices, ...]] = TTLCache(maxsize=1, ttl=ttl, timer=timer)

    async def of(self, org_id: str) -> list[OrganisationExtensionApproval]:
        """Every decision this organisation made, approved or revoked."""
        async with self.session_scope(org_id) as session:
            return list((await session.execute(select(OrganisationExtensionApproval))).scalars().all())

    async def approves(self, org_id: str, client_id: str) -> bool:
        """This organisation approves the service now."""
        async with self.session_scope(org_id) as session:
            row = await session.get(OrganisationExtensionApproval, client_id)
            return row is not None and row.state == ORG_APPROVED

    async def approved_client_ids(self, org_id: str) -> set[str]:
        """The services this organisation approves now."""
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                select(OrganisationExtensionApproval.client_id).where(
                    OrganisationExtensionApproval.state == ORG_APPROVED
                )
            )
            return {str(client_id) for client_id in result.scalars().all()}

    async def ever_approved_client_ids(self, org_id: str) -> set[str]:
        """Every service this organisation approved at some time, whatever it decided since."""
        async with self.session_scope(org_id) as session:
            result = await session.execute(select(OrganisationExtensionApproval.client_id))
            return {str(client_id) for client_id in result.scalars().all()}

    async def ever_approved_by(self, org_ids: list[str]) -> list[OrganisationServices]:
        """For each of these organisations, every service it ever approved; a deleted one has none to read."""
        found = []
        for org_id in org_ids:
            try:
                found.append(
                    OrganisationServices(
                        org_id=org_id, client_ids=frozenset(await self.ever_approved_client_ids(org_id))
                    )
                )
            except OrganisationDetached:
                continue
        return found

    async def approve(self, org_id: str, client_id: str, *, by_user_id: str | None) -> None:
        """Approve, or approve again after a revocation."""
        decided = {'state': ORG_APPROVED, 'decided_at': datetime.now(timezone.utc), 'decided_by_user_id': by_user_id}
        async with self.session_scope(org_id) as session:
            await session.execute(
                insert(OrganisationExtensionApproval)
                .values(client_id=client_id, **decided)
                .on_conflict_do_update(index_elements=['client_id'], set_=decided)
            )
        self.invalidate()

    async def revoke(self, org_id: str, client_id: str, *, by_user_id: str | None) -> bool:
        """Take the approval back; False when the organisation never approved it, and nothing is written."""
        async with self.session_scope(org_id) as session:
            row = await session.get(OrganisationExtensionApproval, client_id)
            if row is None:
                return False
            row.state = ORG_REVOKED
            row.decided_at = datetime.now(timezone.utc)
            row.decided_by_user_id = by_user_id
        self.invalidate()
        return True

    async def forget_decider(self, org_id: str, *, user_id: str) -> None:
        """A person's account is gone: their decisions stay, their name on them is cleared."""
        async with self.session_scope(org_id) as session:
            await session.execute(
                update(OrganisationExtensionApproval)
                .where(OrganisationExtensionApproval.decided_by_user_id == user_id)
                .values(decided_by_user_id=None)
            )

    # ------------------------------------------------------------------
    # Across every organisation: one cached sweep
    # ------------------------------------------------------------------

    async def approving_org_ids(self, client_id: str) -> set[str]:
        """Every active organisation that approves this service now."""
        return {entry.org_id for entry in await self._sweep() if client_id in entry.client_ids}

    async def counts(self) -> list[OrganisationApprovalCount]:
        """Per service, how many active organisations approve it now."""
        swept = await self._sweep()
        return [
            OrganisationApprovalCount(
                client_id=client_id, organisations=sum(1 for entry in swept if client_id in entry.client_ids)
            )
            for client_id in sorted({client_id for entry in swept for client_id in entry.client_ids})
        ]

    def invalidate(self) -> None:
        """Forget the sweep, so the next question across organisations reads them all again."""
        self._swept.pop(_SWEEP, None)

    async def _sweep(self) -> tuple[OrganisationServices, ...]:
        swept = self._swept.get(_SWEEP)
        if swept is None:
            entries = []
            for org_id in await self._tenants.active_org_ids():
                try:
                    approved = await self.approved_client_ids(org_id)
                except OrganisationDetached:
                    continue
                if approved:
                    entries.append(OrganisationServices(org_id=org_id, client_ids=frozenset(approved)))
            swept = tuple(entries)
            self._swept[_SWEEP] = swept
        return swept
