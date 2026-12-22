"""The jobs in cloud VMs that name the secrets they use, in the organisation's own database."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime, timezone

from sqlalchemy import Delete, delete, select

from app.db.sql.models.secret_use import SecretUse
from app.db.sql.tenancy import TenantData


class SecretUsesDB(TenantData):
    @staticmethod
    def forgetting_apps(app_ids: Sequence[str]) -> Delete:
        """Deleting what an app's VM and its spaces' VMs reported, in the session that deletes the app."""
        return delete(SecretUse).where(SecretUse.app_id.in_(list(app_ids)))

    async def replace(self, org_id: str, *, producer_kind: str, producer_id: str, rows: list[SecretUse]) -> None:
        """The producer's whole set, in one transaction."""
        now = datetime.now(timezone.utc)
        async with self.session_scope(org_id) as session:
            await session.execute(
                delete(SecretUse).where(SecretUse.producer_kind == producer_kind, SecretUse.producer_id == producer_id)
            )
            for row in rows:
                row.reported_at = now
                session.add(row)

    async def naming(self, org_id: str, names: Sequence[str]) -> list[SecretUse]:
        """Every job that names any of these secrets, ordered for display."""
        if not names:
            return []
        async with self.session_scope(org_id) as session:
            found = await session.execute(
                select(SecretUse)
                .where(SecretUse.secret_name.in_(list(names)))
                .order_by(SecretUse.secret_name, SecretUse.use_kind, SecretUse.use_name, SecretUse.producer_name)
            )
            return list(found.scalars().all())

    async def forget(self, org_id: str, *, producer_kind: str, producer_id: str) -> None:
        async with self.session_scope(org_id) as session:
            await session.execute(
                delete(SecretUse).where(SecretUse.producer_kind == producer_kind, SecretUse.producer_id == producer_id)
            )
