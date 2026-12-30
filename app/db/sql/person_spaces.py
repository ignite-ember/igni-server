"""People's own spaces, in the organisation's own database (`docs/service-identity.md` §17.6).

A person's spaces are rows of `app_spaces` with `owner_user_id` set. Their
default space — the VM they always had — is one of them, made the first
time their spaces are read. Making, renaming and repicking run under the
same lock as declaring an app's space, so two at once cannot both pass the
person's limit or take the same name.
"""

from __future__ import annotations

from datetime import datetime, timezone
import uuid

from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.sql.bind_chunks import chunks
from app.db.sql.models.app_space import AppSpace
from app.db.sql.spaces import SPACES_LOCK
from app.db.sql.tenancy import TenantData

#: What a person's default space is called until they rename it.
DEFAULT_SPACE_NAME = 'Default'


class PersonSpaceLimitReached(Exception):
    """One more would pass the person's `max_spaces`."""


class PersonSpaceNameTaken(Exception):
    """The person already has a space by that name, whatever its case."""


class PersonSpacesDB(TenantData):
    async def listed(self, org_id: str, user_id: str) -> list[AppSpace]:
        """The person's spaces, their default one first (made now if they have none), then oldest first."""
        async with self.session_scope(org_id) as session:
            await self._ensure_default(session, user_id)
            return await self._of(session, user_id)

    async def get(self, org_id: str, user_id: str, space_id: str) -> AppSpace | None:
        """The person's own space by this id; None for none, or for somebody else's."""
        async with self.session_scope(org_id) as session:
            found = await session.get(AppSpace, space_id)
            return found if found is not None and found.owner_user_id == user_id else None

    async def count(self, org_id: str, user_id: str) -> int:
        """How many spaces the person keeps, their default one counted whether or not it was made yet."""
        async with self.session_scope(org_id) as session:
            return await self._count(session, user_id)

    async def create(self, org_id: str, user_id: str, *, name: str, profile_id: str, max_spaces: int) -> AppSpace:
        """A further space for the person. `PersonSpaceLimitReached` at their limit; `PersonSpaceNameTaken`."""
        async with self.session_scope(org_id) as session:
            await session.execute(text('SELECT pg_advisory_xact_lock(:k)'), {'k': SPACES_LOCK})
            await self._ensure_default(session, user_id)
            if await self._count(session, user_id) >= max_spaces:
                raise PersonSpaceLimitReached()
            await self._name_free(session, user_id, name, but=None)
            space = AppSpace(id=str(uuid.uuid4()), owner_user_id=user_id, name=name, vm_profile_id=profile_id)
            session.add(space)
            await self._flush(session)
            return space

    async def change(
        self, org_id: str, user_id: str, space_id: str, *, name: str | None, profile_id: str | None
    ) -> AppSpace | None:
        """Rename the person's space, repick its profile, or both; None for no such space of theirs."""
        async with self.session_scope(org_id) as session:
            await session.execute(text('SELECT pg_advisory_xact_lock(:k)'), {'k': SPACES_LOCK})
            space = await session.get(AppSpace, space_id, with_for_update=True)
            if space is None or space.owner_user_id != user_id:
                return None
            if name is not None and name != space.name:
                await self._name_free(session, user_id, name, but=space.id)
                space.name = name
            if profile_id is not None:
                space.vm_profile_id = profile_id
            await self._flush(session)
            return space

    @staticmethod
    async def _flush(session: AsyncSession) -> None:
        """Write, with the name taken as a refusal and not a 500.

        Making and renaming run under `SPACES_LOCK` after `_name_free`, so
        the unique name index should never be what refuses; should a write
        outside the lock ever race one, it is still the person's 409.
        """
        try:
            await session.flush()
        except IntegrityError as exc:
            raise PersonSpaceNameTaken() from exc

    async def further(self, org_id: str, space_ids: list[str] | None) -> list[AppSpace]:
        """Each of these (every one, for None) that is a person's further space — the feed's producers.

        A default space is not among them: its producer is the person.
        """
        query = select(AppSpace).where(AppSpace.owner_user_id.is_not(None), ~AppSpace.is_default)
        async with self.session_scope(org_id) as session:
            if space_ids is None:
                return list((await session.execute(query)).scalars().all())
            found: list[AppSpace] = []
            for part in chunks(space_ids):
                found += (await session.execute(query.where(AppSpace.id.in_(part)))).scalars().all()
            return found

    async def further_of(self, org_id: str, user_ids: list[str]) -> list[str]:
        """The further spaces of these people."""
        found: list[str] = []
        async with self.session_scope(org_id) as session:
            for part in chunks(user_ids):
                rows = await session.execute(
                    select(AppSpace.id).where(AppSpace.owner_user_id.in_(part), ~AppSpace.is_default)
                )
                found += [str(space_id) for space_id in rows.scalars().all()]
        return found

    async def by_id(self, org_id: str, space_id: str) -> AppSpace | None:
        """A person's space by this id, whoever's; None for none, or for an app's."""
        async with self.session_scope(org_id) as session:
            found = await session.get(AppSpace, space_id)
            return found if found is not None and found.owner_kind == 'person' else None

    async def of_person(self, org_id: str, user_id: str) -> list[str]:
        """Every space of the person's in the organisation, their default one included."""
        async with self.session_scope(org_id) as session:
            rows = await session.execute(select(AppSpace.id).where(AppSpace.owner_user_id == user_id))
            return [str(space_id) for space_id in rows.scalars().all()]

    @staticmethod
    async def _of(session: AsyncSession, user_id: str) -> list[AppSpace]:
        rows = await session.execute(
            select(AppSpace)
            .where(AppSpace.owner_user_id == user_id)
            .order_by(AppSpace.is_default.desc(), AppSpace.created_at, AppSpace.id)
        )
        return list(rows.scalars().all())

    @staticmethod
    async def _count(session: AsyncSession, user_id: str) -> int:
        made = await session.scalar(
            select(func.count()).select_from(AppSpace).where(AppSpace.owner_user_id == user_id, ~AppSpace.is_default)
        )
        return 1 + int(made or 0)

    @staticmethod
    async def _ensure_default(session: AsyncSession, user_id: str) -> None:
        """The person's default space, made if missing; a race leaves exactly one."""
        await session.execute(
            insert(AppSpace).values(
                id=str(uuid.uuid4()),
                owner_user_id=user_id,
                name=DEFAULT_SPACE_NAME,
                is_default=True,
                created_at=datetime.now(timezone.utc),
            )
            # Either index may catch the race first: one default a person, or one
            # space of a name. Naming one index would raise on the other.
            .on_conflict_do_nothing()
        )

    @staticmethod
    async def _name_free(session: AsyncSession, user_id: str, name: str, *, but: str | None) -> None:
        query = select(AppSpace.id).where(AppSpace.owner_user_id == user_id, func.lower(AppSpace.name) == name.lower())
        if but is not None:
            query = query.where(AppSpace.id != but)
        if (await session.execute(query.limit(1))).first() is not None:
            raise PersonSpaceNameTaken()
