"""Scheduled wakes Fleet did not make, in the organisation's own database."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.db.sql.models.vm_refused_wake import VmRefusedWake
from app.db.sql.tenancy import TenantData


class VmRefusedWakesDB(TenantData):
    async def add(self, org_id: str, wake: VmRefusedWake) -> bool:
        """Keep the wake once; False when this producer's wake at that time was kept before."""
        values = {column.name: getattr(wake, column.name) for column in VmRefusedWake.__table__.columns}
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                insert(VmRefusedWake)
                .values(**values)
                .on_conflict_do_nothing(constraint='pk_vm_refused_wakes')
                .returning(VmRefusedWake.event_id)
            )
            return result.scalar_one_or_none() is not None

    async def get(self, org_id: str, producer_kind: str, producer_id: str, at: datetime) -> VmRefusedWake | None:
        async with self.session_scope(org_id) as session:
            return await session.get(VmRefusedWake, (producer_kind, producer_id, at))

    async def latest(
        self,
        org_id: str,
        *,
        since: datetime,
        producer_kind: str | None = None,
        producer_id: str | None = None,
        limit: int = 100,
    ) -> list[VmRefusedWake]:
        """Wakes due at or after `since`, newest first; one producer's when it is named."""
        query = select(VmRefusedWake).where(VmRefusedWake.at >= since)
        if producer_kind is not None and producer_id is not None:
            query = query.where(VmRefusedWake.producer_kind == producer_kind, VmRefusedWake.producer_id == producer_id)
        query = query.order_by(VmRefusedWake.at.desc(), VmRefusedWake.event_id.desc()).limit(limit)
        async with self.session_scope(org_id) as session:
            return list((await session.execute(query)).scalars().all())
