"""How one kind of provider is asked for its models, and how an HTTP refusal reads as a listing."""

from __future__ import annotations

from abc import ABC, abstractmethod

import httpx

from app.services.ai.backend import InferenceBackend
from app.services.ai.provider_models.constants import BRIEF_LISTING_TIMEOUT_SECONDS, LISTING_TIMEOUT_SECONDS
from app.services.ai.provider_models.enums import CredentialCheck, ListingState
from app.services.ai.provider_models.provider_http import ClientFactory, ProviderHttp
from app.services.ai.provider_models.schemas import ConnectionCheck, ProviderAnswer
from app.services.ai.providers.credentials import CloudCredentials
from app.services.ai.upstream_reason import UpstreamReason


class ModelLister(ABC):
    """Asks one kind of provider which models it offers, signing as the backend's credentials say."""

    def __init__(self, *, credentials: CloudCredentials, client_factory: ClientFactory = httpx.AsyncClient) -> None:
        self._credentials = credentials
        self._client_factory = client_factory

    @abstractmethod
    async def ask(self, backend: InferenceBackend, *, brief: bool = False) -> ConnectionCheck:
        """What *backend*'s provider lists; *brief* asks for one small page, as a health check does."""

    def _http(self, *, brief: bool) -> ProviderHttp:
        timeout = BRIEF_LISTING_TIMEOUT_SECONDS if brief else LISTING_TIMEOUT_SECONDS
        return ProviderHttp(timeout=timeout, client_factory=self._client_factory)

    @staticmethod
    def _unreachable(detail: str) -> ConnectionCheck:
        return ConnectionCheck(
            listing=ListingState.FAILED, credentials=CredentialCheck.NOT_CHECKED, reachable=False, detail=detail
        )

    @staticmethod
    def _refusal(answer: ProviderAnswer) -> ConnectionCheck:
        """A listing answered with anything but its list: refused credentials, no listing here, or an error."""
        reason = UpstreamReason.of(answer.body)
        said = f': {reason.message}' if reason is not None else ''
        status = answer.status_code
        if status in (401, 403):
            return ConnectionCheck(
                listing=ListingState.FAILED,
                credentials=CredentialCheck.REFUSED,
                reachable=True,
                detail=f'The provider refused the credentials ({status}){said}',
                latency_ms=answer.latency_ms,
            )
        if status == 404:
            return ConnectionCheck(
                listing=ListingState.NOT_LISTABLE,
                credentials=CredentialCheck.NOT_CHECKED,
                reachable=True,
                detail='This address does not list its models (404): add each model by its id and test it',
                latency_ms=answer.latency_ms,
            )
        return ConnectionCheck(
            listing=ListingState.FAILED,
            credentials=CredentialCheck.NOT_CHECKED,
            reachable=True,
            detail=f'The provider answered {status}{said}',
            latency_ms=answer.latency_ms,
        )

    @staticmethod
    def _not_a_list(answer: ProviderAnswer) -> ConnectionCheck:
        return ConnectionCheck(
            listing=ListingState.FAILED,
            credentials=CredentialCheck.NOT_CHECKED,
            reachable=True,
            detail='Answered, but not with a model list',
            latency_ms=answer.latency_ms,
        )
