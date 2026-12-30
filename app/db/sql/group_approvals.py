"""A group's approval settings: its rules, on the group, and who approves, beside it.

In the organisation's own database, beside its groups (`docs/group-approvals.md`).
`org_groups.approvals` is set whenever any setting is, approvers alone
included, so a group whose column is null has no approvers either and one
read answers for it.
"""

from __future__ import annotations

from datetime import datetime
import uuid

from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.sql.models.org_group import OrgGroup
from app.db.sql.models.org_group_approver import OrgGroupApprover
from app.db.sql.tenancy import TenantData


class StoredGroupApprovals(BaseModel):
    """What a group holds: its rules as stored (JSON; None for no settings), and its approvers' user ids."""

    rules: str | None = None
    approvers: list[str] = Field(default_factory=list)


class GroupApprovalsDB(TenantData):
    """Per-group approval settings, scoped to an organisation."""

    async def of_group(self, org_id: str, group_id: str) -> StoredGroupApprovals | None:
        """The group's settings; None for no such group."""
        async with self.session_scope(org_id) as session:
            found = (
                await session.execute(
                    select(OrgGroup.approvals).where(OrgGroup.org_id == org_id, OrgGroup.id == group_id)
                )
            ).first()
            if found is None:
                return None
            rules = found[0]
            if rules is None:
                return StoredGroupApprovals()
            return StoredGroupApprovals(rules=rules, approvers=await self._approvers(session, group_id=group_id))

    async def replace(
        self,
        org_id: str,
        group_id: str,
        *,
        rules: str | None,
        approvers: list[str],
        by_user_id: str | None,
        at: datetime,
    ) -> StoredGroupApprovals | None:
        """Make the group's settings these, in one transaction; what they were, or None for no such group.

        An approver named before keeps the row, and when they were named.
        """
        async with self.session_scope(org_id) as session:
            group = (
                (
                    await session.execute(
                        select(OrgGroup).where(OrgGroup.org_id == org_id, OrgGroup.id == group_id).with_for_update()
                    )
                )
                .scalars()
                .first()
            )
            if group is None:
                return None
            before = StoredGroupApprovals(
                rules=group.approvals, approvers=await self._approvers(session, group_id=group_id)
            )
            group.approvals = rules
            group.updated_at = at
            await session.execute(
                delete(OrgGroupApprover).where(
                    OrgGroupApprover.group_id == group_id, OrgGroupApprover.user_id.not_in(approvers)
                )
            )
            if approvers:
                await session.execute(
                    insert(OrgGroupApprover)
                    .values(
                        [
                            {
                                'id': str(uuid.uuid4()),
                                'group_id': group_id,
                                'user_id': user_id,
                                'added_by_user_id': by_user_id,
                                'added_at': at,
                            }
                            for user_id in approvers
                        ]
                    )
                    .on_conflict_do_nothing(constraint='uq_org_group_approvers_group_user')
                )
            return before

    # ------------------------------------------------------------------
    # Inside a transaction the caller opened
    # ------------------------------------------------------------------

    async def copy_into(
        self, session: AsyncSession, *, from_group_id: str, to_group_id: str, by_user_id: str | None, at: datetime
    ) -> None:
        """Name for one group the approvers of another, in the caller's transaction."""
        session.add_all(
            OrgGroupApprover(
                id=str(uuid.uuid4()),
                group_id=to_group_id,
                user_id=user_id,
                added_by_user_id=by_user_id,
                added_at=at,
            )
            for user_id in await self._approvers(session, group_id=from_group_id)
        )

    async def forget_approver(self, session: AsyncSession, *, user_id: str) -> None:
        """They decide for no group any more."""
        await session.execute(delete(OrgGroupApprover).where(OrgGroupApprover.user_id == user_id))

    async def forget_adder(self, session: AsyncSession, *, user_id: str) -> None:
        """The approvers they named stay; their name on them is cleared."""
        await session.execute(
            update(OrgGroupApprover).where(OrgGroupApprover.added_by_user_id == user_id).values(added_by_user_id=None)
        )

    @staticmethod
    async def _approvers(session: AsyncSession, *, group_id: str) -> list[str]:
        rows = await session.execute(
            select(OrgGroupApprover.user_id)
            .where(OrgGroupApprover.group_id == group_id)
            .order_by(OrgGroupApprover.user_id)
        )
        return [str(user_id) for user_id in rows.scalars().all()]
