"""Anthropic's own API, or a gateway in front of it: `GET /v1/models`, page by page.

Each entry's ``max_tokens`` is the most a request may ask for, and
``max_input_tokens`` its context window
(https://platform.claude.com/docs/en/api/models-list). A gateway that does
not serve the listing answers 404, which is "not listable", not an error.
"""

from __future__ import annotations

import time
from urllib.parse import urlencode

from app.services.ai.backend import InferenceBackend
from app.services.ai.detected_limits import DetectedLimits
from app.services.ai.messages.calls import ANTHROPIC_VERSION
from app.services.ai.provider_models.constants import LISTING_PAGE_SIZE, MAX_LISTING_PAGES
from app.services.ai.provider_models.enums import CredentialCheck, ListingState
from app.services.ai.provider_models.errors import ProviderUnreachable
from app.services.ai.provider_models.model_lister import ModelLister
from app.services.ai.provider_models.schemas import ConnectionCheck, ListedModel


class AnthropicModelLister(ModelLister):
    """Follows `has_more` and `last_id` until the list ends, with the backend's key."""

    async def ask(self, backend: InferenceBackend, *, brief: bool = False) -> ConnectionCheck:
        headers = {'x-api-key': backend.api_key or '', 'anthropic-version': ANTHROPIC_VERSION}
        http = self._http(brief=brief)
        models: list[ListedModel] = []
        detected: list[DetectedLimits] = []
        after: str | None = None
        started = time.monotonic()
        for _ in range(1 if brief else MAX_LISTING_PAGES):
            query = {'limit': 1 if brief else LISTING_PAGE_SIZE, **({'after_id': after} if after else {})}
            try:
                answer = await http.send(
                    'GET', f'{backend.base_url.rstrip("/")}/v1/models?{urlencode(query)}', headers=headers
                )
            except ProviderUnreachable as exc:
                return self._unreachable(exc.detail)
            if answer.status_code != 200:
                return self._refusal(answer)
            payload = answer.payload()
            entries = payload.get('data') if isinstance(payload, dict) else None
            if not isinstance(payload, dict) or not isinstance(entries, list):
                return self._not_a_list(answer)
            for entry in entries:
                self._take(entry, models=models, detected=detected)
            last = payload.get('last_id')
            if payload.get('has_more') is not True or not isinstance(last, str) or not last:
                break
            after = last
        return ConnectionCheck(
            listing=ListingState.LISTED,
            credentials=CredentialCheck.ACCEPTED,
            reachable=True,
            models=models,
            detected=detected,
            latency_ms=(time.monotonic() - started) * 1000,
        )

    @classmethod
    def _take(cls, entry: object, *, models: list[ListedModel], detected: list[DetectedLimits]) -> None:
        """Add one entry's id, name and limits; an entry without an id is skipped."""
        if not isinstance(entry, dict) or not isinstance(entry.get('id'), str) or not entry['id']:
            return
        name = entry.get('display_name')
        models.append(ListedModel(id=entry['id'], display_name=name if isinstance(name, str) and name else None))
        limits = DetectedLimits(
            model=entry['id'],
            max_output_tokens=cls._count(entry.get('max_tokens')),
            context_length=cls._count(entry.get('max_input_tokens')),
        )
        if limits.reports_anything:
            detected.append(limits)

    @staticmethod
    def _count(value: object) -> int | None:
        """*value* when it is a positive whole number."""
        return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else None
