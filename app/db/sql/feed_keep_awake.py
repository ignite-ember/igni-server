"""The keep-awake window on a producer's row, set and given up under the feed's lock.

The window is not derived state: it is written on the row directly and
the row is numbered again, so the gateway's cursor sees it — the legal
hold's pattern (`app.db.sql.feed_erasures`).
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import select

from app.db.sql.feed_transaction import FeedTransaction
from app.db.sql.models.producer_feed import ProducerFeedEntry


class FeedKeepAwake(FeedTransaction):
    """A producer's keep-awake window, moved in a transaction that numbers what it moves."""

    async def hold(self, org_id: str, kind: str, producer_id: str, until: datetime) -> ProducerFeedEntry | None:
        """Hold this producer's VM awake until *until*: the later of the two deadlines is kept.

        None when the producer has no row on the feed: its VM may not exist.
        """
        row = await self._row(org_id, kind, producer_id)
        if row is None:
            return None
        held = row.keep_awake_until
        deadline = until if held is None or until > held else held
        row.keep_awake_until = deadline
        await self._renumber([row])
        await self._session.flush()
        return row

    async def release(self, org_id: str, kind: str, producer_id: str) -> ProducerFeedEntry | None:
        """Give the window up; None when the producer holds none."""
        row = await self._row(org_id, kind, producer_id)
        if row is None or row.keep_awake_until is None:
            return None
        row.keep_awake_until = None
        await self._renumber([row])
        await self._session.flush()
        return row

    async def _row(self, org_id: str, kind: str, producer_id: str) -> ProducerFeedEntry | None:
        """This producer's live row on the feed: the one the gateway reads."""
        rows = await self._session.execute(
            select(ProducerFeedEntry)
            .where(
                ProducerFeedEntry.org_id == org_id,
                ProducerFeedEntry.producer_kind == kind,
                ProducerFeedEntry.producer_id == producer_id,
                ProducerFeedEntry.removed.is_(False),
            )
            .limit(1)
        )
        return rows.scalars().first()
