"""An OpenAI-style answer's cached prompt tokens are recorded, as Claude's are, and passed back.

OpenAI, Azure OpenAI and vLLM with prefix caching report the part of
`prompt_tokens` their prompt cache served as
`prompt_tokens_details.cached_tokens`, on a non-streamed answer and on a
stream's last chunk. `/chat/completions` recorded the prompt but not that
part, so no OpenAI-style model ever showed a cache hit; the non-streamed
answer also dropped it on the way back to the client. A Claude answer on
`/messages` already records its reads and writes; one whose provider
reported no usage at all is estimated, and an estimate says nothing of the
cache.
"""

from __future__ import annotations

import json

from cryptography.fernet import Fernet
import httpx
import pytest
from sqlalchemy import text

from app.config import settings
from app.services.ai.backend import BackendLease
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.chat.upstream_client import UpstreamChatClient
from app.services.ai.messages.upstream import MessagesUpstream
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind
from tests.chat_proxy import NO_BACKOFF, pools, SpyPool
from tests.cloud_fakes import FakeCloud, lease_of, ScriptedProvider
from tests.conftest import auth_header, create_org, create_user, make_token

pytestmark = pytest.mark.anyio

_CACHED = {
    'prompt_tokens': 12_000,
    'completion_tokens': 40,
    'total_tokens': 12_040,
    'prompt_tokens_details': {'cached_tokens': 11_264, 'audio_tokens': 0},
}


def _completion(usage: dict) -> dict:
    return {
        'id': 'chatcmpl-1',
        'object': 'chat.completion',
        'created': 1,
        'model': 'm',
        'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'ok'}, 'finish_reason': 'stop'}],
        'usage': usage,
    }


def _stream(usage: dict) -> str:
    chunks = [
        {'id': 'c', 'object': 'chat.completion.chunk', 'choices': [{'index': 0, 'delta': {'content': 'ok'}}]},
        {'id': 'c', 'object': 'chat.completion.chunk', 'choices': [], 'usage': usage},
    ]
    return ''.join(f'data: {json.dumps(chunk)}\n\n' for chunk in chunks) + 'data: [DONE]\n\n'


def _lease(kind: BackendKind) -> BackendLease:
    if kind is BackendKind.ANTHROPIC:
        return lease_of(kind, AuthMethod.API_KEY, model='m', api_key='sk-ant')
    return lease_of(kind, AuthMethod.NONE if kind is BackendKind.OPENAI else AuthMethod.AMBIENT, model='m')


async def _rows(org_db, org: str) -> list[tuple]:
    async with org_db(org) as session:
        found = await session.execute(
            text('SELECT input_tokens, cache_read_tokens, cache_write_tokens, kind FROM chat_usage')
        )
        return [tuple(row) for row in found.all()]


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def person(db) -> tuple[str, str]:
    await create_user(db, user_id='ada', email='ada@test.com')
    org = await create_org(db, owner_user_id='ada', slug='acme', display_name='Acme')
    return make_token('ada', org_id=str(org.id)), str(org.id)


@pytest.fixture
def route(app):
    """The app's chat services over one backend of *kind*, answering *answer*."""

    def build(kind: BackendKind, answer: httpx.Response) -> ScriptedProvider:
        provider = ScriptedProvider(answer)
        credentials = FakeCloud().credentials()
        services = ChatServices(
            pools=pools(SpyPool(acquired=[], on=_lease(kind))),  # type: ignore[arg-type]
            upstream=UpstreamChatClient(credentials=credentials, client_factory=provider, complete_timeout=5),
            messages_upstream=MessagesUpstream(credentials=credentials, client_factory=provider),
            credentials=credentials,
            retry=NO_BACKOFF,
        )
        app.dependency_overrides[chat_services] = lambda: services
        return provider

    yield build
    app.dependency_overrides.pop(chat_services, None)


async def _ask(client, token: str, *, stream: bool = False) -> httpx.Response:
    body = {'model': 'm', 'messages': [{'role': 'user', 'content': 'hi'}], 'stream': stream}
    resp = await client.post('/chat/completions', headers=auth_header(token), json=body)
    assert resp.status_code == 200, resp.text
    return resp


@pytest.mark.parametrize('kind', [BackendKind.OPENAI, BackendKind.AZURE_OPENAI, BackendKind.VERTEX_OPENAI])
async def test_a_non_streamed_answer_records_its_cached_tokens(client, person, route, org_db, kind):
    token, org = person
    route(kind, httpx.Response(200, json=_completion(_CACHED)))

    await _ask(client, token)

    assert await _rows(org_db, org) == [(12_000, 11_264, None, kind.value)]


async def test_a_stream_records_them_from_its_last_chunk(client, person, route, org_db):
    token, org = person
    route(BackendKind.OPENAI, httpx.Response(200, text=_stream(_CACHED)))

    await _ask(client, token, stream=True)

    assert await _rows(org_db, org) == [(12_000, 11_264, None, 'openai')]


async def test_a_node_that_reports_no_cache_records_none(client, person, route, org_db):
    token, org = person
    route(BackendKind.OPENAI, httpx.Response(200, json=_completion({**_CACHED, 'prompt_tokens_details': None})))

    await _ask(client, token)

    assert await _rows(org_db, org) == [(12_000, None, None, 'openai')]


async def test_a_reported_zero_is_a_cache_that_read_nothing(client, person, route, org_db):
    token, org = person
    route(BackendKind.OPENAI, httpx.Response(200, json=_completion({**_CACHED, 'prompt_tokens_details': {}})))
    await _ask(client, token)
    route(
        BackendKind.OPENAI,
        httpx.Response(200, json=_completion({**_CACHED, 'prompt_tokens_details': {'cached_tokens': 0}})),
    )
    await _ask(client, token)

    assert sorted(await _rows(org_db, org), key=str) == [(12_000, 0, None, 'openai'), (12_000, None, None, 'openai')]


@pytest.mark.parametrize('cached', [-5, 99_999])
async def test_a_count_outside_the_prompt_is_held_to_it(client, person, route, org_db, cached):
    token, org = person
    usage = {**_CACHED, 'prompt_tokens_details': {'cached_tokens': cached}}
    route(BackendKind.OPENAI, httpx.Response(200, json=_completion(usage)))

    await _ask(client, token)

    assert (await _rows(org_db, org))[0][1] == min(max(cached, 0), 12_000)


async def test_an_unreadable_breakdown_is_no_breakdown(client, person, route, org_db):
    token, org = person
    usage = {**_CACHED, 'prompt_tokens_details': {'cached_tokens': 'lots'}}
    route(BackendKind.OPENAI, httpx.Response(200, json=_completion(usage)))

    await _ask(client, token)

    assert await _rows(org_db, org) == [(12_000, None, None, 'openai')]


async def test_the_non_streamed_answer_passes_the_breakdown_back(client, person, route):
    token, _org = person
    route(BackendKind.AZURE_OPENAI, httpx.Response(200, json=_completion(_CACHED)))

    resp = await _ask(client, token)

    assert resp.json()['usage']['prompt_tokens_details'] == {'cached_tokens': 11_264, 'audio_tokens': 0}


async def test_a_claude_answer_with_no_usage_is_estimated_and_records_no_cache(client, person, route, org_db):
    token, org = person
    route(BackendKind.ANTHROPIC, httpx.Response(200, json={'type': 'message', 'content': []}))
    body = {'model': 'm', 'max_tokens': 64, 'messages': [{'role': 'user', 'content': 'hi'}]}

    resp = await client.post('/messages', headers=auth_header(token), json=body)

    assert resp.status_code == 200, resp.text
    (row,) = await _rows(org_db, org)
    assert (row[1], row[2], row[3]) == (None, None, 'anthropic')
