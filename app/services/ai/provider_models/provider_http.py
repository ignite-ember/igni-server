"""One HTTP request to a provider, timed, with every transport failure as `ProviderUnreachable`."""

from __future__ import annotations

from collections.abc import Callable
import time

import httpx

from app.services.ai.provider_models.errors import ProviderUnreachable
from app.services.ai.provider_models.schemas import ProviderAnswer

#: Builds the `httpx` client for one call; tests hand in one over a mock transport.
ClientFactory = Callable[..., httpx.AsyncClient]

#: The longest transport error passed on.
_MAX_DETAIL_CHARS = 120


class ProviderHttp:
    """Sends one request and answers with what came back, or raises `ProviderUnreachable` when nothing did."""

    def __init__(self, *, timeout: float, client_factory: ClientFactory = httpx.AsyncClient) -> None:
        self._timeout = timeout
        self._client_factory = client_factory

    async def send(
        self, method: str, url: str, *, headers: dict[str, str], content: bytes | None = None
    ) -> ProviderAnswer:
        """*method* to *url*; the answer whatever its status."""
        started = time.monotonic()
        try:
            async with self._client_factory(timeout=self._timeout) as client:
                response = await client.request(method, url, headers=headers, content=content)
        except httpx.TimeoutException as exc:
            raise ProviderUnreachable(f'No response within {self._timeout:g}s') from exc
        except httpx.HTTPError as exc:
            raise ProviderUnreachable(self._short(exc)) from exc
        return ProviderAnswer(
            status_code=response.status_code,
            headers={name.lower(): value for name, value in response.headers.items()},
            body=response.content,
            latency_ms=(time.monotonic() - started) * 1000,
        )

    @staticmethod
    def _short(exc: Exception) -> str:
        """One line an operator can read, not a stack of wrapped causes."""
        text = str(exc).strip().splitlines()
        return text[0][:_MAX_DETAIL_CHARS] if text else type(exc).__name__
