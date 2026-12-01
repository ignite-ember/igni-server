"""The gateway's latest live snapshot of the cloud's VMs: one key for the deployment, kept briefly.

Ephemeral by design: what a VM is doing this second is never written to
Postgres, and the key expires on its own when the gateway stops sending.
"""

from __future__ import annotations

import redis.asyncio as aioredis

from app.api.base_v1.schema.cloud_live import CloudLiveReport
from app.config import settings
from app.db.redis.keys import key

#: How long a snapshot is kept after it arrives: long enough to say "last seen", short enough to forget.
SNAPSHOT_TTL_SECONDS = 900

_KEY = key('cloud', 'live')

#: Replace the snapshot only when the new one was taken later; answer whether it did.
_REPLACE_IF_NEWER = """
local held = redis.call('HGET', KEYS[1], 'taken_at')
if held and tonumber(held) >= tonumber(ARGV[1]) then return 0 end
redis.call('HSET', KEYS[1], 'taken_at', ARGV[1], 'snapshot', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[3])
return 1
"""


class CloudLiveStore:
    """The one snapshot, replaced by a newer one only."""

    async def _redis(self) -> aioredis.Redis:  # type: ignore[type-arg]
        client: aioredis.Redis = aioredis.from_url(  # type: ignore[assignment]
            settings.redis_url, decode_responses=True
        )
        return client

    async def replace(self, snapshot: CloudLiveReport) -> bool:
        """Keep `snapshot` unless the one held was taken at the same moment or later."""
        client = await self._redis()
        try:
            replaced = await client.eval(  # type: ignore[misc]
                _REPLACE_IF_NEWER,
                1,
                _KEY,
                str(snapshot.taken_at.timestamp()),
                snapshot.model_dump_json(),
                str(SNAPSHOT_TTL_SECONDS),
            )
        finally:
            await client.aclose()
        return bool(replaced)

    async def latest(self) -> CloudLiveReport | None:
        """The snapshot held, or None when there is none."""
        client = await self._redis()
        try:
            raw = await client.hget(_KEY, 'snapshot')  # type: ignore[misc]
        finally:
            await client.aclose()
        return CloudLiveReport.model_validate_json(raw) if raw else None
