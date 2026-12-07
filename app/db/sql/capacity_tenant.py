"""An organisation's own running limits: each app's and each profile's, in its database."""

from __future__ import annotations

from sqlalchemy import or_, select, update

from app.db.sql.models.org_app import OrgApp
from app.db.sql.models.vm_profile import VmProfile
from app.db.sql.schemas.capacity import StoredAppLimit, StoredProfileLimit
from app.db.sql.tenancy import TenantData


class TenantCapacityDB(TenantData):
    async def app(self, org_id: str, app_id: str) -> StoredAppLimit | None:
        async with self.session_scope(org_id) as session:
            row = await session.get(OrgApp, app_id)
        return StoredAppLimit(app_id=row.app_id, max_running=row.max_running, priority=row.priority) if row else None

    async def set_app(self, org_id: str, limit: StoredAppLimit) -> bool:
        """Store the app's limit and priority; false when there is no such app."""
        async with self.session_scope(org_id) as session:
            done = await session.execute(
                update(OrgApp)
                .where(OrgApp.app_id == limit.app_id)
                .values(max_running=limit.max_running, priority=limit.priority)
            )
        return bool(done.rowcount)  # type: ignore[attr-defined]

    async def profile(self, org_id: str, profile_id: str) -> StoredProfileLimit | None:
        async with self.session_scope(org_id) as session:
            row = await session.get(VmProfile, profile_id)
        return StoredProfileLimit(profile_id=row.id, max_running=row.max_running) if row else None

    async def set_profile(self, org_id: str, limit: StoredProfileLimit) -> bool:
        """Store the profile's limit alone, never its settings or editor; false when there is no such profile."""
        async with self.session_scope(org_id) as session:
            done = await session.execute(
                update(VmProfile).where(VmProfile.id == limit.profile_id).values(max_running=limit.max_running)
            )
        return bool(done.rowcount)  # type: ignore[attr-defined]

    async def app_limits(self, org_id: str) -> list[StoredAppLimit]:
        """The apps with a limit or a priority of their own, by id."""
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                select(OrgApp.app_id, OrgApp.max_running, OrgApp.priority)
                .where(or_(OrgApp.max_running.is_not(None), OrgApp.priority.is_not(None)))
                .order_by(OrgApp.app_id)
            )
            return [StoredAppLimit(app_id=a, max_running=m, priority=p) for a, m, p in rows.all()]

    async def profile_limits(self, org_id: str) -> list[StoredProfileLimit]:
        """The profiles with a limit of their own, by id."""
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                select(VmProfile.id, VmProfile.max_running)
                .where(VmProfile.max_running.is_not(None))
                .order_by(VmProfile.id)
            )
            return [StoredProfileLimit(profile_id=p, max_running=m) for p, m in rows.all()]
