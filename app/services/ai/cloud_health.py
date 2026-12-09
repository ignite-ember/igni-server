"""A cloud connection's health: its provider's answer where it lists, else whether the server can sign for it.

A cloud backend whose provider lists its models — Anthropic's API, Bedrock
— is asked for one small page of that listing, signed as its traffic is:
the provider answering is the proof that the address and the credentials
work, which getting a token alone never showed. One that cannot list
there (Vertex AI, Azure, a private Bedrock endpoint, keys that may not
list) is probed by whether the server can get a token for it, and a stored
key by its first request.
"""

from __future__ import annotations

import time

from app.services.ai.backend import InferenceBackend
from app.services.ai.provider_models.enums import ListingState
from app.services.ai.provider_models.model_listers import ModelListers
from app.services.ai.providers.credentials import CloudCredentials
from app.services.ai.providers.tokens import CredentialUnavailable
from app.services.ai.schemas import HealthState, NodeHealth


class CloudHealthProbe:
    """Probes one cloud backend, with the app's credentials and the listers over them."""

    def __init__(self, *, credentials: CloudCredentials, listers: ModelListers) -> None:
        self._credentials = credentials
        self._listers = listers

    async def check(self, backend: InferenceBackend) -> NodeHealth:
        """The provider's own answer to one small listing page where it lists; else whether the server can sign."""
        if backend.kind.lists_models:
            listed = await self._listers.ask(backend, brief=True)
            if listed.listing is ListingState.LISTED:
                return NodeHealth(
                    state=HealthState.HEALTHY,
                    detail='The provider answered with these credentials',
                    latency_ms=listed.latency_ms,
                )
            if listed.reachable is False:
                return NodeHealth(state=HealthState.UNREACHABLE, detail=listed.detail)
            if listed.listing is ListingState.FAILED:
                return NodeHealth(state=HealthState.DEGRADED, detail=listed.detail, latency_ms=listed.latency_ms)
            if listed.reachable:
                return NodeHealth(
                    state=HealthState.HEALTHY,
                    detail='The provider answered; it does not list models here',
                    latency_ms=listed.latency_ms,
                )
        return await self._signing(backend)

    async def _signing(self, backend: InferenceBackend) -> NodeHealth:
        """Whether the server can sign for this cloud backend; the provider itself is not called."""
        if backend.auth is None or not backend.auth.is_token:
            # A static key (an Azure resource's) is checked by the first request, not here.
            return NodeHealth(state=HealthState.HEALTHY, detail='Uses a stored key; checked on its first request')
        started = time.monotonic()
        try:
            await self._credentials.obtain(backend.signer)
        except CredentialUnavailable:
            return NodeHealth(state=HealthState.DEGRADED, detail=f'Could not get credentials with {backend.auth.label}')
        return NodeHealth(
            state=HealthState.HEALTHY,
            detail='The server holds credentials for this provider',
            latency_ms=(time.monotonic() - started) * 1000,
        )
