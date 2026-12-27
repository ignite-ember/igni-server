"""Google's revocation list of Android attestation keys, read only where a deployment asks for it (docs/devices.md).

Off unless `MOBILE_ANDROID_REVOCATION_LIST_URL` is set: igni server checks
Android key attestation offline, so an air-gapped deployment registers
phones without reaching Google. A deployment that can reach Google points
it at Google's list; one that cannot may mirror the list and point it at
the mirror.

Google lists attestation certificates by serial number, revoked or
suspended, when a batch key leaked or a phone's keystore had a flaw. A
registration whose chain holds a listed certificate is refused.

The list is read when a registration needs it and kept for an hour. If it
cannot be read then, the last list read in the past day stands in; with
none, an Android registration is refused, saying why: a deployment that
asked for the check does not register a phone it could not check.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
import logging
import time

import httpx

logger = logging.getLogger(__name__)

#: How long a list read is used before it is read again.
REFRESH_SECONDS = 3600
#: How long a list read stands in when the next read fails.
STALE_SECONDS = 86400
TIMEOUT_SECONDS = 10.0


class RevocationListUnavailable(Exception):
    """No list read in the past day, and reading it now failed."""


@dataclass(frozen=True)
class _Read:
    #: Each listed certificate's serial number, and why it is listed.
    revoked: Mapping[int, str]
    at: float


class AndroidRevocationList:
    """The serial numbers of revoked and suspended Android attestation certificates, kept per URL."""

    #: Lists read, by URL, across requests and instances.
    _reads: dict[str, _Read] = {}

    def __init__(
        self,
        url: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._url = url
        self._transport = transport
        self._clock = clock

    @classmethod
    def forget(cls) -> None:
        """Drop every list read: the next registration reads it again."""
        cls._reads.clear()

    async def revoked(self) -> Mapping[int, str]:
        """Listed serial numbers, each with why; RevocationListUnavailable when none can be had."""
        now = self._clock()
        kept = self._reads.get(self._url)
        if kept is not None and now - kept.at < REFRESH_SECONDS:
            return kept.revoked
        try:
            revoked = await self._read()
        except (httpx.HTTPError, ValueError) as exc:
            if kept is not None and now - kept.at < STALE_SECONDS:
                logger.warning(
                    'Android revocation list at %s not read (%s); using the one from earlier', self._url, exc
                )
                return kept.revoked
            logger.error('Android revocation list at %s not read: %s', self._url, exc)
            raise RevocationListUnavailable(str(exc)) from exc
        self._reads[self._url] = _Read(revoked=revoked, at=now)
        return revoked

    async def _read(self) -> dict[int, str]:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS, transport=self._transport) as client:
            response = await client.get(self._url, headers={'accept': 'application/json'})
            response.raise_for_status()
            document = response.json()
        return self.parse(document)

    @staticmethod
    def parse(document: object) -> dict[int, str]:
        """`{"entries": {"<serial, hex>": {"status", "reason", ...}}}`, as Google publishes it; ValueError otherwise.

        Every listed serial is refused, whatever its status says: Google
        lists only revoked and suspended ones.
        """
        entries = document.get('entries') if isinstance(document, dict) else None
        if not isinstance(entries, dict):
            raise ValueError('the revocation list has no "entries" object')
        revoked: dict[int, str] = {}
        for serial, entry in entries.items():
            try:
                number = int(str(serial), 16)
            except ValueError as exc:
                raise ValueError(f'the revocation list names {serial!r}, which is not a serial number') from exc
            facts = entry if isinstance(entry, dict) else {}
            status = str(facts.get('status') or 'listed').lower()
            reason = facts.get('reason')
            revoked[number] = f'{status}, {str(reason).lower().replace("_", " ")}' if reason else status
        return revoked
