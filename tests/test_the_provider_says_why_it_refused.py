"""A provider's refusal reaches the caller with the provider's own reason, and nothing it should not carry.

The VM saw only "The inference node refused the request (400)"; the reason —
"Invalid signature in thinking block…" — was in the server log alone. Both
proxy routes now pass on the provider's error type and message, in the error
shape each route's SDK reads, whether the answer streamed or not. Only the
error's type, code and message are read, never the rest of the body; and an
address, a key or a token in the message is struck out before it is capped.
"""

from __future__ import annotations

import json
from unittest.mock import AsyncMock, patch

from cryptography.fernet import Fernet
import httpx
import pytest

from app.config import settings
from app.services.ai.backend import BackendLease
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.messages.upstream import MessagesUpstream
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind
from app.services.ai.upstream_reason import MAX_REASON_CHARS, UpstreamReason
from tests.chat_proxy import context, drain, NO_BACKOFF, on_transport, pools, SpyPool, streamer
from tests.cloud_fakes import FakeCloud, ScriptedProvider
from tests.conftest import auth_header, create_org, create_user, make_token

_REASON = 'messages.7.content.0: Invalid signature in thinking block. The block is bound to a different conversation.'
_LEAKY = (
    f'{_REASON} See https://res.services.ai.azure.com/anthropic/v1/messages?api-key=SECRETKEY123 '
    'with Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig and x-api-key=sk-ant-api03-abcdefghijkl'
)
_SECRETS = ('SECRETKEY123', 'eyJhbGciOiJIUzI1NiJ9', 'sk-ant-api03', 'azure.com', 'payload.sig')
_ANTHROPIC_400 = {'type': 'error', 'error': {'type': 'invalid_request_error', 'message': _LEAKY}}
_OPENAI_400 = {'error': {'message': _LEAKY, 'type': 'invalid_request_error', 'code': 'context_length_exceeded'}}
_BODY = {'model': 'claude', 'max_tokens': 64, 'messages': [{'role': 'user', 'content': 'a private prompt'}]}
_CLAUDE = BackendLease(
    lease_id='l',
    backend_id='foundry-swc',
    base_url='https://api.anthropic.com',
    model='claude',
    kind=BackendKind.ANTHROPIC,
    auth=AuthMethod.API_KEY,
    api_key='sk-ant',
)
_GPU = BackendLease(lease_id='l1', backend_id='gpu-01', base_url='http://gpu.invalid/v1', model='m')


def _assert_scrubbed(message: str) -> None:
    assert _REASON in message, message
    for secret in _SECRETS:
        assert secret not in message, (secret, message)


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def token(db) -> str:
    await create_user(db, user_id='ada', email='ada@test.com')
    org = await create_org(db, owner_user_id='ada', slug='acme', display_name='Acme')
    return make_token('ada', org_id=str(org.id))


@pytest.fixture
def claude_route(app):
    """`/v1/messages` over one Claude backend whose every answer is *answer*."""

    def build(answer: httpx.Response) -> None:
        upstream = MessagesUpstream(credentials=FakeCloud().credentials(), client_factory=ScriptedProvider(answer))
        pool = SpyPool(acquired=[], on=_CLAUDE)
        services = ChatServices(pools=pools(pool), messages_upstream=upstream, retry=NO_BACKOFF)  # type: ignore[arg-type]
        app.dependency_overrides[chat_services] = lambda: services

    yield build
    app.dependency_overrides.pop(chat_services, None)


def _sse_data(text: str, event: str) -> dict:
    for frame in text.split('\n\n'):
        lines = frame.split('\n')
        if f'event: {event}' in lines or event == '':
            data = next((line[len('data: ') :] for line in lines if line.startswith('data: ')), None)
            if data and '"error"' in data:
                return json.loads(data)
    raise AssertionError(f'no {event or "error"} frame in {text!r}')


class TestTheMessagesRoute:
    async def test_a_message_carries_the_providers_type_and_reason(self, client, token, claude_route):
        claude_route(httpx.Response(400, json=_ANTHROPIC_400))

        resp = await client.post('/messages', headers=auth_header(token), json=_BODY)

        assert resp.status_code == 400
        body = resp.json()
        assert (body['type'], body['error']['type']) == ('error', 'invalid_request_error')
        assert body['error']['message'].startswith('The inference node refused the request (400): messages.7')
        _assert_scrubbed(body['error']['message'])

    async def test_a_stream_ends_with_the_providers_reason(self, client, token, claude_route):
        claude_route(httpx.Response(400, json=_ANTHROPIC_400))

        resp = await client.post('/messages', headers=auth_header(token), json={**_BODY, 'stream': True})

        error = _sse_data(resp.text, 'error')
        assert error['error']['type'] == 'invalid_request_error'
        _assert_scrubbed(error['error']['message'])

    async def test_a_bedrock_style_body_reads_too(self, client, token, claude_route):
        claude_route(httpx.Response(400, json={'message': _LEAKY}))

        resp = await client.post('/messages', headers=auth_header(token), json=_BODY)

        _assert_scrubbed(resp.json()['error']['message'])

    async def test_a_body_that_is_not_an_error_says_what_it_said_before(self, client, token, claude_route):
        claude_route(httpx.Response(400, text='a private prompt echoed back'))

        resp = await client.post('/messages', headers=auth_header(token), json=_BODY)

        assert resp.json()['error'] == {
            'type': 'invalid_request_error',
            'message': 'The inference node refused the request (400).',
        }


class TestTheChatRoute:
    @pytest.fixture
    def gpu_route(self, app):
        def build(answer: httpx.Response) -> None:
            services = ChatServices(upstream=on_transport(lambda _request: answer), retry=NO_BACKOFF)
            app.dependency_overrides[chat_services] = lambda: services

        yield build
        app.dependency_overrides.pop(chat_services, None)

    async def test_a_completion_carries_the_providers_type_code_and_reason(self, client, token, gpu_route):
        gpu_route(httpx.Response(400, json=_OPENAI_400))
        pool = AsyncMock()
        pool.acquire = AsyncMock(return_value=_GPU)

        with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: pool):
            resp = await client.post(
                '/chat/completions',
                headers=auth_header(token),
                json={'model': 'm', 'messages': [{'role': 'user', 'content': 'a private prompt'}]},
            )

        assert resp.status_code == 400
        error = resp.json()['error']
        assert (error['type'], error['code']) == ('invalid_request_error', 'context_length_exceeded')
        _assert_scrubbed(error['message'])
        assert 'a private prompt' not in resp.text

    async def test_a_stream_ends_with_the_providers_reason(self):
        upstream = on_transport(lambda _request: httpx.Response(400, json=_OPENAI_400))

        frames = await drain(streamer(upstream).open(context(SpyPool())).frames())

        error = _sse_data(''.join(frames), '')['error']
        assert (error['type'], error['code']) == ('invalid_request_error', 'context_length_exceeded')
        _assert_scrubbed(error['message'])


class TestTheReasonIsRead:
    def test_from_anthropics_shape(self):
        reason = UpstreamReason.of(
            json.dumps({'type': 'error', 'error': {'type': 'overloaded_error', 'message': 'busy'}})
        )

        assert reason == UpstreamReason(message='busy', type='overloaded_error')

    def test_from_googles_shape(self):
        sent = {'error': {'code': 400, 'message': 'bad', 'status': 'INVALID_ARGUMENT'}}

        assert UpstreamReason.of(json.dumps(sent)) == UpstreamReason(message='bad', type='INVALID_ARGUMENT', code='400')

    def test_from_bedrocks_shape_as_bytes(self):
        assert UpstreamReason.of(b'{"message": "Malformed input"}') == UpstreamReason(message='Malformed input')

    @pytest.mark.parametrize('body', ['not json', '[1, 2]', '{"error": {"type": "x"}}', '{"message": "  "}', ''])
    def test_nothing_from_what_is_not_an_error_body(self, body):
        assert UpstreamReason.of(body) is None

    def test_a_long_message_is_capped(self):
        reason = UpstreamReason.of(json.dumps({'message': 'word ' * 1000}))

        assert reason is not None
        assert len(reason.message) == MAX_REASON_CHARS
        assert reason.message.endswith('…')

    def test_a_type_that_is_not_a_word_is_dropped(self):
        reason = UpstreamReason.of(json.dumps({'error': {'type': 'a b <script>', 'message': 'm', 'code': {'x': 1}}}))

        assert reason == UpstreamReason(message='m')
