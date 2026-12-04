"""A provider's 429 reaches the caller with the wait the provider asked for, once.

Azure answered 429 with "Please wait 60 seconds before retrying". With one
connection configured, the server "failed over" to that same connection
three times within a second, then told the caller `Retry-After: 30`,
whatever the provider had said. Now the only node that just answered 429
is not asked again at once, and the provider's own wait (its header, or
the wait its message names) is the `Retry-After` the caller gets and the
sentence names. Another node is still tried when there is one.
"""

from __future__ import annotations

from dataclasses import dataclass
import json

from cryptography.fernet import Fernet
from fastapi import HTTPException
import httpx
import pytest

from app.config import settings
from app.services.ai.backend import BackendLease
from app.services.ai.chat.errors import UpstreamRefusal
from app.services.ai.chat.refusals import ChatRefusals
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.messages.upstream import MessagesUpstream
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind
from app.services.ai.upstream import UpstreamError
from tests.chat_proxy import completions, context, drain, NO_BACKOFF, on_transport, pools, SpyPool, streamer
from tests.cloud_fakes import FakeCloud
from tests.conftest import auth_header, create_org, create_user, make_token

_COMPLETION = {'id': 'done', 'object': 'chat.completion', 'choices': [], 'usage': {}}
_AZURE_429 = {'error': {'code': '429', 'message': 'Please wait 60 seconds before retrying.'}}


@dataclass
class OneNodePool(SpyPool):
    """A pool with one node: a failover is handed the same node back."""

    async def acquire(self, user_id: str, **kwargs) -> BackendLease:  # type: ignore[override]
        held = await super().acquire(user_id, **kwargs)
        return held.model_copy(update={'backend_id': 'node-1'})


def _node(*answers: httpx.Response):
    calls: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return answers[min(len(calls) - 1, len(answers) - 1)]

    return on_transport(answer), calls


async def test_the_only_node_is_not_asked_again_after_a_429() -> None:
    upstream, calls = _node(httpx.Response(429, headers={'retry-after': '75'}, json={'error': {'message': 'busy'}}))

    with pytest.raises(UpstreamRefusal) as refused:
        await completions(upstream).complete(context(OneNodePool()))

    assert len(calls) == 1
    assert (refused.value.status_code, refused.value.retry_after) == (429, 75)


async def test_another_node_is_still_tried_after_a_429() -> None:
    upstream, calls = _node(httpx.Response(429, json=_AZURE_429), httpx.Response(200, json=_COMPLETION))

    answer = await completions(upstream).complete(context(SpyPool()))

    assert answer.id == 'done'
    assert len(calls) == 2


async def test_a_streamed_429_on_the_only_node_ends_once_naming_the_wait() -> None:
    upstream, calls = _node(httpx.Response(429, headers={'retry-after': '45'}, json={'error': {'message': 'busy'}}))

    frames = await drain(streamer(upstream).open(context(OneNodePool())).frames())

    assert len(calls) == 1
    error = json.loads(next(f for f in frames if '"error"' in f).removeprefix('data: ').strip())
    assert 'Please wait 45 seconds before retrying.' in error['error']['message']


def test_the_retry_after_header_is_the_callers() -> None:
    refusal = UpstreamRefusal(UpstreamError(429, b'', {'Retry-After': '60'}))

    with pytest.raises(HTTPException) as raised, ChatRefusals():
        raise refusal

    assert raised.value.headers == {'Retry-After': '60'}
    assert raised.value.detail == 'Every inference node is at capacity. Please wait 60 seconds before retrying.'


def test_the_wait_a_message_names_is_the_callers() -> None:
    refusal = UpstreamRefusal(UpstreamError(429, json.dumps(_AZURE_429)))

    assert refusal.retry_after == 60


def test_milliseconds_are_rounded_up_to_whole_seconds() -> None:
    assert UpstreamRefusal(UpstreamError(429, b'', {'retry-after-ms': '1500'})).retry_after == 2


def test_without_a_wait_the_server_says_its_own() -> None:
    refusal = UpstreamRefusal(UpstreamError(429, b''))

    assert refusal.retry_after == 30
    assert refusal.detail == 'Every inference node is at capacity. Please retry shortly.'


_CLAUDE = BackendLease(
    lease_id='l',
    backend_id='foundry',
    base_url='https://api.anthropic.com',
    model='claude',
    kind=BackendKind.ANTHROPIC,
    auth=AuthMethod.API_KEY,
    api_key='sk-ant',
)
_MESSAGES_BODY = {'model': 'claude', 'max_tokens': 64, 'messages': [{'role': 'user', 'content': 'hi'}]}
_ANTHROPIC_429 = {'type': 'error', 'error': {'type': 'rate_limit_error', 'message': 'Rate limited.'}}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def token(db) -> str:
    await create_user(db, user_id='ada', email='ada@test.com')
    org = await create_org(db, owner_user_id='ada', slug='acme', display_name='Acme')
    return make_token('ada', org_id=str(org.id))


@pytest.fixture
def one_claude(app):
    """`/v1/messages` over one Claude backend answering 429 with a 20-second wait; the calls it got."""
    calls: list[httpx.Request] = []

    def provider(**_kw):
        def answer(request: httpx.Request) -> httpx.Response:
            calls.append(request)
            return httpx.Response(429, headers={'retry-after': '20'}, json=_ANTHROPIC_429)

        return httpx.AsyncClient(transport=httpx.MockTransport(answer))

    upstream = MessagesUpstream(credentials=FakeCloud().credentials(), client_factory=provider)
    pool = OneNodePool(acquired=[], on=_CLAUDE)
    services = ChatServices(pools=pools(pool), messages_upstream=upstream, retry=NO_BACKOFF)  # type: ignore[arg-type]
    app.dependency_overrides[chat_services] = lambda: services
    yield calls
    app.dependency_overrides.pop(chat_services, None)


async def test_a_message_on_the_only_backend_is_refused_once_with_its_wait(client, token, one_claude) -> None:
    response = await client.post('/messages', headers=auth_header(token), json=_MESSAGES_BODY)

    assert response.status_code == 429
    assert response.headers['Retry-After'] == '20'
    assert len(one_claude) == 1


async def test_a_streamed_message_on_the_only_backend_ends_once_naming_the_wait(client, token, one_claude) -> None:
    response = await client.post('/messages', headers=auth_header(token), json={**_MESSAGES_BODY, 'stream': True})

    assert 'Please wait 20 seconds before retrying.' in response.text
    assert len(one_claude) == 1
