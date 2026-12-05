"""Named secrets, in the organisation's own database. Values arrive here already encrypted."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime, timezone
import uuid

from sqlalchemy import and_, Delete, delete, or_, select
from sqlalchemy.dialects.postgresql import insert

from app.db.sql.models.named_secret import NamedSecret, SecretScopeKind
from app.db.sql.schemas.secret_scope import SecretScope
from app.db.sql.tenancy import TenantData


class NamedSecretsDB(TenantData):
    @staticmethod
    def forgetting(scope: SecretScopeKind, scope_ids: Sequence[str]) -> Delete:
        """The statement deleting every secret of these scopes, for the session that deletes the scopes themselves."""
        return delete(NamedSecret).where(NamedSecret.scope == scope, NamedSecret.scope_id.in_(scope_ids))

    async def of_scope(self, org_id: str, scope: SecretScope) -> list[NamedSecret]:
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                select(NamedSecret)
                .where(NamedSecret.scope == scope.scope, NamedSecret.scope_id == scope.scope_id)
                .order_by(NamedSecret.name)
            )
            return list(rows.scalars().all())

    async def of_scopes(self, org_id: str, scopes: list[SecretScope]) -> list[NamedSecret]:
        """Every secret of any of these scopes, in no particular order."""
        if not scopes:
            return []
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                select(NamedSecret).where(
                    or_(
                        *(
                            and_(NamedSecret.scope == scope.scope, NamedSecret.scope_id == scope.scope_id)
                            for scope in scopes
                        )
                    )
                )
            )
            return list(rows.scalars().all())

    async def put(
        self, org_id: str, scope: SecretScope, name: str, ciphertext: str, *, by_user_id: str | None
    ) -> tuple[NamedSecret, bool]:
        """The secret stored, replacing one of the same name in the scope; True when it is new."""
        now = datetime.now(timezone.utc)
        new_id = str(uuid.uuid4())
        statement = (
            insert(NamedSecret)
            .values(
                id=new_id,
                scope=scope.scope,
                scope_id=scope.scope_id,
                name=name,
                value=ciphertext,
                updated_by=by_user_id,
                updated_at=now,
            )
            .on_conflict_do_update(
                constraint='uq_named_secrets_scope_name',
                set_={'value': ciphertext, 'updated_by': by_user_id, 'updated_at': now},
            )
            .returning(NamedSecret)
        )
        async with self.session_scope(org_id) as session:
            row = (await session.execute(statement)).scalar_one()
            return row, row.id == new_id

    async def forget(self, org_id: str, scope: SecretScope) -> None:
        """Delete every secret of the scope."""
        async with self.session_scope(org_id) as session:
            await session.execute(self.forgetting(scope.scope, [scope.scope_id]))

    async def remove(self, org_id: str, scope: SecretScope, name: str) -> bool:
        """Delete it; False when there was none."""
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                delete(NamedSecret)
                .where(
                    NamedSecret.scope == scope.scope, NamedSecret.scope_id == scope.scope_id, NamedSecret.name == name
                )
                .returning(NamedSecret.id)
            )
            return result.first() is not None
