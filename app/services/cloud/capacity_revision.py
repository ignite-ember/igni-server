"""The running limits' revision: bumped after every change, and every long poll told at once."""

from __future__ import annotations

from app.db.sql.capacity_limits import CapacityLimitsDB
from app.db.sql.revocations import FeedSignals


class CapacityRevision:
    def __init__(self, *, db: CapacityLimitsDB | None = None, signals: FeedSignals | None = None) -> None:
        self._db = db or CapacityLimitsDB()
        self._signals = signals or FeedSignals()

    async def bump(self) -> int:
        """The next revision, once the change it follows has committed; the gateway's full refetch heals a miss."""
        revision = await self._db.bump()
        await self._signals.notify()
        return revision
