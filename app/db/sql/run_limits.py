"""The limits on an agent's turn, on the shared plane."""

from __future__ import annotations

from datetime import datetime, timezone

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.run_limits import OrgRunQuota, PlatformRunCaps
from app.utils.singleton import SingletonMeta


class RunLimitsDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    async def caps(self) -> PlatformRunCaps | None:
        async with self.session_scope() as session:
            return await session.get(PlatformRunCaps, 1)

    async def put_caps(self, caps: PlatformRunCaps) -> None:
        async with self.session_scope() as session:
            caps.id = 1
            caps.updated_at = datetime.now(timezone.utc)
            await session.merge(caps)

    async def quota(self, org_id: str) -> OrgRunQuota | None:
        async with self.session_scope() as session:
            return await session.get(OrgRunQuota, org_id)

    async def put_quota(self, quota: OrgRunQuota) -> None:
        async with self.session_scope() as session:
            quota.updated_at = datetime.now(timezone.utc)
            await session.merge(quota)
