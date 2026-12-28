"""Which DocChain watch events an organisation has acted on. See its model."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from app.db.sql.models.docchain_event_taken import DocChainEventTaken
from app.db.sql.tenancy import TenantData

#: DocChain gives up on a batch a day after it was first due; a day more is margin.
KEPT_FOR = timedelta(days=2)


class DocChainEventsTakenDB(TenantData):
    async def taken(self, org_id: str, watch_id: str, seqs: list[int]) -> set[int]:
        """Those of `seqs` already acted on."""
        if not seqs:
            return set()
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                select(DocChainEventTaken.seq).where(
                    DocChainEventTaken.watch_id == watch_id, DocChainEventTaken.seq.in_(seqs)
                )
            )
            return set(rows.scalars())

    async def take(self, org_id: str, watch_id: str, seq: int) -> bool:
        """Mark it acted on; False when it already was."""
        async with self.session_scope(org_id) as session:
            stored = await session.execute(
                insert(DocChainEventTaken)
                .values(watch_id=watch_id, seq=seq)
                .on_conflict_do_nothing(index_elements=['watch_id', 'seq'])
                .returning(DocChainEventTaken.seq)
            )
            return stored.scalar_one_or_none() is not None

    async def clear_old(self, org_id: str) -> int:
        async with self.session_scope(org_id) as session:
            cleared = await session.execute(
                delete(DocChainEventTaken).where(DocChainEventTaken.taken_at < datetime.now(timezone.utc) - KEPT_FOR)
            )
            return int(getattr(cleared, 'rowcount', 0) or 0)
