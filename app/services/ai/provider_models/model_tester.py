"""One request for one output token to one model, sent the way the proxy sends a real one.

The call is addressed and signed by the same classes the chat and Messages
routes use (`ProviderCalls`, `MessagesCalls`), so a model that passes here
is called the same way by real traffic: an Azure deployment by its
`api-key` or Entra token, Claude on Vertex by ``:rawPredict``, on Bedrock
by ``/model/{id}/invoke`` signed with SigV4. A token the provider refuses
is renewed once, as the proxy does, before the refusal counts.
"""

from __future__ import annotations

import json

import httpx

from app.api.base_v1.schema.messages import MessagesRequest
from app.services.ai.backend import BackendLease, InferenceBackend
from app.services.ai.messages.calls import CallerHeaders, MessagesCalls
from app.services.ai.provider_models.constants import MODEL_TEST_TIMEOUT_SECONDS, PROBE_MAX_TOKENS, PROBE_PROMPT
from app.services.ai.provider_models.enums import ModelTestOutcome
from app.services.ai.provider_models.errors import ProviderUnreachable
from app.services.ai.provider_models.model_refusal import ModelRefusal
from app.services.ai.provider_models.provider_http import ClientFactory, ProviderHttp
from app.services.ai.provider_models.schemas import ModelTestResult, ProviderAnswer
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.calls import ProviderCalls
from app.services.ai.providers.credentials import CloudCredentials
from app.services.ai.providers.kinds import Wire
from app.services.ai.upstream import UpstreamCredentialsUnavailable

#: The lease a test holds: no slot is taken, so it releases nothing.
_TEST_LEASE = 'model-test'


class ModelTester:
    """Tests one model by its provider id on a backend, with the backend's credentials."""

    def __init__(
        self,
        *,
        credentials: CloudCredentials,
        client_factory: ClientFactory = httpx.AsyncClient,
        timeout: float = MODEL_TEST_TIMEOUT_SECONDS,
    ) -> None:
        self._credentials = credentials
        self._http = ProviderHttp(timeout=timeout, client_factory=client_factory)
        self._chat = ProviderCalls(credentials)
        self._messages = MessagesCalls(credentials)

    async def test(self, backend: InferenceBackend, *, model: str) -> ModelTestResult:
        """Whether *model*, the provider's own id, answers on *backend*: sent as given, never renamed."""
        lease = BackendLease.for_backend(
            backend.model_copy(update={'model_ids': {}}), lease_id=_TEST_LEASE, model=model
        )
        try:
            answer = await self._attempt(lease, model=model)
            if answer.status_code in (401, 403) and lease.renews_token:
                self._credentials.invalidate(lease.signer)
                answer = await self._attempt(lease, model=model)
        except UpstreamCredentialsUnavailable:
            label = (backend.auth or AuthMethod.NONE).label
            return ModelTestResult(
                model=model, outcome=ModelTestOutcome.BAD_CREDENTIALS, message=f'Could not get credentials with {label}'
            )
        except ProviderUnreachable as exc:
            return ModelTestResult(model=model, outcome=ModelTestOutcome.UNREACHABLE, message=exc.detail)
        if answer.status_code == 200:
            return ModelTestResult(
                model=model, outcome=ModelTestOutcome.OK, latency_ms=answer.latency_ms, status_code=200
            )
        refusal = ModelRefusal(answer, kind=backend.kind)
        return ModelTestResult(
            model=model,
            outcome=refusal.outcome,
            latency_ms=answer.latency_ms,
            status_code=answer.status_code,
            message=refusal.message,
        )

    async def _attempt(self, lease: BackendLease, *, model: str) -> ProviderAnswer:
        if lease.kind.wire is Wire.ANTHROPIC:
            return await self._claude(lease, model=model)
        answer = await self._completion(lease, model=model, limit='max_tokens')
        if ModelRefusal(answer, kind=lease.kind).wants_max_completion_tokens:
            answer = await self._completion(lease, model=model, limit='max_completion_tokens')
        return answer

    async def _completion(self, lease: BackendLease, *, model: str, limit: str) -> ProviderAnswer:
        """A chat completion asking for one token, under *limit*: the name the model takes for it."""
        body = {'model': model, 'messages': [{'role': 'user', 'content': PROBE_PROMPT}], limit: PROBE_MAX_TOKENS}
        call = await self._chat.prepare(lease, body=body)
        return await self._http.send('POST', call.url, headers=call.headers, content=json.dumps(call.body).encode())

    async def _claude(self, lease: BackendLease, *, model: str) -> ProviderAnswer:
        """A Messages request asking for one token."""
        request = MessagesRequest(
            model=model, messages=[{'role': 'user', 'content': PROBE_PROMPT}], max_tokens=PROBE_MAX_TOKENS
        )
        call = await self._messages.prepare(lease, request=request, stream=False, asked=CallerHeaders())
        return await self._http.send('POST', call.url, headers=call.headers, content=call.content)
