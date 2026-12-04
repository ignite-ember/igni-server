"""One `GET {base_url}/models` against an own node, turned into a health verdict.

Every OpenAI-compatible server answers it, vLLM included. Deliberately not
a completion: a real inference request costs GPU time, and would report a
busy node as slow rather than as busy.
"""

from __future__ import annotations

import time

import httpx

from app.services.ai.models_endpoint_answer import ModelsEndpointAnswer
from app.services.ai.schemas import HealthState, NodeHealth

# Named because two places test for it: the health verdict shows it, and
# discovery turns it into "you need to enter a token".
REJECTED_CREDENTIALS = 'The node rejected our credentials'

#: The longest transport error passed on.
_MAX_DETAIL_CHARS = 120


class ModelsEndpoint:
    """Asks a node's ``/models`` within *timeout* seconds; every failure is a verdict, never a raise."""

    def __init__(self, *, timeout: float) -> None:
        self._timeout = timeout

    async def ask(self, *, base_url: str, api_key: str | None) -> ModelsEndpointAnswer:
        """The node's answer, with its body when it sent JSON."""
        headers = {'Authorization': f'Bearer {api_key}'} if api_key else {}
        url = f'{base_url.rstrip("/")}/models'
        started = time.monotonic()

        try:
            async with httpx.AsyncClient(timeout=self._timeout) as client:
                response = await client.get(url, headers=headers)
        except httpx.TimeoutException:
            return self._verdict(HealthState.UNREACHABLE, f'No response within {self._timeout:g}s')
        except httpx.HTTPError as exc:
            # Wrong address, DNS failure, refused connection, TLS
            # mismatch — all the same to an operator: it is not there.
            return self._verdict(HealthState.UNREACHABLE, self._short(exc))

        latency_ms = (time.monotonic() - started) * 1000

        if response.status_code == 401 or response.status_code == 403:
            # It answered, so the address is right; the credential is not.
            # Calling that unreachable would send somebody to check
            # cabling instead of the token.
            return self._verdict(HealthState.DEGRADED, REJECTED_CREDENTIALS, latency_ms)
        if response.status_code >= 500:
            return self._verdict(HealthState.UNREACHABLE, f'The node returned {response.status_code}', latency_ms)
        if response.status_code >= 400:
            return self._verdict(HealthState.DEGRADED, f'The node returned {response.status_code}', latency_ms)

        try:
            payload = response.json()
        except ValueError:
            # Answering but not with JSON: something is at that address,
            # and it is not an OpenAI-compatible server.
            return self._verdict(HealthState.DEGRADED, 'Answered, but not with a model list', latency_ms)

        return ModelsEndpointAnswer(
            health=NodeHealth(state=HealthState.HEALTHY, latency_ms=latency_ms), payload=payload
        )

    @staticmethod
    def _verdict(state: HealthState, detail: str, latency_ms: float | None = None) -> ModelsEndpointAnswer:
        return ModelsEndpointAnswer(health=NodeHealth(state=state, detail=detail, latency_ms=latency_ms))

    @staticmethod
    def _short(exc: Exception) -> str:
        """One line an operator can read, not a stack of wrapped causes."""
        text = str(exc).strip().splitlines()
        return text[0][:_MAX_DETAIL_CHARS] if text else type(exc).__name__
