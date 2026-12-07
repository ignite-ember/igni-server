"""Queue-timeout reports already recorded, by event id, so the gateway's retry is not audited twice."""

from __future__ import annotations

import redis.asyncio as aioredis

from app.config import settings
from app.db.redis.keys import key

#: Far beyond the gateway's retries, which end within 60 s.
SEEN_TTL_SECONDS = 86_400


class QueueTimeoutReportsSeen:
    async def _redis(self) -> aioredis.Redis:  # type: ignore[type-arg]
        client: aioredis.Redis = aioredis.from_url(  # type: ignore[assignment]
            settings.redis_url, decode_responses=True
        )
        return client

    async def first(self, event_id: str) -> bool:
        """Whether this is the first time *event_id* is reported; it is marked seen."""
        client = await self._redis()
        try:
            return bool(await client.set(key('capacity', 'queue-timeout', event_id), '1', nx=True, ex=SEEN_TTL_SECONDS))
        finally:
            await client.aclose()

    async def forget(self, event_id: str) -> None:
        """Unmark it: its record could not be written, so a retry must write it."""
        client = await self._redis()
        try:
            await client.delete(key('capacity', 'queue-timeout', event_id))
        finally:
            await client.aclose()
