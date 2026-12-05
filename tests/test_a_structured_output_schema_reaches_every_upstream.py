"""A workflow `agent()` call's schema reaches the provider as igni-core sent it, whoever serves the model.

igni-core 1.0.18 sends a schema as OpenAI's `response_format` to
`/v1/chat/completions`, or as Anthropic's `output_format` with the
`structured-outputs-2025-11-13` beta to `/v1/messages` (`output_config.format`
once it is generally available). These tests drive both routes over every
upstream kind and read what the provider was sent: the field, unchanged, and
on the Messages route the beta, in the header or (Bedrock) the body.
"""

from __future__ import annotations

import json
from unittest.mock import patch

from cryptography.fernet import Fernet
import httpx
import pytest

from app.config import settings
from app.services.ai.backend import BackendLease
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.chat.upstream_client import UpstreamChatClient
from app.services.ai.messages.upstream import MessagesUpstream
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind
from tests.chat_proxy import NO_BACKOFF, pools, SpyPool, sse, UsageRows
from tests.cloud_fakes import FakeCloud, ScriptedProvider
from tests.conftest import auth_header, create_org, create_user, make_token

pytestmark = pytest.mark.anyio

_SCHEMA = {
    'type': 'object',
    'properties': {'verdict': {'type': 'string', 'enum': ['pass', 'fail']}},
    'required': ['verdict'],
    'additionalProperties': False,
}
_RESPONSE_FORMAT = {'type': 'json_schema', 'json_schema': {'name': 'workflow_result', 'schema': _SCHEMA}}
_OUTPUT_FORMAT = {'type': 'json_schema', 'schema': _SCHEMA}
_BETA = 'structured-outputs-2025-11-13'
_COMPLETION = {
    'id': 'c',
    'object': 'chat.completion',
    'choices': [
        {'index': 0, 'message': {'role': 'assistant', 'content': '{"verdict": "pass"}'}, 'finish_reason': 'stop'}
    ],
    'usage': {'prompt_tokens': 1, 'completion_tokens': 1, 'total_tokens': 2},
}
_MESSAGE = {'type': 'message', 'content': [], 'usage': {'input_tokens': 1, 'output_tokens': 1}}


def _lease(kind: BackendKind, auth: AuthMethod, base_url: str, **fields: object) -> BackendLease:
    return BackendLease.model_validate(
        {'lease_id': 'l', 'backend_id': 'b', 'base_url': base_url, 'model': 'm', 'kind': kind, 'auth': auth, **fields}
    )


_CHAT_UPSTREAMS = {
    'vllm': _lease(BackendKind.OPENAI, AuthMethod.NONE, 'http://node.invalid/v1'),
    'openai': _lease(BackendKind.OPENAI, AuthMethod.API_KEY, 'https://api.openai.com/v1', api_key='sk'),
    'azure-openai-key': _lease(
        BackendKind.AZURE_OPENAI, AuthMethod.API_KEY, 'https://res.openai.azure.com/openai/v1', api_key='k'
    ),
    'azure-foundry-entra': _lease(
        BackendKind.AZURE_OPENAI,
        AuthMethod.MANAGED_IDENTITY,
        'https://res.services.ai.azure.com/openai/v1',
        auth_settings={'client_id': 'c'},
    ),
    'vertex-openai': _lease(
        BackendKind.VERTEX_OPENAI,
        AuthMethod.AMBIENT,
        'https://europe-west4-aiplatform.googleapis.com/v1/projects/p/locations/europe-west4/endpoints/openapi',
        project='p',
        region='europe-west4',
    ),
}
_MESSAGES_UPSTREAMS = {
    'anthropic': _lease(BackendKind.ANTHROPIC, AuthMethod.API_KEY, 'https://api.anthropic.com', api_key='sk-ant'),
    'azure-foundry-claude': _lease(
        BackendKind.AZURE_ANTHROPIC, AuthMethod.API_KEY, 'https://res.services.ai.azure.com/anthropic', api_key='k'
    ),
    'vertex-claude': _lease(
        BackendKind.VERTEX_ANTHROPIC,
        AuthMethod.AMBIENT,
        'https://europe-west4-aiplatform.googleapis.com/v1/projects/p/locations/europe-west4/publishers/anthropic/models',
        project='p',
    ),
    'bedrock-claude': _lease(
        BackendKind.BEDROCK,
        AuthMethod.AMBIENT,
        'https://bedrock-runtime.eu-central-1.amazonaws.com',
        region='eu-central-1',
    ),
}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def headers(db) -> dict[str, str]:
    await create_user(db, user_id='ada', email='ada@test.com')
    org = await create_org(db, owner_user_id='ada', slug='acme', display_name='Acme')
    return auth_header(make_token('ada', org_id=str(org.id)))


@pytest.fixture
def chat(app):
    """`/chat/completions` over one upstream whose lease is *on*; returns the provider that records what it got."""
    patchers: list = []

    def build(*, on: BackendLease, stream: bool) -> ScriptedProvider:
        answer = (
            httpx.Response(200, text=f'{sse("{}")}\n\ndata: [DONE]\n\n')
            if stream
            else httpx.Response(200, json=_COMPLETION)
        )
        provider = ScriptedProvider(answer)
        upstream = UpstreamChatClient(
            credentials=FakeCloud().credentials(), client_factory=provider, complete_timeout=5
        )
        services = ChatServices(upstream=upstream, retry=NO_BACKOFF, usage_db=UsageRows())
        app.dependency_overrides[chat_services] = lambda: services
        patcher = patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: SpyPool(on=on))
        patcher.start()
        patchers.append(patcher)
        return provider

    yield build
    for patcher in patchers:
        patcher.stop()
    app.dependency_overrides.pop(chat_services, None)


@pytest.fixture
def messages(app):
    """`/messages` over one Claude upstream whose lease is *on*; returns the provider that records what it got."""

    def build(answer: httpx.Response, *, on: BackendLease) -> ScriptedProvider:
        provider = ScriptedProvider(answer)
        upstream = MessagesUpstream(credentials=FakeCloud().credentials(), client_factory=provider)
        services = ChatServices(pools=pools(SpyPool(on=on)), messages_upstream=upstream, retry=NO_BACKOFF)  # type: ignore[arg-type]
        app.dependency_overrides[chat_services] = lambda: services
        return provider

    yield build
    app.dependency_overrides.pop(chat_services, None)


@pytest.mark.parametrize('stream', [False, True], ids=['complete', 'stream'])
@pytest.mark.parametrize('upstream', list(_CHAT_UPSTREAMS))
async def test_response_format_reaches_every_chat_upstream_unchanged(client, headers, chat, upstream, stream):
    provider = chat(on=_CHAT_UPSTREAMS[upstream], stream=stream)

    resp = await client.post(
        '/chat/completions',
        headers=headers,
        json={
            'model': 'm',
            'messages': [{'role': 'user', 'content': 'judge'}],
            'response_format': _RESPONSE_FORMAT,
            'stream': stream,
        },
    )

    assert resp.status_code == 200, resp.text
    assert json.loads(provider.sent[0].content)['response_format'] == _RESPONSE_FORMAT


def _sent_beta(upstream: str, request: httpx.Request) -> list[str]:
    """The betas the provider was asked for: Bedrock's in its body, every other kind's in the header."""
    if upstream == 'bedrock-claude':
        return json.loads(request.content).get('anthropic_beta', [])
    return [beta for beta in request.headers.get('anthropic-beta', '').split(',') if beta]


@pytest.mark.parametrize('upstream', list(_MESSAGES_UPSTREAMS))
async def test_output_format_and_its_beta_reach_every_claude_upstream(client, headers, messages, upstream):
    provider = messages(httpx.Response(200, json=_MESSAGE), on=_MESSAGES_UPSTREAMS[upstream])

    resp = await client.post(
        '/messages',
        headers={**headers, 'anthropic-beta': _BETA},
        json={
            'model': 'm',
            'max_tokens': 256,
            'messages': [{'role': 'user', 'content': 'judge'}],
            'output_format': _OUTPUT_FORMAT,
        },
    )

    assert resp.status_code == 200, resp.text
    sent = provider.sent[0]
    assert (json.loads(sent.content)['output_format'], _sent_beta(upstream, sent)) == (_OUTPUT_FORMAT, [_BETA])


@pytest.mark.parametrize('upstream', list(_MESSAGES_UPSTREAMS))
async def test_the_general_output_config_format_reaches_every_claude_upstream(client, headers, messages, upstream):
    provider = messages(httpx.Response(200, json=_MESSAGE), on=_MESSAGES_UPSTREAMS[upstream])
    output_config = {'format': _OUTPUT_FORMAT, 'effort': 'high'}

    resp = await client.post(
        '/messages',
        headers=headers,
        json={
            'model': 'm',
            'max_tokens': 256,
            'messages': [{'role': 'user', 'content': 'judge'}],
            'output_config': output_config,
        },
    )

    assert resp.status_code == 200, resp.text
    assert json.loads(provider.sent[0].content)['output_config'] == output_config
