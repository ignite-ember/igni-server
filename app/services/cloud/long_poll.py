"""Answer as soon as there is something to say: the feed's and the revocations' long polls.

A reader passes `wait` (seconds, at most 30). The read is tried at once;
with nothing new, the request waits for a `NOTIFY` on the shared plane —
sent by every mark (a trigger, in the transaction that changed a
producer), every feed change and every revocation — and tries again,
waking at least every second for what changed in an organisation's own
database without a notification (`docs/service-identity.md` §11.3, §21).

Only the first read is traced: the rechecks run with instrumentation
suppressed, and the request's span says how many there were, so an idle
gateway's poll is one request span, not one SQL span per second.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
import time
from typing import TypeVar

from opentelemetry import trace
from opentelemetry.instrumentation.utils import suppress_instrumentation

from app.db.sql.revocations import FeedSignals
from app.observability.attributes import TelemetryAttribute as A

T = TypeVar('T')

#: The longest a reader may ask to wait.
MAX_WAIT_S = 30.0
#: How often a waiting read looks again without a notification.
RECHECK_S = 1.0


class LongPoll:
    @staticmethod
    async def run(fetch: Callable[[], Awaitable[list[T]]], *, wait: float) -> list[T]:
        """What *fetch* finds, waiting up to *wait* seconds for it; only the first read is traced."""
        found = await fetch()
        if found or wait <= 0:
            return found
        deadline = time.monotonic() + min(wait, MAX_WAIT_S)
        rechecks = 0
        try:
            async with FeedSignals().listening() as signal:
                while True:
                    rechecks += 1
                    with suppress_instrumentation():
                        found = await fetch()
                    remaining = deadline - time.monotonic()
                    if found or remaining <= 0:
                        return found
                    await signal.wait(min(RECHECK_S, remaining))
        finally:
            LongPoll._tag(rechecks)

    @staticmethod
    def _tag(rechecks: int) -> None:
        """How many rechecks the poll made, on the request's span."""
        span = trace.get_current_span()
        if span.is_recording():
            span.set_attribute(A.LONG_POLL_RECHECKS, rechecks)
