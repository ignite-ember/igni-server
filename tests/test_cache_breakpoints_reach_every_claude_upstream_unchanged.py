"""Prompt-cache breakpoints reach every Claude upstream as igni-core sent them.

igni-core marks the tool list, the system prompt and the conversation with
`cache_control` (five minutes, or `ttl: "1h"`) and Claude's cache keys each
entry on the exact prefix before it. So `/messages` must hand every
upstream kind — Anthropic's API, Foundry, Vertex AI and Bedrock — each
breakpoint where it was, with its TTL, the top-level automatic form too,
and must send the same request as the same bytes every time: a prefix that
changes on the way never reads from the cache.
"""

from __future__ import annotations

import copy
import json
from typing import Any

from cryptography.fernet import Fernet
import httpx
import pytest

from app.config import settings
from app.services.ai.backend import BackendLease
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.messages.upstream import MessagesUpstream
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind
from tests.chat_proxy import NO_BACKOFF, pools, SpyPool
from tests.cloud_fakes import FakeCloud, ScriptedProvider
from tests.conftest import auth_header, create_org, create_user, make_token

pytestmark = pytest.mark.anyio

HOUR = {'type': 'ephemeral', 'ttl': '1h'}
FIVE = {'type': 'ephemeral'}
_MESSAGE = {
    'type': 'message',
    'content': [{'type': 'text', 'text': 'ok'}],
    'usage': {'input_tokens': 3, 'cache_read_input_tokens': 900, 'cache_creation_input_tokens': 40, 'output_tokens': 2},
}
_STREAM = (
    'event: message_start\ndata: {"type": "message_start", "message": {"type": "message", "content": [], '
    '"usage": {"input_tokens": 3, "cache_read_input_tokens": 900, "cache_creation_input_tokens": 40}}}\n\n'
    'event: message_delta\ndata: {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, '
    '"usage": {"output_tokens": 2}}\n\n'
    'event: message_stop\ndata: {"type": "message_stop"}\n\n'
)

#: A coding step as igni-core sends it: tools and system for an hour, the conversation's two breakpoints.
_BODY: dict[str, Any] = {
    'model': 'm',
    'max_tokens': 256,
    'tools': [
        {'name': 'read_file', 'input_schema': {'type': 'object', 'properties': {'path': {'type': 'string'}}}},
        {'name': 'grep', 'input_schema': {'type': 'object'}, 'cache_control': HOUR},
    ],
    'system': [{'type': 'text', 'text': 'You are igni.', 'cache_control': HOUR}],
    'messages': [
        {'role': 'user', 'content': [{'type': 'text', 'text': 'fix it', 'cache_control': HOUR}]},
        {
            'role': 'assistant',
            'content': [
                {'type': 'text', 'text': 'Reading.'},
                {'type': 'tool_use', 'id': 'toolu_1', 'name': 'read_file', 'input': {'path': 'a.py', 'line': None}},
            ],
        },
        {
            'role': 'user',
            'content': [
                {'type': 'tool_result', 'tool_use_id': 'toolu_1', 'content': 'print(1)', 'cache_control': HOUR}
            ],
        },
    ],
}


def _lease(kind: BackendKind, auth: AuthMethod, base_url: str, **fields: object) -> BackendLease:
    return BackendLease.model_validate(
        {'lease_id': 'l', 'backend_id': 'b', 'base_url': base_url, 'model': 'm', 'kind': kind, 'auth': auth, **fields}
    )


_UPSTREAMS = {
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
def messages(app):
    """`/messages` over one Claude upstream whose lease is *on*; returns the provider that records what it got."""

    def build(*answers: httpx.Response, on: BackendLease) -> ScriptedProvider:
        provider = ScriptedProvider(*answers)
        upstream = MessagesUpstream(credentials=FakeCloud().credentials(), client_factory=provider)
        services = ChatServices(pools=pools(SpyPool(on=on)), messages_upstream=upstream, retry=NO_BACKOFF)  # type: ignore[arg-type]
        app.dependency_overrides[chat_services] = lambda: services
        return provider

    yield build
    app.dependency_overrides.pop(chat_services, None)


def _answer(stream: bool) -> httpx.Response:
    if stream:
        return httpx.Response(200, text=_STREAM, headers={'content-type': 'text/event-stream'})
    return httpx.Response(200, json=_MESSAGE)


def _cached_parts(body: dict[str, Any]) -> dict[str, Any]:
    return {key: body.get(key) for key in ('tools', 'system', 'messages', 'cache_control')}


@pytest.mark.parametrize('upstream', ['anthropic', 'azure-foundry-claude', 'vertex-claude'])
async def test_every_breakpoint_and_its_ttl_reach_the_upstream_where_they_were(client, headers, messages, upstream):
    provider = messages(_answer(False), on=_UPSTREAMS[upstream])

    resp = await client.post('/messages', headers=headers, json=_BODY)

    assert resp.status_code == 200, resp.text
    assert _cached_parts(json.loads(provider.sent[0].content)) == _cached_parts(_BODY)


async def test_bedrock_gets_them_in_its_invoke_body(client, headers, messages):
    provider = messages(_answer(False), on=_UPSTREAMS['bedrock-claude'])

    resp = await client.post('/messages', headers=headers, json=_BODY)

    assert resp.status_code == 200, resp.text
    sent = provider.sent[0]
    assert sent.url.path.endswith('/invoke')
    assert _cached_parts(json.loads(sent.content)) == _cached_parts(_BODY)


@pytest.mark.parametrize('upstream', ['anthropic', 'azure-foundry-claude', 'vertex-claude'])
async def test_a_streamed_request_keeps_them_too(client, headers, messages, upstream):
    provider = messages(_answer(True), on=_UPSTREAMS[upstream])

    resp = await client.post('/messages', headers=headers, json={**_BODY, 'stream': True})

    assert resp.status_code == 200, resp.text
    assert _cached_parts(json.loads(provider.sent[0].content)) == _cached_parts(_BODY)


@pytest.mark.parametrize('upstream', list(_UPSTREAMS))
async def test_the_top_level_automatic_form_passes_through(client, headers, messages, upstream):
    body = {**copy.deepcopy(_BODY), 'cache_control': FIVE}
    provider = messages(_answer(False), on=_UPSTREAMS[upstream])

    resp = await client.post('/messages', headers=headers, json=body)

    assert resp.status_code == 200, resp.text
    assert json.loads(provider.sent[0].content)['cache_control'] == FIVE


@pytest.mark.parametrize('upstream', list(_UPSTREAMS))
async def test_the_same_request_is_sent_as_the_same_bytes(client, headers, messages, upstream):
    provider = messages(_answer(False), _answer(False), on=_UPSTREAMS[upstream])

    for _ in range(2):
        resp = await client.post('/messages', headers=headers, json=_BODY)
        assert resp.status_code == 200, resp.text

    assert provider.sent[0].content == provider.sent[1].content


async def test_the_next_step_starts_with_this_step_s_messages_byte_for_byte(client, headers, messages):
    """What the upstream caches is the prefix; the server must not reshape the history it repeats."""
    provider = messages(_answer(False), _answer(False), on=_UPSTREAMS['anthropic'])
    step = copy.deepcopy(_BODY)
    following = copy.deepcopy(_BODY)
    following['messages'].append({'role': 'assistant', 'content': [{'type': 'text', 'text': 'Done.'}]})
    following['messages'].append({'role': 'user', 'content': [{'type': 'text', 'text': 'thanks'}]})

    for body in (step, following):
        resp = await client.post('/messages', headers=headers, json=body)
        assert resp.status_code == 200, resp.text

    first, second = (json.loads(sent.content) for sent in provider.sent)
    assert json.dumps(second['messages'][: len(first['messages'])]) == json.dumps(first['messages'])
    assert (second['tools'], second['system']) == (first['tools'], first['system'])
