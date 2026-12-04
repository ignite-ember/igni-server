"""Claude on Bedrock: the region's inference profiles and foundation models, signed with the backend's keys.

Bedrock's control plane is ``bedrock.{region}.amazonaws.com``, beside the
``bedrock-runtime`` host requests go to. A private (VPC) endpoint has no
control-plane twin to derive, so its models are typed. Keys that may not
list (``AccessDeniedException``) are good keys: the connection is "not
listable", not refused.
"""

from __future__ import annotations

import asyncio
import time
from urllib.parse import quote, urlencode

from app.services.ai.backend import InferenceBackend
from app.services.ai.messages.calls import sigv4
from app.services.ai.provider_models.aws_error import AwsError
from app.services.ai.provider_models.bedrock_listing import BedrockListing
from app.services.ai.provider_models.constants import BEDROCK_PROVIDER, LISTING_PAGE_SIZE, MAX_LISTING_PAGES
from app.services.ai.provider_models.enums import CredentialCheck, ListingState
from app.services.ai.provider_models.errors import ProviderUnreachable
from app.services.ai.provider_models.model_lister import ModelLister
from app.services.ai.provider_models.provider_http import ProviderHttp
from app.services.ai.provider_models.schemas import ConnectionCheck, ListedModel, ProviderAnswer
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.aws import AwsKeys
from app.services.ai.providers.tokens import CredentialUnavailable
from app.services.ai.upstream_reason import UpstreamReason

#: Said when the keys are good but may list neither.
_DENIED = (
    "These credentials may not list Bedrock's models (bedrock:ListInferenceProfiles, "
    'bedrock:ListFoundationModels): add each model by its id and test it'
)
#: Said for a private endpoint.
_PRIVATE = 'A private Bedrock endpoint has no model listing beside it: add each model by its id and test it'


class BedrockModelLister(ModelLister):
    """Asks both listings at once and keeps what either answered; a health check asks one profile."""

    async def ask(self, backend: InferenceBackend, *, brief: bool = False) -> ConnectionCheck:
        control = self._control_url(backend)
        if control is None:
            return ConnectionCheck(
                listing=ListingState.NOT_LISTABLE, credentials=CredentialCheck.NOT_CHECKED, detail=_PRIVATE
            )
        try:
            keys = await self._credentials.aws(backend.signer)
        except CredentialUnavailable:
            label = (backend.auth or AuthMethod.NONE).label
            return ConnectionCheck(
                listing=ListingState.FAILED,
                credentials=CredentialCheck.REFUSED,
                detail=f'Could not get credentials with {label}',
            )
        http = self._http(brief=brief)
        started = time.monotonic()
        try:
            if brief:
                answers = [
                    await self._profiles(
                        http, keys=keys, region=backend.region or '', control=control, pages=1, page_size=1
                    )
                ]
            else:
                answers = list(
                    await asyncio.gather(
                        self._profiles(http, keys=keys, region=backend.region or '', control=control),
                        self._foundation_models(http, keys=keys, region=backend.region or '', control=control),
                    )
                )
        except ProviderUnreachable as exc:
            return self._unreachable(exc.detail)
        return self._combined(answers, latency_ms=(time.monotonic() - started) * 1000)

    @staticmethod
    def _control_url(backend: InferenceBackend) -> str | None:
        """The region's control plane, when the backend calls the region's public runtime host."""
        region = backend.region or ''
        if backend.base_url.rstrip('/') != f'https://bedrock-runtime.{region}.amazonaws.com':
            return None
        return f'https://bedrock.{region}.amazonaws.com'

    async def _profiles(
        self,
        http: ProviderHttp,
        *,
        keys: AwsKeys,
        region: str,
        control: str,
        pages: int = MAX_LISTING_PAGES,
        page_size: int = LISTING_PAGE_SIZE,
    ) -> list[ListedModel] | ProviderAnswer:
        """Every page of `ListInferenceProfiles`, or the answer that refused."""
        found: list[ListedModel] = []
        token: str | None = None
        for _ in range(pages):
            query: dict[str, object] = {'maxResults': page_size, **({'nextToken': token} if token else {})}
            answer = await self._get(http, keys=keys, region=region, url=f'{control}/inference-profiles', query=query)
            if answer.status_code != 200:
                return answer
            found += BedrockListing.profiles(answer.payload())
            token = BedrockListing.next_token(answer.payload())
            if token is None:
                break
        return found

    async def _foundation_models(
        self, http: ProviderHttp, *, keys: AwsKeys, region: str, control: str
    ) -> list[ListedModel] | ProviderAnswer:
        """`ListFoundationModels` for Anthropic's text models (not paginated), or the answer that refused."""
        query: dict[str, object] = {'byOutputModality': 'TEXT', 'byProvider': BEDROCK_PROVIDER}
        answer = await self._get(http, keys=keys, region=region, url=f'{control}/foundation-models', query=query)
        if answer.status_code != 200:
            return answer
        return BedrockListing.foundation_models(answer.payload())

    @staticmethod
    async def _get(
        http: ProviderHttp, *, keys: AwsKeys, region: str, url: str, query: dict[str, object]
    ) -> ProviderAnswer:
        """A GET signed over exactly the query sent, encoded as SigV4 canonicalises it."""
        addressed = f'{url}?{urlencode(sorted(query.items()), quote_via=quote, safe="")}'
        headers = sigv4(
            keys=keys, region=region, url=addressed, headers={'accept': 'application/json'}, content=b'', method='GET'
        )
        return await http.send('GET', addressed, headers=headers)

    @staticmethod
    def _combined(answers: list[list[ListedModel] | ProviderAnswer], *, latency_ms: float) -> ConnectionCheck:
        """What both listings came to: any list wins, then refused keys, then denied keys, then the error."""
        refusals = [answer for answer in answers if isinstance(answer, ProviderAnswer)]
        listed = [answer for answer in answers if not isinstance(answer, ProviderAnswer)]
        refused = next((answer for answer in refusals if AwsError(answer).bad_credentials), None)
        if refused is not None:
            return ConnectionCheck(
                listing=ListingState.FAILED,
                credentials=CredentialCheck.REFUSED,
                reachable=True,
                detail=f'AWS refused the credentials{BedrockModelLister._said(refused)}',
                latency_ms=latency_ms,
            )
        if listed:
            models = list({model.id: model for found in listed for model in found}.values())
            return ConnectionCheck(
                listing=ListingState.LISTED,
                credentials=CredentialCheck.ACCEPTED,
                reachable=True,
                models=models,
                latency_ms=latency_ms,
            )
        if all(AwsError(answer).access_denied for answer in refusals):
            return ConnectionCheck(
                listing=ListingState.NOT_LISTABLE,
                credentials=CredentialCheck.ACCEPTED,
                reachable=True,
                detail=_DENIED,
                latency_ms=latency_ms,
            )
        failed = next(answer for answer in refusals if not AwsError(answer).access_denied)
        return ConnectionCheck(
            listing=ListingState.FAILED,
            credentials=CredentialCheck.NOT_CHECKED,
            reachable=True,
            detail=f'Bedrock answered {failed.status_code}{BedrockModelLister._said(failed)}',
            latency_ms=latency_ms,
        )

    @staticmethod
    def _said(answer: ProviderAnswer) -> str:
        reason = UpstreamReason.of(answer.body)
        return f': {reason.message}' if reason is not None else ''
