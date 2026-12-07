"""The gateway's running-limits document, kept briefly by revision so a poll does not read every organisation."""

from __future__ import annotations

import redis.asyncio as aioredis

from app.api.base_v1.schema.capacity_document import CapacityDocument
from app.config import settings
from app.db.redis.keys import key

#: Under the gateway's 600 s full refetch, so a revision bump that failed is healed by it.
DOCUMENT_TTL_SECONDS = 300


class CapacityDocumentCache:
    async def _redis(self) -> aioredis.Redis:  # type: ignore[type-arg]
        client: aioredis.Redis = aioredis.from_url(  # type: ignore[assignment]
            settings.redis_url, decode_responses=True
        )
        return client

    async def get(self, cache_key: str) -> CapacityDocument | None:
        client = await self._redis()
        try:
            raw = await client.get(key('capacity', 'document', cache_key))
        finally:
            await client.aclose()
        return CapacityDocument.model_validate_json(raw) if raw else None

    async def put(self, cache_key: str, document: CapacityDocument) -> None:
        client = await self._redis()
        try:
            await client.set(
                key('capacity', 'document', cache_key),
                document.model_dump_json(by_alias=True),
                ex=DOCUMENT_TTL_SECONDS,
            )
        finally:
            await client.aclose()
