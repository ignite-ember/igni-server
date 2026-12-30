"""One-time challenges a phone registers against (`POST /v1/me/devices/challenge`).

Single-use and short-lived, so Redis's shape. Stored under its SHA-256,
like an authorization code: a copy of Redis taken while one is live must
not register a phone. What it stands for — the person, their
organisation and the session that asked — holds no secret.
"""

from __future__ import annotations

import secrets

from pydantic import BaseModel
import redis.asyncio as aioredis

from app.config import settings
from app.db.redis.keys import key
from app.db.redis.sealed import digest

#: Long enough to make two hardware keys and attest them on a slow phone,
#: with a fingerprint prompt in between on Android; short enough that one
#: seen in a log is dead.
CHALLENGE_TTL_SECONDS = 300


class PendingDeviceChallenge(BaseModel):
    """Whose challenge it is, until a registration spends it."""

    user_id: str
    org_id: str
    #: The `iat` of the session that asked: a registration must come from it.
    session_issued_at: int


class DeviceChallengeDB:
    async def _redis(self) -> aioredis.Redis:  # type: ignore[type-arg]
        client: aioredis.Redis = aioredis.from_url(  # type: ignore[assignment]
            settings.redis_url, decode_responses=True
        )
        return client

    async def issue(self, pending: PendingDeviceChallenge) -> str:
        challenge = secrets.token_urlsafe(32)
        client = await self._redis()
        try:
            await client.set(
                key('device_challenge', digest(challenge)), pending.model_dump_json(), ex=CHALLENGE_TTL_SECONDS
            )
        finally:
            await client.aclose()
        return challenge

    async def redeem(self, challenge: str) -> PendingDeviceChallenge | None:
        """The challenge's owner, consumed. `GETDEL`, so two registrations cannot both spend it."""
        if not challenge:
            return None
        client = await self._redis()
        try:
            raw = await client.getdel(key('device_challenge', digest(challenge)))
        finally:
            await client.aclose()
        return PendingDeviceChallenge.model_validate_json(raw) if raw else None
