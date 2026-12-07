"""The running limits on the shared plane: the server's one row, each organisation's own, and the revision."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.api.base_v1.schema.capacity_limits import CapacityCapsBody, OrgCapacityBody, OrgCapacityOwnBody
from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.capacity_limits import OrgCapacityQuota, PlatformCapacityCaps
from app.utils.singleton import SingletonMeta

#: The revision of a server that has never been written to.
FIRST_REVISION = 1


class CapacityLimitsDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    async def caps(self) -> PlatformCapacityCaps | None:
        async with self.session_scope() as session:
            return await session.get(PlatformCapacityCaps, 1)

    async def put_caps(self, body: CapacityCapsBody, *, by_user_id: str) -> None:
        values = {**body.model_dump(), 'updated_by_user_id': by_user_id, 'updated_at': datetime.now(timezone.utc)}
        async with self.session_scope() as session:
            await session.execute(
                insert(PlatformCapacityCaps)
                .values(id=1, **values)
                .on_conflict_do_update(index_elements=[PlatformCapacityCaps.id], set_=values)
            )

    async def revision(self) -> int:
        async with self.session_scope() as session:
            found = (await session.execute(select(PlatformCapacityCaps.revision))).scalar_one_or_none()
        return int(found) if found is not None else FIRST_REVISION

    async def cache_key(self, revision: int) -> str:
        """The revision with the row's own stamp: a row made again, its revision restarted, is not the same."""
        async with self.session_scope() as session:
            made = (await session.execute(select(PlatformCapacityCaps.updated_at))).scalar_one_or_none()
        return f'{revision}:{made.timestamp() if made is not None else "none"}'

    async def bump(self) -> int:
        """Add one to the revision, making the row when there is none; the new revision."""
        async with self.session_scope() as session:
            found = await session.execute(
                insert(PlatformCapacityCaps)
                .values(id=1, revision=FIRST_REVISION + 1)
                .on_conflict_do_update(
                    index_elements=[PlatformCapacityCaps.id],
                    set_={'revision': PlatformCapacityCaps.revision + 1},
                )
                .returning(PlatformCapacityCaps.revision)
            )
            return int(found.scalar_one())

    async def quota(self, org_id: str) -> OrgCapacityQuota | None:
        async with self.session_scope() as session:
            return await session.get(OrgCapacityQuota, org_id)

    async def quotas(self) -> list[OrgCapacityQuota]:
        """Every organisation's row, by organisation id."""
        async with self.session_scope() as session:
            rows = await session.execute(select(OrgCapacityQuota).order_by(OrgCapacityQuota.org_id))
            return list(rows.scalars().all())

    async def put_quota(self, org_id: str, body: OrgCapacityBody, *, by_user_id: str) -> None:
        """A super admin's values for the organisation; its own limit is kept."""
        await self._upsert(org_id, {**body.model_dump(), 'updated_by_user_id': by_user_id})

    async def put_own(self, org_id: str, body: OrgCapacityOwnBody, *, by_user_id: str) -> None:
        """The organisation's own limit; the super admin's values are kept."""
        await self._upsert(org_id, {**body.model_dump(), 'updated_by_user_id': by_user_id})

    async def _upsert(self, org_id: str, values: dict[str, object]) -> None:
        values = {**values, 'updated_at': datetime.now(timezone.utc)}
        async with self.session_scope() as session:
            await session.execute(
                insert(OrgCapacityQuota)
                .values(org_id=org_id, **values)
                .on_conflict_do_update(index_elements=[OrgCapacityQuota.org_id], set_=values)
            )
