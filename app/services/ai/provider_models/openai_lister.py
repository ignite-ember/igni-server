"""An own server, or any OpenAI-compatible API: its `GET {base}/models`, with LM Studio's own limits as a fallback."""

from __future__ import annotations

from app.services.ai.backend import InferenceBackend
from app.services.ai.lm_studio_listing import LmStudioListing
from app.services.ai.model_listing import ModelListing
from app.services.ai.provider_models.constants import LISTING_TIMEOUT_SECONDS
from app.services.ai.provider_models.enums import CredentialCheck, ListingState
from app.services.ai.provider_models.errors import ProviderUnreachable
from app.services.ai.provider_models.model_lister import ModelLister
from app.services.ai.provider_models.schemas import ConnectionCheck, ListedModel


class OpenAiModelLister(ModelLister):
    """Reads an OpenAI-style ``{"data": [{"id": ...}]}`` and the limits each entry documents (`ModelListing`)."""

    async def ask(self, backend: InferenceBackend, *, brief: bool = False) -> ConnectionCheck:
        headers = {'Authorization': f'Bearer {backend.api_key}'} if backend.api_key else {}
        try:
            answer = await self._http(brief=brief).send(
                'GET', f'{backend.base_url.rstrip("/")}/models', headers=headers
            )
        except ProviderUnreachable as exc:
            return self._unreachable(exc.detail)
        if answer.status_code != 200:
            return self._refusal(answer)
        payload = answer.payload()
        if not isinstance(payload, dict) or not isinstance(payload.get('data'), list):
            return self._not_a_list(answer)
        listing = ModelListing(payload)
        detected = listing.limits
        if listing.ids and not detected and not brief:
            lm_studio = LmStudioListing(timeout=LISTING_TIMEOUT_SECONDS, client_factory=self._client_factory)
            detected = await lm_studio.limits(base_url=backend.base_url, api_key=backend.api_key)
        return ConnectionCheck(
            listing=ListingState.LISTED,
            credentials=CredentialCheck.ACCEPTED if backend.api_key else CredentialCheck.NOT_CHECKED,
            reachable=True,
            models=[ListedModel(id=model) for model in listing.ids],
            detected=detected,
            latency_ms=answer.latency_ms,
        )
