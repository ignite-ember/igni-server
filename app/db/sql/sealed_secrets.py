"""Sealed secrets, in the organisation's own database. Values arrive here already encrypted.

Nothing here returns a value but `stored`, which hands them on still
encrypted to be kept under another scope.
"""

from __future__ import annotations

from datetime import datetime, timezone
import uuid

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import defer

from app.db.sql.models.named_secret import NamedSecret
from app.db.sql.models.sealed_secret import SealedSecret
from app.db.sql.schemas.secret_scope import SecretScope
from app.db.sql.schemas.stored_secret import StoredSealedSecret
from app.db.sql.secret_levels import SecretLevelsDB
from app.db.sql.tenancy import TenantData


class SealedSecretsDB(TenantData):
    async def of_scope(self, org_id: str, scope: SecretScope) -> list[SealedSecret]:
        """The level's, by name, their values not read."""
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                select(SealedSecret)
                .options(defer(SealedSecret.value, raiseload=True))
                .where(SealedSecret.scope == scope.scope, SealedSecret.scope_id == scope.scope_id)
                .order_by(SealedSecret.name)
            )
            return list(rows.scalars().all())

    async def get(self, org_id: str, scope: SecretScope, name: str) -> SealedSecret | None:
        """One of the level's, its value not read."""
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                select(SealedSecret)
                .options(defer(SealedSecret.value, raiseload=True))
                .where(
                    SealedSecret.scope == scope.scope,
                    SealedSecret.scope_id == scope.scope_id,
                    SealedSecret.name == name,
                )
            )
            return rows.scalars().first()

    async def put(
        self, org_id: str, scope: SecretScope, secret: StoredSealedSecret, *, by_user_id: str | None
    ) -> tuple[SealedSecret, bool]:
        """The secret stored, replacing one of the same name in the level; True when it is new.

        `SecretKindTaken` when the level has a normal secret of the name.
        """
        now = datetime.now(timezone.utc)
        new_id = str(uuid.uuid4())
        written = {
            'value': secret.ciphertext.get_secret_value(),
            'services': secret.services,
            'addresses': [address.model_dump(mode='json') for address in secret.addresses],
            'kind': secret.kind,
            'updated_by': by_user_id,
            'updated_at': now,
        }
        statement = (
            insert(SealedSecret)
            .values(id=new_id, scope=scope.scope, scope_id=scope.scope_id, name=secret.name, **written)
            .on_conflict_do_update(constraint='uq_sealed_secrets_scope_name', set_=written)
            .returning(SealedSecret)
        )
        async with self.session_scope(org_id) as session:
            await SecretLevelsDB.claim(session, scope, secret.name, other=NamedSecret)
            row = (await session.execute(statement)).scalar_one()
            return row, row.id == new_id

    async def stored(self, org_id: str, scope: SecretScope) -> list[StoredSealedSecret]:
        """The level's as they are stored, still encrypted, to keep under another scope."""
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                select(SealedSecret)
                .where(SealedSecret.scope == scope.scope, SealedSecret.scope_id == scope.scope_id)
                .order_by(SealedSecret.name)
            )
            return [StoredSealedSecret.of(row) for row in rows.scalars().all()]

    async def remove(self, org_id: str, scope: SecretScope, name: str) -> bool:
        """Delete it, and its lock; False when there was none."""
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                delete(SealedSecret)
                .where(
                    SealedSecret.scope == scope.scope,
                    SealedSecret.scope_id == scope.scope_id,
                    SealedSecret.name == name,
                )
                .returning(SealedSecret.id)
            )
            if result.first() is None:
                return False
            await SecretLevelsDB.unlocked(session, scope, name)
            return True
