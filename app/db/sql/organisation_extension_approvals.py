"""Storing each organisation's approval of an extension. See `app.db.sql.models.organisation_extension_approval`."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.organisation_extension_approval import (
    ORG_APPROVED,
    ORG_REVOKED,
    OrganisationExtensionApproval,
)
from app.db.sql.models.registered_client import APPROVED, RegisteredClient, SERVICE
from app.db.sql.schemas.organisation_extension_approval import OrganisationApprovalCount
from app.utils.singleton import SingletonMeta


class OrganisationExtensionApprovalDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    """Rows are kept on revocation, so a service the organisation once let in is still told to erase."""

    async def of(self, org_id: str) -> list[OrganisationExtensionApproval]:
        """Every decision this organisation made, approved or revoked."""
        async with self.session_scope() as session:
            result = await session.execute(
                select(OrganisationExtensionApproval).where(OrganisationExtensionApproval.org_id == org_id)
            )
            return list(result.scalars().all())

    async def allows(self, org_id: str, client_id: str) -> bool:
        """The service is approved for the server and by this organisation."""
        async with self.session_scope() as session:
            result = await session.execute(
                select(OrganisationExtensionApproval.client_id)
                .join(RegisteredClient, RegisteredClient.client_id == OrganisationExtensionApproval.client_id)
                .where(
                    OrganisationExtensionApproval.org_id == org_id,
                    OrganisationExtensionApproval.client_id == client_id,
                    OrganisationExtensionApproval.state == ORG_APPROVED,
                    RegisteredClient.state == APPROVED,
                    RegisteredClient.kind == SERVICE,
                )
            )
            return result.first() is not None

    async def approved_client_ids(self, org_id: str) -> set[str]:
        """The services this organisation approved that the server still approves."""
        async with self.session_scope() as session:
            result = await session.execute(
                select(OrganisationExtensionApproval.client_id)
                .join(RegisteredClient, RegisteredClient.client_id == OrganisationExtensionApproval.client_id)
                .where(
                    OrganisationExtensionApproval.org_id == org_id,
                    OrganisationExtensionApproval.state == ORG_APPROVED,
                    RegisteredClient.state == APPROVED,
                )
            )
            return {str(client_id) for client_id in result.scalars().all()}

    async def ever_approved_client_ids(self, org_id: str) -> set[str]:
        """Every service this organisation approved at some time, whatever it decided since."""
        async with self.session_scope() as session:
            result = await session.execute(
                select(OrganisationExtensionApproval.client_id).where(OrganisationExtensionApproval.org_id == org_id)
            )
            return {str(client_id) for client_id in result.scalars().all()}

    async def approving_org_ids(self, client_id: str) -> set[str]:
        """Every organisation that approves this service now."""
        async with self.session_scope() as session:
            result = await session.execute(
                select(OrganisationExtensionApproval.org_id).where(
                    OrganisationExtensionApproval.client_id == client_id,
                    OrganisationExtensionApproval.state == ORG_APPROVED,
                )
            )
            return {str(org_id) for org_id in result.scalars().all()}

    async def counts(self) -> list[OrganisationApprovalCount]:
        """Per service, how many organisations approve it now."""
        async with self.session_scope() as session:
            result = await session.execute(
                select(OrganisationExtensionApproval.client_id, func.count())
                .where(OrganisationExtensionApproval.state == ORG_APPROVED)
                .group_by(OrganisationExtensionApproval.client_id)
            )
            return [
                OrganisationApprovalCount(client_id=str(client_id), organisations=int(count))
                for client_id, count in result.all()
            ]

    async def approve(self, org_id: str, client_id: str, *, by_user_id: str | None) -> None:
        """Approve, or approve again after a revocation."""
        now = datetime.now(timezone.utc)
        decided = {'state': ORG_APPROVED, 'decided_at': now, 'decided_by_user_id': by_user_id}
        async with self.session_scope() as session:
            await session.execute(
                insert(OrganisationExtensionApproval)
                .values(org_id=org_id, client_id=client_id, **decided)
                .on_conflict_do_update(index_elements=['org_id', 'client_id'], set_=decided)
            )

    async def revoke(self, org_id: str, client_id: str, *, by_user_id: str | None) -> bool:
        """Take the approval back; False when the organisation never approved it, and nothing is written."""
        async with self.session_scope() as session:
            row = await session.get(OrganisationExtensionApproval, (org_id, client_id))
            if row is None:
                return False
            row.state = ORG_REVOKED
            row.decided_at = datetime.now(timezone.utc)
            row.decided_by_user_id = by_user_id
            return True
