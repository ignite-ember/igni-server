"""A connection's maximum output holds every request routed to it, on both chat routes.

A request asking for more than the connection allows is sent with the
connection's maximum instead, so the provider never refuses it for asking
too much; one asking for less, or for nothing at all, goes as it was sent.
A connection with no maximum of its own leaves every request alone.
"""

from __future__ import annotations

import json
from unittest.mock import patch

from cryptography.fernet import Fernet
import httpx
import pytest

from app.config import settings
from app.services.ai.backend import BackendLease, InferenceBackend
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.messages.upstream import MessagesUpstream
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind
from tests.chat_proxy import NO_BACKOFF, on_transport, pools, SpyPool, sse, UsageRows
from tests.cloud_fakes import FakeCloud, ScriptedProvider
from tests.conftest import auth_header, create_org, create_user, make_token

pytestmark = pytest.mark.anyio

_COMPLETION = {
    'id': 'c',
    'object': 'chat.completion',
    'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'hi'}, 'finish_reason': 'stop'}],
    'usage': {'prompt_tokens': 1, 'completion_tokens': 1, 'total_tokens': 2},
}
_MESSAGE = {'type': 'message', 'content': [], 'usage': {'input_tokens': 1, 'output_tokens': 1}}
_MESSAGES_BODY = {'model': 'claude', 'messages': [{'role': 'user', 'content': 'hi'}]}
_GPU = BackendLease(lease_id='l', backend_id='gpu', base_url='http://node.invalid/v1', model='fake-model')
_CLAUDE = BackendLease(
    lease_id='l',
    backend_id='claude',
    base_url='https://api.anthropic.com',
    model='claude',
    kind=BackendKind.ANTHROPIC,
    auth=AuthMethod.API_KEY,
    api_key='sk-ant',
)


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
    """`/chat/completions` over one node whose lease is *on*; returns each body the node was sent."""

    def build(*, on: BackendLease, stream: bool = False) -> list[dict]:
        sent: list[dict] = []

        def node(request: httpx.Request) -> httpx.Response:
            sent.append(json.loads(request.content))
            if stream:
                return httpx.Response(200, text=f'{sse("hi")}\n\ndata: [DONE]\n\n')
            return httpx.Response(200, json=_COMPLETION)

        pool = SpyPool(on=on)
        services = ChatServices(upstream=on_transport(node), retry=NO_BACKOFF, usage_db=UsageRows())
        app.dependency_overrides[chat_services] = lambda: services
        patcher = patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: pool)
        patcher.start()
        built.append(patcher)
        return sent

    built: list = []
    yield build
    for patcher in built:
        patcher.stop()
    app.dependency_overrides.pop(chat_services, None)


@pytest.fixture
def messages(app):
    """`/messages` over one Claude backend whose lease is *on*; returns the provider that records what it got."""

    def build(*answers: httpx.Response, on: BackendLease) -> ScriptedProvider:
        provider = ScriptedProvider(*answers)
        upstream = MessagesUpstream(credentials=FakeCloud().credentials(), client_factory=provider)
        services = ChatServices(pools=pools(SpyPool(on=on)), messages_upstream=upstream, retry=NO_BACKOFF)  # type: ignore[arg-type]
        app.dependency_overrides[chat_services] = lambda: services
        return provider

    yield build
    app.dependency_overrides.pop(chat_services, None)


def _capped(lease: BackendLease, maximum: int | None) -> BackendLease:
    return lease.model_copy(update={'max_output_tokens': maximum})


def _chat_body(**extra) -> dict:
    return {'model': 'fake-model', 'messages': [{'role': 'user', 'content': 'hi'}], **extra}


class TestTheChatRoute:
    async def test_a_request_asking_for_more_is_held_to_the_maximum(self, client, headers, chat):
        sent = chat(on=_capped(_GPU, 4096))

        resp = await client.post('/chat/completions', headers=headers, json=_chat_body(max_tokens=100_000))

        assert resp.status_code == 200, resp.text
        assert sent[0]['max_tokens'] == 4096

    async def test_a_stream_asking_for_more_is_held_too(self, client, headers, chat):
        sent = chat(on=_capped(_GPU, 4096), stream=True)

        resp = await client.post('/chat/completions', headers=headers, json=_chat_body(max_tokens=100_000, stream=True))

        assert resp.status_code == 200, resp.text
        assert sent[0]['max_tokens'] == 4096

    async def test_max_completion_tokens_is_held_as_well(self, client, headers, chat):
        sent = chat(on=_capped(_GPU, 4096))

        await client.post('/chat/completions', headers=headers, json=_chat_body(max_completion_tokens=50_000))

        assert sent[0]['max_completion_tokens'] == 4096

    async def test_a_request_asking_for_less_goes_as_sent(self, client, headers, chat):
        sent = chat(on=_capped(_GPU, 4096))

        await client.post('/chat/completions', headers=headers, json=_chat_body(max_tokens=1000))

        assert sent[0]['max_tokens'] == 1000

    async def test_a_request_asking_for_nothing_is_left_alone(self, client, headers, chat):
        sent = chat(on=_capped(_GPU, 4096))

        await client.post('/chat/completions', headers=headers, json=_chat_body())

        assert 'max_tokens' not in sent[0]
        assert 'max_completion_tokens' not in sent[0]

    async def test_a_connection_with_no_maximum_leaves_it_alone(self, client, headers, chat):
        sent = chat(on=_capped(_GPU, None))

        await client.post('/chat/completions', headers=headers, json=_chat_body(max_tokens=100_000))

        assert sent[0]['max_tokens'] == 100_000


class TestTheMessagesRoute:
    async def test_a_request_asking_for_more_is_held_to_the_maximum(self, client, headers, messages):
        provider = messages(httpx.Response(200, json=_MESSAGE), on=_capped(_CLAUDE, 64_000))

        resp = await client.post('/messages', headers=headers, json={**_MESSAGES_BODY, 'max_tokens': 128_000})

        assert resp.status_code == 200, resp.text
        assert json.loads(provider.sent[0].content)['max_tokens'] == 64_000

    async def test_a_stream_asking_for_more_is_held_too(self, client, headers, messages):
        events = 'event: message_stop\ndata: {"type": "message_stop"}\n\n'
        provider = messages(httpx.Response(200, text=events), on=_capped(_CLAUDE, 64_000))

        resp = await client.post(
            '/messages', headers=headers, json={**_MESSAGES_BODY, 'max_tokens': 128_000, 'stream': True}
        )

        assert resp.status_code == 200, resp.text
        assert json.loads(provider.sent[0].content)['max_tokens'] == 64_000

    async def test_a_request_asking_for_less_goes_as_sent(self, client, headers, messages):
        provider = messages(httpx.Response(200, json=_MESSAGE), on=_capped(_CLAUDE, 64_000))

        await client.post('/messages', headers=headers, json={**_MESSAGES_BODY, 'max_tokens': 2000})

        assert json.loads(provider.sent[0].content)['max_tokens'] == 2000

    async def test_a_connection_with_no_maximum_leaves_it_alone(self, client, headers, messages):
        provider = messages(httpx.Response(200, json=_MESSAGE), on=_capped(_CLAUDE, None))

        await client.post('/messages', headers=headers, json={**_MESSAGES_BODY, 'max_tokens': 128_000})

        assert json.loads(provider.sent[0].content)['max_tokens'] == 128_000


def test_a_lease_carries_its_connections_maximum():
    backend = InferenceBackend(id='b', base_url='http://b.internal/v1', models=['m'], max_output_tokens=4096)

    assert BackendLease.for_backend(backend, lease_id='l', model='m').max_output_tokens == 4096
