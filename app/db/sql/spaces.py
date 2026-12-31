"""An app's spaces, in the organisation's own database; the limits on them, on the shared plane.

`app_spaces` also holds people's own spaces (§17.6), which `PersonSpacesDB`
reads and writes. Everything here is about an app's: a person's space is
never returned, counted or listed by `SpacesDB`.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import datetime, timezone
from typing import ClassVar

from sqlalchemy import delete, func, select, text

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.bind_chunks import CHUNK, chunks
from app.db.sql.models.app_space import AppSpace
from app.db.sql.models.named_secret import SPACE_SCOPE
from app.db.sql.models.space_limits import OrgSpaceQuota, PlatformSpaceCaps
from app.db.sql.secret_levels import SecretLevelsDB
from app.db.sql.tenancy import TenantData
from app.utils.singleton import SingletonMeta

#: Serialises declaring spaces within one organisation's database, so two
#: at once cannot both pass the count.
SPACES_LOCK = 0x5350414345

#: An app's space, not a person's.
_AN_APPS = AppSpace.owner_user_id.is_(None)


class SpaceLimitReached(Exception):
    """Declaring one more would pass a limit; the message says which."""


class SpacesDB(TenantData):
    #: Spaces of one app read at a time.
    PAGE: ClassVar[int] = CHUNK

    async def get(self, org_id: str, space_id: str) -> AppSpace | None:
        """The app's space by this id; None for none, or for a person's."""
        async with self.session_scope(org_id) as session:
            found = await session.get(AppSpace, space_id)
            return found if found is not None and found.owner_kind == 'app' else None

    async def by_external(self, org_id: str, app_id: str, external_id: str) -> AppSpace | None:
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                select(AppSpace).where(AppSpace.app_id == app_id, AppSpace.external_id == external_id)
            )
            return rows.scalars().first()

    async def declare(
        self, org_id: str, space: AppSpace, *, per_app: int | None, per_org: int | None
    ) -> tuple[AppSpace, bool]:
        """The app's space by this external id: the one there, or *space*, new. True when new.

        Counted and inserted under a lock on this organisation's database,
        so the limits hold when declarations race.
        """
        async with self.session_scope(org_id) as session:
            await session.execute(text('SELECT pg_advisory_xact_lock(:k)'), {'k': SPACES_LOCK})
            found = (
                (
                    await session.execute(
                        select(AppSpace).where(
                            AppSpace.app_id == space.app_id, AppSpace.external_id == space.external_id
                        )
                    )
                )
                .scalars()
                .first()
            )
            if found is not None:
                return found, False
            if per_app is not None:
                count = await session.scalar(
                    select(func.count()).select_from(AppSpace).where(AppSpace.app_id == space.app_id)
                )
                if int(count or 0) >= per_app:
                    raise SpaceLimitReached(f'This app may have at most {per_app} spaces')
            if per_org is not None:
                count = await session.scalar(select(func.count()).select_from(AppSpace).where(_AN_APPS))
                if int(count or 0) >= per_org:
                    raise SpaceLimitReached(f'This organisation may have at most {per_org} spaces')
            session.add(space)
            await session.flush()
            return space, True

    async def page(self, org_id: str, app_id: str, *, after: str | None, limit: int) -> list[AppSpace]:
        query = select(AppSpace).where(AppSpace.app_id == app_id)
        if after is not None:
            query = query.where(AppSpace.external_id > after)
        async with self.session_scope(org_id) as session:
            rows = await session.execute(query.order_by(AppSpace.external_id).limit(limit))
            return list(rows.scalars().all())

    async def remove(self, org_id: str, space_ids: list[str]) -> None:
        """Delete the spaces, and their secrets with them — an app's or a person's."""
        async with self.session_scope(org_id) as session:
            for part in chunks(space_ids):
                for statement in SecretLevelsDB.forgetting(SPACE_SCOPE, part):
                    await session.execute(statement)
                await session.execute(delete(AppSpace).where(AppSpace.id.in_(part)))

    async def count(self, org_id: str) -> int:
        """How many spaces the organisation's apps have; people's own are not counted against these limits."""
        async with self.session_scope(org_id) as session:
            return int(await session.scalar(select(func.count()).select_from(AppSpace).where(_AN_APPS)) or 0)

    async def apps_of(self, org_id: str, space_ids: list[str] | None) -> dict[str, str]:
        """Each of these spaces (every one, for None) that exists, with its app."""
        found: dict[str, str] = {}
        async with self.session_scope(org_id) as session:
            if space_ids is None:
                rows = await session.execute(select(AppSpace.id, AppSpace.app_id).where(_AN_APPS))
                return {str(space_id): str(app_id) for space_id, app_id in rows.all()}
            for part in chunks(space_ids):
                rows = await session.execute(
                    select(AppSpace.id, AppSpace.app_id).where(AppSpace.id.in_(part), _AN_APPS)
                )
                found.update({str(space_id): str(app_id) for space_id, app_id in rows.all()})
        return found

    async def of_app(self, org_id: str, app_id: str) -> AsyncIterator[list[str]]:
        """Every space of one app, by id, `PAGE` at a time: an app may have any number of them."""
        after = ''
        while True:
            async with self.session_scope(org_id) as session:
                rows = await session.execute(
                    select(AppSpace.id)
                    .where(AppSpace.app_id == app_id, AppSpace.id > after)
                    .order_by(AppSpace.id)
                    .limit(self.PAGE)
                )
                page = [str(space_id) for space_id in rows.scalars().all()]
            if page:
                yield page
            if len(page) < self.PAGE:
                return
            after = page[-1]


class SpaceLimitsDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    async def caps(self) -> PlatformSpaceCaps | None:
        async with self.session_scope() as session:
            return await session.get(PlatformSpaceCaps, 1)

    async def put_caps(self, caps: PlatformSpaceCaps) -> None:
        async with self.session_scope() as session:
            caps.id = 1
            caps.updated_at = datetime.now(timezone.utc)
            await session.merge(caps)

    async def quota(self, org_id: str) -> OrgSpaceQuota | None:
        async with self.session_scope() as session:
            return await session.get(OrgSpaceQuota, org_id)

    async def put_quota(self, quota: OrgSpaceQuota) -> None:
        async with self.session_scope() as session:
            quota.updated_at = datetime.now(timezone.utc)
            await session.merge(quota)
