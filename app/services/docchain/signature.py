"""Checking DocChain's `X-DocChain-Signature`.

`t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">` under the webhook's secret (DocChain's `docs/WATCHES.md`,
"Webhooks"). A call signed more than five minutes from now either way is refused, so a call taken off the wire cannot
be sent again later; within the window a repeat is dropped by its events' `seq` instead.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import hmac

WINDOW = timedelta(minutes=5)


class SignatureRefused(Exception):
    """The call is not DocChain's for this watch, or not from now. The reason is for the log, not the caller."""


class DocChainSignature:
    @staticmethod
    def check(header: str | None, body: bytes, secret: str, *, now: datetime | None = None) -> None:
        if not header:
            raise SignatureRefused('no X-DocChain-Signature')
        stamp, signatures = DocChainSignature._parts(header)
        moment = datetime.fromtimestamp(stamp, timezone.utc)
        if abs((now or datetime.now(timezone.utc)) - moment) > WINDOW:
            raise SignatureRefused('signed outside the five minute window')
        expected = hmac.new(secret.encode(), f'{stamp}.'.encode() + body, hashlib.sha256).hexdigest()
        if not any(hmac.compare_digest(expected, given) for given in signatures):
            raise SignatureRefused('signature does not match')

    @staticmethod
    def _parts(header: str) -> tuple[int, list[str]]:
        stamp: int | None = None
        signatures: list[str] = []
        for part in header.split(','):
            name, _, value = part.strip().partition('=')
            if name == 't' and value.isdigit() and stamp is None:
                stamp = int(value)
            elif name == 'v1' and value:
                signatures.append(value)
        if stamp is None or not signatures:
            raise SignatureRefused('X-DocChain-Signature needs t= and v1=')
        return stamp, signatures
