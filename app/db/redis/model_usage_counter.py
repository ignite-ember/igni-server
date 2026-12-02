"""What each budgeted organisation used of a model this day or month, counted in Redis as calls end.

One hash per organisation, model and period — `tokens` and `requests` —
kept until a while after the period ends. A key Redis lost is reseeded once
from the organisation's `chat_usage` rows; `seed` and `add` do it so that
two replicas reseeding at once never count a call twice.
"""

from __future__ import annotations

import asyncio
from datetime import datetime

import redis.asyncio as aioredis

from app.config import settings
from app.db.redis.keys import key
from app.db.sql.schemas.period_use import PeriodUse

#: Add to the counts when the key is there; otherwise set them to the seed (which already holds this call).
_ADD_OR_SEED = """
if redis.call('EXISTS', KEYS[1]) == 1 then
  redis.call('HINCRBY', KEYS[1], 'tokens', ARGV[1])
  redis.call('HINCRBY', KEYS[1], 'requests', ARGV[2])
else
  redis.call('HSET', KEYS[1], 'tokens', ARGV[3], 'requests', ARGV[4])
end
redis.call('EXPIREAT', KEYS[1], ARGV[5])
return 1
"""


class ModelUsageCounter:
    """The counts, by organisation, model and period."""

    def __init__(self) -> None:
        # One client per loop: Redis clients are loop-bound (`NodeRegistry`).
        self._redis_by_loop: dict[int, aioredis.Redis] = {}

    @staticmethod
    def key_of(org_id: str, model: str, period: str, period_id: str) -> str:
        return key('usage', org_id, model, period, period_id)

    async def get(self, counter: str) -> PeriodUse | None:
        """The counts, or None when Redis holds none."""
        held = await (await self._redis()).hgetall(counter)  # type: ignore[misc]
        if not held:
            return None
        return PeriodUse(tokens=int(held.get('tokens', 0)), requests=int(held.get('requests', 0)))

    async def exists(self, counter: str) -> bool:
        return bool(await (await self._redis()).exists(counter))

    async def add(self, counter: str, *, tokens: int, seed: PeriodUse | None, expire_at: datetime) -> None:
        """Count one call; *seed*, when given, is what the key starts from if it is gone, this call included."""
        start = seed or PeriodUse(tokens=tokens, requests=1)
        await (await self._redis()).eval(  # type: ignore[misc]
            _ADD_OR_SEED, 1, counter, tokens, 1, start.tokens, start.requests, int(expire_at.timestamp())
        )

    async def seed(self, counter: str, use: PeriodUse, *, expire_at: datetime) -> PeriodUse:
        """Set the counts to *use* unless the key came back meanwhile; the counts held afterwards."""
        await (await self._redis()).eval(  # type: ignore[misc]
            _ADD_OR_SEED, 1, counter, 0, 0, use.tokens, use.requests, int(expire_at.timestamp())
        )
        return await self.get(counter) or use

    async def _redis(self) -> aioredis.Redis:
        loop_id = id(asyncio.get_running_loop())
        client = self._redis_by_loop.get(loop_id)
        if client is None:
            client = aioredis.from_url(settings.redis_url, decode_responses=True)
            self._redis_by_loop[loop_id] = client
        return client
