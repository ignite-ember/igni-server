"""Whether the gateway enforces the running limits as saved, from its last snapshot."""

from __future__ import annotations

from app.api.base_v1.schema.capacity_limits import CapacityEnforcement
from app.api.base_v1.schema.cloud_live import CloudLiveReport
from app.db.redis.cloud_live import CloudLiveStore
from app.db.sql.capacity_limits import CapacityLimitsDB


class CapacityEnforcementCheck:
    def __init__(self, *, store: CloudLiveStore | None = None, db: CapacityLimitsDB | None = None) -> None:
        self._store = store or CloudLiveStore()
        self._db = db or CapacityLimitsDB()

    async def status(self) -> CapacityEnforcement:
        return self.of(await self._store.latest(), revision=await self._db.revision())

    @staticmethod
    def of(snapshot: CloudLiveReport | None, *, revision: int) -> CapacityEnforcement:
        """Supported when the Fleet says `capacity_limits`; enforced once it applied `revision` from the server."""
        if snapshot is None or not snapshot.enforces_limits:
            return CapacityEnforcement()
        applied = snapshot.capacity
        current = (
            applied is not None
            and applied.source == 'server'
            and applied.revision is not None
            and applied.revision.isdigit()
            and int(applied.revision) >= revision
        )
        return CapacityEnforcement(supported=True, enforced=current)
