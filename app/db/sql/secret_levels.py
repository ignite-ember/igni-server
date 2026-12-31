"""What the tables of secrets share: one name is one kind per level, and all of a level goes at once.

Also the rules an admin sets on a level for those below it: locks, and
sealed secrets only.
"""

from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy import and_, cast, ColumnElement, Delete, delete, func, literal, or_, select, Text, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.sql.models.named_secret import NamedSecret, SecretScopeKind
from app.db.sql.models.sealed_secret import SealedOnlyLevel, SealedSecret, SecretLock
from app.db.sql.schemas.secret_entry import SecretEntry
from app.db.sql.schemas.secret_scope import SecretScope
from app.db.sql.tenancy import TenantData

#: The tables whose rows belong to a level.
_OF_A_LEVEL = (NamedSecret, SealedSecret, SecretLock, SealedOnlyLevel)


class SecretKindTaken(Exception):
    """The level has a secret of the other kind by this name."""


class SecretLevelsDB(TenantData):
    @staticmethod
    def forgetting(scope: SecretScopeKind, scope_ids: Sequence[str]) -> list[Delete]:
        """The statements deleting everything of these levels, for the session that deletes what they are."""
        return [delete(table).where(table.scope == scope, table.scope_id.in_(scope_ids)) for table in _OF_A_LEVEL]

    @staticmethod
    async def claim(
        session: AsyncSession, scope: SecretScope, name: str, *, other: type[NamedSecret] | type[SealedSecret]
    ) -> None:
        """Hold *name* in the level until the transaction ends; `SecretKindTaken` when *other* has it."""
        key = f'secret:{scope.scope}:{scope.scope_id}:{name}'
        await session.execute(text('SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))'), {'key': key})
        found = await session.scalar(
            select(other.id).where(other.scope == scope.scope, other.scope_id == scope.scope_id, other.name == name)
        )
        if found is not None:
            raise SecretKindTaken()

    @staticmethod
    async def unlocked(session: AsyncSession, scope: SecretScope, name: str) -> None:
        """The secret goes: so does its lock."""
        await session.execute(
            delete(SecretLock).where(
                SecretLock.scope == scope.scope, SecretLock.scope_id == scope.scope_id, SecretLock.name == name
            )
        )

    @staticmethod
    def at(
        table: type[NamedSecret] | type[SealedSecret] | type[SecretLock] | type[SealedOnlyLevel],
        scopes: Sequence[SecretScope],
    ) -> ColumnElement[bool]:
        """The rows of any of these levels."""
        return or_(*(and_(table.scope == scope.scope, table.scope_id == scope.scope_id) for scope in scopes))

    async def forget(self, org_id: str, scope: SecretScope) -> None:
        async with self.session_scope(org_id) as session:
            for statement in self.forgetting(scope.scope, [scope.scope_id]):
                await session.execute(statement)

    async def entries(self, org_id: str, scopes: Sequence[SecretScope]) -> list[SecretEntry]:
        """Every secret of these levels, of both kinds, without a value."""
        if not scopes:
            return []
        found: list[SecretEntry] = []
        async with self.session_scope(org_id) as session:
            for table, sealed in ((NamedSecret, False), (SealedSecret, True)):
                rows = await session.execute(
                    select(table.scope, table.scope_id, table.name).where(self.at(table, scopes))
                )
                found += [
                    SecretEntry(scope=SecretScope(scope=scope, scope_id=scope_id), name=name, sealed=sealed)
                    for scope, scope_id, name in rows.all()
                ]
        return found

    async def locks(self, org_id: str, scopes: Sequence[SecretScope]) -> set[tuple[SecretScope, str]]:
        """The names locked at each of these levels."""
        if not scopes:
            return set()
        async with self.session_scope(org_id) as session:
            rows = await session.execute(select(SecretLock).where(self.at(SecretLock, scopes)))
            return {(SecretScope(scope=row.scope, scope_id=row.scope_id), row.name) for row in rows.scalars().all()}

    async def lock(self, org_id: str, scope: SecretScope, name: str, *, locked: bool) -> bool:
        """Lock the level's secret, or unlock it; False when the level has none by this name."""
        async with self.session_scope(org_id) as session:
            for table in (NamedSecret, SealedSecret):
                # Held, so the secret is not deleted between the check and its lock.
                found = await session.scalar(
                    select(table.id).where(self.at(table, [scope]), table.name == name).with_for_update()
                )
                if found is not None:
                    break
            else:
                return False
            if locked:
                await session.execute(
                    insert(SecretLock)
                    .values(scope=scope.scope, scope_id=scope.scope_id, name=name)
                    .on_conflict_do_nothing()
                )
            else:
                await self.unlocked(session, scope, name)
            return True

    async def sealed_only(self, org_id: str, scopes: Sequence[SecretScope]) -> set[SecretScope]:
        """Those of these levels whose new secrets must be sealed."""
        if not scopes:
            return set()
        async with self.session_scope(org_id) as session:
            rows = await session.execute(select(SealedOnlyLevel).where(self.at(SealedOnlyLevel, scopes)))
            return {SecretScope(scope=row.scope, scope_id=row.scope_id) for row in rows.scalars().all()}

    async def set_sealed_only(self, org_id: str, scope: SecretScope, *, sealed_only: bool) -> None:
        async with self.session_scope(org_id) as session:
            if sealed_only:
                await session.execute(
                    insert(SealedOnlyLevel).values(scope=scope.scope, scope_id=scope.scope_id).on_conflict_do_nothing()
                )
            else:
                await session.execute(delete(SealedOnlyLevel).where(self.at(SealedOnlyLevel, [scope])))

    @staticmethod
    async def copy_sealed(
        session: AsyncSession, scope: SecretScopeKind, *, from_id: str, to_id: str, by_user_id: str | None
    ) -> None:
        """Copy a level's sealed secrets as they are stored, with their locks and its sealed-only rule."""
        await session.execute(
            insert(SealedSecret).from_select(
                ['id', 'scope', 'scope_id', 'name', 'value', 'services', 'addresses', 'kind', 'updated_by'],
                select(
                    cast(func.gen_random_uuid(), Text),
                    SealedSecret.scope,
                    literal(to_id),
                    SealedSecret.name,
                    SealedSecret.value,
                    SealedSecret.services,
                    SealedSecret.addresses,
                    SealedSecret.kind,
                    cast(literal(by_user_id), Text),
                ).where(SealedSecret.scope == scope, SealedSecret.scope_id == from_id),
            )
        )
        sealed = select(SealedSecret.name).where(SealedSecret.scope == scope, SealedSecret.scope_id == from_id)
        await session.execute(
            insert(SecretLock).from_select(
                ['scope', 'scope_id', 'name'],
                select(SecretLock.scope, literal(to_id), SecretLock.name).where(
                    SecretLock.scope == scope, SecretLock.scope_id == from_id, SecretLock.name.in_(sealed)
                ),
            )
        )
        await session.execute(
            insert(SealedOnlyLevel).from_select(
                ['scope', 'scope_id'],
                select(SealedOnlyLevel.scope, literal(to_id)).where(
                    SealedOnlyLevel.scope == scope, SealedOnlyLevel.scope_id == from_id
                ),
            )
        )
