"""The two one-time values a native app's sign-in passes through: the Continue ticket, then the code.

The portal's sign-in ends with a code on `/login` that the portal trades
at `/v1/auth/exchange` (`app/db/redis/auth_handoff.py`). A native app's
ends in two steps:

1. **The ticket.** When the identity provider has signed the person in,
   igni server shows its own Continue to igni mobile page and holds the
   session under a ticket in that page's form (`NativeSignInTicketDB`).
   No code exists yet.
2. **The code.** The person's tap posts the ticket; the ticket is spent
   and a code is minted for the app's redirect (`NativeSignInCodeDB`),
   which the app trades at `/v1/auth/oidc/token` with its PKCE verifier.

Stores of their own, apart from the handoff's and from each other: a
handoff code redeems with nothing but itself, a ticket redeems for a
code, and a code only with the verifier. In one namespace, each would be
redeemable at the others' endpoints.

## What Redis holds

Neither the value nor the token (F151): the key is the value's SHA-256,
the record is sealed whole under `SECRET_ENCRYPTION_KEY`. The client,
redirect and challenge are not secret, but sealing the record whole
keeps one shape for one value.

## Single use

`GETDEL`, so a value redeems once even when two requests race. It is
spent by the first attempt whatever happens next: a wrong verifier
burns the code, and a guess gets one try per sign-in.
"""

from __future__ import annotations

import logging
import secrets
from typing import ClassVar

from pydantic import BaseModel, ValidationError
import redis.asyncio as aioredis

from app.api.base_v1.schema.native_client import NativeSignInCode, PendingNativeSignIn
from app.config import settings
from app.db.redis.keys import key
from app.db.redis.sealed import digest, seal, unseal
from app.services.secrets import SecretDecryptError

logger = logging.getLogger(__name__)

#: Long enough for the phone to hand the redirect to the app, the app to
#: come to the foreground and post once, on a slow phone; the portal's
#: handoff allows 30 seconds for a browser that never leaves the page.
#: The code is useless without the verifier, so the window is not the
#: defence.
CODE_TTL_SECONDS = 60

#: Long enough to read a short page and tap, not long enough to come back
#: to it later: the session it holds was issued a moment ago, for a
#: person who is looking at the page now.
TICKET_TTL_SECONDS = 300


class _OneTimeSealed[RecordT: BaseModel]:
    """Sealed records under random one-time values, each redeemable once."""

    _namespace: ClassVar[str]
    _ttl_seconds: ClassVar[int]
    _record: type[RecordT]

    async def _redis(self) -> aioredis.Redis:  # type: ignore[type-arg]
        client: aioredis.Redis = aioredis.from_url(  # type: ignore[assignment]
            settings.redis_url, decode_responses=True
        )
        return client

    async def issue(self, record: RecordT) -> str:
        """Seal `record` under a fresh value and return the value."""
        value = secrets.token_urlsafe(32)
        client = await self._redis()
        try:
            await client.set(key(self._namespace, digest(value)), seal(record.model_dump_json()), ex=self._ttl_seconds)
        finally:
            await client.aclose()
        return value

    async def redeem(self, value: str) -> RecordT | None:
        """What `value` stands for, consumed. `None` for unknown, expired or already used."""
        if not value:
            return None
        client = await self._redis()
        try:
            raw = await client.getdel(key(self._namespace, digest(value)))
        finally:
            await client.aclose()
        if raw is None:
            return None
        sealed = raw if isinstance(raw, str) else raw.decode()
        try:
            return self._record.model_validate_json(unseal(sealed))
        except (SecretDecryptError, ValidationError):
            # Sealed under a key since removed, or by a version that stored
            # another shape. It is spent either way; the app signs in again.
            logger.error('A native sign-in %s was found but could not be read; it was discarded', self._namespace)
            return None


class NativeSignInTicketDB(_OneTimeSealed[PendingNativeSignIn]):
    """The Continue page's tickets: a finished sign-in, waiting for the person's tap."""

    _namespace = 'native_sign_in_ticket'
    _ttl_seconds = TICKET_TTL_SECONDS
    _record = PendingNativeSignIn


class NativeSignInCodeDB(_OneTimeSealed[NativeSignInCode]):
    """Native apps' one-time codes, minted by the tap and redeemed with the verifier."""

    _namespace = 'native_sign_in_code'
    _ttl_seconds = CODE_TTL_SECONDS
    _record = NativeSignInCode
