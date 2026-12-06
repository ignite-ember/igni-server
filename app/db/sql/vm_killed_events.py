"""Cloud VMs lost without being saved, in the organisation's own database."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.db.sql.models.vm_killed_event import VmKilledEvent
from app.db.sql.tenancy import TenantData


class VmKilledEventsDB(TenantData):
    async def add(self, org_id: str, event: VmKilledEvent) -> bool:
        """Keep the event once; False when its id was kept before."""
        values = {column.name: getattr(event, column.name) for column in VmKilledEvent.__table__.columns}
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                insert(VmKilledEvent)
                .values(**values)
                .on_conflict_do_nothing(constraint='pk_vm_killed_events')
                .returning(VmKilledEvent.event_id)
            )
            return result.scalar_one_or_none() is not None

    async def get(self, org_id: str, event_id: str) -> VmKilledEvent | None:
        async with self.session_scope(org_id) as session:
            return await session.get(VmKilledEvent, event_id)

    async def latest(
        self,
        org_id: str,
        *,
        since: datetime,
        producer_kind: str | None = None,
        producer_id: str | None = None,
        limit: int = 100,
    ) -> list[VmKilledEvent]:
        """Events at or after `since`, newest first; one producer's when it is named."""
        query = select(VmKilledEvent).where(VmKilledEvent.at >= since)
        if producer_kind is not None and producer_id is not None:
            query = query.where(VmKilledEvent.producer_kind == producer_kind, VmKilledEvent.producer_id == producer_id)
        query = query.order_by(VmKilledEvent.at.desc(), VmKilledEvent.event_id.desc()).limit(limit)
        async with self.session_scope(org_id) as session:
            return list((await session.execute(query)).scalars().all())
