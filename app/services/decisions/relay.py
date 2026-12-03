"""Relays cloud igni's decisions to the service beside igni server, with the server's secret.

The caller is already authenticated as a producer. An unset
`DECISIONS_URL`, an unreachable service, or a service that refuses the
server's secret answers `503` with `Retry-After`, which igni keeps until
it is worth asking again; anything else the service says is passed back.
"""

from __future__ import annotations

from typing import ClassVar, Literal

import httpx

from app.api.base_v1.schema.decisions_failure import DecisionsFailure
from app.config import settings
from app.services.decisions.relayed_answer import RelayedAnswer

DecisionsRoute = Literal['predict', 'decide', 'health']


class DecisionsRelay:
    """One relayed call to the decisions service."""

    NOT_CONFIGURED_RETRY_S: ClassVar[int] = 300
    UNREACHABLE_RETRY_S: ClassVar[int] = 30
    CONNECT_TIMEOUT_S: ClassVar[float] = 10.0

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._transport = transport

    async def forward(self, route: DecisionsRoute, body: bytes | None = None) -> RelayedAnswer:
        base = settings.decisions_url.strip().rstrip('/')
        if not base:
            return self._refusal('igni server runs no decisions service', self.NOT_CONFIGURED_RETRY_S)
        timeout = httpx.Timeout(settings.decisions_timeout_seconds, connect=self.CONNECT_TIMEOUT_S)
        headers = {'authorization': f'Bearer {settings.decisions_secret}', 'content-type': 'application/json'}
        try:
            async with httpx.AsyncClient(timeout=timeout, transport=self._transport) as client:
                response = await client.request(
                    'GET' if route == 'health' else 'POST', f'{base}/v1/{route}', content=body, headers=headers
                )
        except httpx.HTTPError as exc:
            return self._refusal(
                f'igni server could not reach its decisions service ({type(exc).__name__})', self.UNREACHABLE_RETRY_S
            )
        if response.status_code == 401:
            return self._refusal("igni server's decisions secret was refused", self.NOT_CONFIGURED_RETRY_S)
        return RelayedAnswer(
            status=response.status_code, body=response.content, retry_after=response.headers.get('retry-after')
        )

    @staticmethod
    def _refusal(detail: str, retry_after: int) -> RelayedAnswer:
        failure = DecisionsFailure(error='unavailable', detail=detail)
        return RelayedAnswer(status=503, body=failure.model_dump_json().encode(), retry_after=str(retry_after))
