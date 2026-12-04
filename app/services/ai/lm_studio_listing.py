"""LM Studio's own model listing, asked when its OpenAI-compatible `/v1/models` reported no limits."""

from __future__ import annotations

from collections.abc import Callable
import logging

import httpx

from app.services.ai.detected_limits import DetectedLimits
from app.services.ai.model_listing import ModelListing

logger = logging.getLogger(__name__)

#: The OpenAI-compatible path an LM Studio address ends in; its own API sits beside it.
OPENAI_PATH = '/v1'
#: LM Studio's REST API listing, whose entries carry ``max_context_length``.
NATIVE_PATH = '/api/v0/models'

#: Builds the `httpx` client for one call; tests hand in one over a mock transport.
ClientFactory = Callable[..., httpx.AsyncClient]


class LmStudioListing:
    """Asks an address ending in `/v1` for LM Studio's `/api/v0/models`; any other answer is no limits."""

    def __init__(self, *, timeout: float, client_factory: ClientFactory | None = None) -> None:
        self._timeout = timeout
        #: None builds `httpx.AsyncClient` as it is at call time.
        self._client_factory = client_factory

    async def limits(self, *, base_url: str, api_key: str | None) -> list[DetectedLimits]:
        """The limits LM Studio's own listing reports, or none when the address is not LM Studio's."""
        root = base_url.rstrip('/')
        if not root.endswith(OPENAI_PATH):
            return []
        headers = {'Authorization': f'Bearer {api_key}'} if api_key else {}
        try:
            async with (self._client_factory or httpx.AsyncClient)(timeout=self._timeout) as client:
                response = await client.get(root.removesuffix(OPENAI_PATH) + NATIVE_PATH, headers=headers)
            payload = response.json() if response.status_code == 200 else None
        except (httpx.HTTPError, ValueError) as exc:
            logger.debug('No LM Studio listing at %s: %s', root, exc)
            return []
        return ModelListing(payload).limits
