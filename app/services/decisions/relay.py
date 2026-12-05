"""Relays cloud igni's decisions to the service beside igni server, with the server's secret.

The caller is already authenticated as a producer. An unset
`DECISIONS_URL`, an unreachable service, or a service that refuses the
server's secret answers `503` with `Retry-After`, which igni keeps until
it is worth asking again; anything else the service says is passed back.

Several replicas share the load. A route's URL may list them (comma
separated), and each call starts at the next in turn; one name behind
round-robin DNS or a Kubernetes Service works too, since every attempt
opens its own connection. A replica that cannot be reached, or answers
`503`, is left for the next: an untried one at once, one already asked
after its `Retry-After` (at most `MAX_BACKOFF_S`: the caller is waiting).
After `ATTEMPTS` (or every listed replica, if more), the last answer is
passed back with its own `Retry-After`. A read that timed out is not
asked again: the model may still be answering it.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
import itertools
from typing import ClassVar

import httpx

from app.api.base_v1.schema.decisions_failure import DecisionsFailure
from app.config import settings
from app.services.decisions.relayed_answer import RelayedAnswer
from app.services.decisions.targets import DecisionsRoute, DecisionsTargets

#: Errors that mean no replica took the call, so another may.
_NOT_TAKEN = (httpx.ConnectError, httpx.ConnectTimeout)


class DecisionsRelay:
    """One relayed call to the decisions service."""

    NOT_CONFIGURED_RETRY_S: ClassVar[int] = 300
    UNREACHABLE_RETRY_S: ClassVar[int] = 30
    CONNECT_TIMEOUT_S: ClassVar[float] = 10.0
    ATTEMPTS: ClassVar[int] = 3
    BACKOFF_S: ClassVar[float] = 0.25
    MAX_BACKOFF_S: ClassVar[float] = 2.0
    _turn: ClassVar[itertools.count[int]] = itertools.count()

    def __init__(
        self,
        transport: httpx.AsyncBaseTransport | None = None,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._transport = transport
        self._sleep = sleep

    async def forward(self, route: DecisionsRoute, body: bytes | None = None) -> RelayedAnswer:
        bases = DecisionsTargets.for_route(route)
        if not bases:
            return self._refusal('igni server runs no decisions service', self.NOT_CONFIGURED_RETRY_S)
        first = next(self._turn) % len(bases)
        answer = self._refusal('igni server could not reach its decisions service', self.UNREACHABLE_RETRY_S)
        wait = self.BACKOFF_S
        for attempt in range(max(self.ATTEMPTS, len(bases))):
            if attempt >= len(bases):
                await self._sleep(wait)
            try:
                response = await self._send(route, bases[(first + attempt) % len(bases)], body)
            except _NOT_TAKEN as exc:
                answer, wait = self._unreachable(exc, attempt + 1), self.BACKOFF_S
                continue
            except httpx.HTTPError as exc:
                return self._unreachable(exc, attempt + 1)
            if response.status_code == 401:
                return self._refusal(
                    "igni server's decisions secret was refused", self.NOT_CONFIGURED_RETRY_S, attempt + 1
                )
            answer = RelayedAnswer(
                status=response.status_code,
                body=response.content,
                retry_after=response.headers.get('retry-after'),
                attempts=attempt + 1,
            )
            if response.status_code != 503:
                return answer
            wait = self._backoff(answer.retry_after)
        return answer

    async def _send(self, route: DecisionsRoute, base: str, body: bytes | None) -> httpx.Response:
        """One attempt, on its own connection, so a balancer in front may pick another replica."""
        timeout = httpx.Timeout(settings.decisions_timeout_seconds, connect=self.CONNECT_TIMEOUT_S)
        headers = {'authorization': f'Bearer {settings.decisions_secret}', 'content-type': 'application/json'}
        async with httpx.AsyncClient(timeout=timeout, transport=self._transport) as client:
            return await client.request(
                'GET' if route == 'health' else 'POST', f'{base}/v1/{route}', content=body, headers=headers
            )

    def _backoff(self, retry_after: str | None) -> float:
        """The wait before asking a replica again: its `Retry-After`, capped, or a short pause."""
        try:
            asked = float(retry_after) if retry_after else self.BACKOFF_S
        except ValueError:
            asked = self.BACKOFF_S
        return min(max(asked, 0.0), self.MAX_BACKOFF_S)

    def _unreachable(self, exc: httpx.HTTPError, attempts: int) -> RelayedAnswer:
        return self._refusal(
            f'igni server could not reach its decisions service ({type(exc).__name__})',
            self.UNREACHABLE_RETRY_S,
            attempts,
        )

    @staticmethod
    def _refusal(detail: str, retry_after: int, attempts: int = 1) -> RelayedAnswer:
        failure = DecisionsFailure(error='unavailable', detail=detail)
        return RelayedAnswer(
            status=503, body=failure.model_dump_json().encode(), retry_after=str(retry_after), attempts=attempts
        )
