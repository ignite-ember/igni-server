"""The awake allowances on the shared plane: the server's default, each organisation's ceiling and own, and the
months they ran out."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.org_membership import OrgMembership
from app.db.sql.models.org_vm_quota import OrgVmQuota, PlatformAwakeAllowance
from app.db.sql.models.organization import Organization
from app.utils.singleton import SingletonMeta


class AwakeAllowanceDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    async def server_default(self) -> PlatformAwakeAllowance | None:
        async with self.session_scope() as session:
            return await session.get(PlatformAwakeAllowance, 1)

    async def put_server_default(self, seconds: int | None) -> None:
        async with self.session_scope() as session:
            await session.merge(
                PlatformAwakeAllowance(id=1, awake_vm_seconds_per_month=seconds, updated_at=datetime.now(timezone.utc))
            )

    async def put_own(self, org_id: str, seconds: int | None) -> None:
        """The organisation's own allowance, keeping the super admin's ceiling as it is."""
        async with self.session_scope() as session:
            await session.execute(
                insert(OrgVmQuota)
                .values(org_id=org_id, own_awake_vm_seconds_per_month=seconds, updated_at=datetime.now(timezone.utc))
                .on_conflict_do_update(
                    index_elements=[OrgVmQuota.org_id],
                    set_={'own_awake_vm_seconds_per_month': seconds},
                )
            )

    async def mark(self, org_id: str, month: str | None) -> bool:
        """Record the month the allowance ran out (None: it has not); whether that changed anything."""
        async with self.session_scope() as session:
            row = await session.get(OrgVmQuota, org_id, with_for_update=True)
            if row is None:
                if month is None:
                    return False
                session.add(OrgVmQuota(org_id=org_id, exhausted_month=month, updated_at=datetime.now(timezone.utc)))
                return True
            if row.exhausted_month == month:
                return False
            row.exhausted_month = month
            return True

    async def exhausted(self, month: str) -> list[OrgVmQuota]:
        """The organisations whose allowance for `month` is used up."""
        async with self.session_scope() as session:
            found = await session.execute(
                select(OrgVmQuota).where(OrgVmQuota.exhausted_month == month).order_by(OrgVmQuota.org_id)
            )
            return list(found.scalars().all())

    async def admin_ids(self, org_id: str) -> list[str]:
        """The organisation's active admins: who is told when its allowance runs low."""
        async with self.session_scope() as session:
            found = await session.execute(
                select(OrgMembership.user_id).where(
                    OrgMembership.org_id == org_id, OrgMembership.role == 'admin', OrgMembership.status == 'active'
                )
            )
            return [str(user_id) for user_id in found.scalars().all()]

    async def org_ids(self) -> list[str]:
        """Every organisation: the server's default applies to each without a ceiling."""
        async with self.session_scope() as session:
            return [str(org_id) for org_id in (await session.execute(select(Organization.id))).scalars().all()]

    async def org_name(self, org_id: str) -> str | None:
        async with self.session_scope() as session:
            org = await session.get(Organization, org_id)
            return org.display_name if org is not None else None
