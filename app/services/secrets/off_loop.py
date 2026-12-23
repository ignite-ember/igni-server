"""Stored secrets for async callers: the key service is asked off the event loop, within a deadline."""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
import contextvars
from functools import partial

from app.config import settings
from app.services.secrets.cipher import decrypt_from_memory, decrypt_secret, encrypt_local, encrypt_secret
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.kms.factory import configured_provider

#: Calls to the key service at once, in threads of their own: a service that
#: hangs fills these and nothing else that runs off the loop.
MAX_CALLS = 8

#: How many single-call timeouts one request may wait in all, however many secrets it reads.
DEADLINE_CALLS = 4

_threads = ThreadPoolExecutor(max_workers=MAX_CALLS, thread_name_prefix='igni-kms')


async def off_loop[T](call: Callable[[], T]) -> T:
    """Run a blocking key-service call in this module's threads."""
    context = contextvars.copy_context()
    return await asyncio.get_running_loop().run_in_executor(_threads, lambda: context.run(call))


async def encrypt_secret_async(plaintext: str) -> str:
    """:func:`encrypt_secret` without blocking the event loop."""
    if configured_provider() is None:
        return encrypt_local(plaintext)
    (sealed,) = await _all_within_deadline([partial(encrypt_secret, plaintext)])
    return sealed


async def decrypt_secret_async(ciphertext: str) -> str:
    """:func:`decrypt_secret` without blocking the event loop."""
    (secret,) = await decrypt_secrets_async([ciphertext])
    return secret


async def decrypt_secrets_async(ciphertexts: list[str]) -> list[str]:
    """Many secrets, in order; those needing the key service are asked for side by side.

    The first failure ends the rest, and the whole set shares one deadline.
    Data keys unwrapped before it are cached, so a retry has less to ask for.
    """
    opened = {ciphertext: decrypt_from_memory(ciphertext) for ciphertext in ciphertexts}
    missing = [ciphertext for ciphertext, secret in opened.items() if secret is None]
    if missing:
        calls = [partial(decrypt_secret, sealed) for sealed in missing]
        opened.update(zip(missing, await _all_within_deadline(calls), strict=True))
    return [secret for ciphertext in ciphertexts if (secret := opened[ciphertext]) is not None]


async def _all_within_deadline(calls: Sequence[Callable[[], str]]) -> list[str]:
    seconds = settings.secret_kms_timeout_seconds * DEADLINE_CALLS
    running = [asyncio.ensure_future(off_loop(call)) for call in calls]
    try:
        async with asyncio.timeout(seconds):
            return list(await asyncio.gather(*running))
    except TimeoutError as exc:
        raise KmsUnavailable(f'the key service did not answer within {seconds:g} seconds') from exc
    finally:
        for call in running:
            call.cancel()
