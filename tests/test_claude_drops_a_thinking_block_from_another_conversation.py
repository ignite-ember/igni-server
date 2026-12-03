"""A thinking request to Claude asks it to drop a thinking block bound to a different conversation.

Through `/v1/messages`, a history that changed under a signed thinking block
was refused with a 400: "Invalid signature in thinking block. The block is
bound to a different conversation." Every Claude kind now sends
``thinking.block_binding.prefix_mismatch_behavior: drop_block`` with the
``thinking-binding-controls-2026-08-01`` beta, each the way it takes betas:
the ``anthropic-beta`` header for Anthropic, Foundry and Vertex,
``anthropic_beta`` in the body for Bedrock. By default only Anthropic and
Foundry are asked; Bedrock and Vertex, untested against the beta, only when
``AI__THINKING_DROP_BLOCK_BACKENDS`` lists them. A caller's own betas stay, once;
a caller's own behaviour, a request without thinking, a model that is not
Claude, and a server with the setting off are left as sent.
"""

from __future__ import annotations

import json
from typing import Any

import pytest

from app.api.base_v1.schema.messages import MessagesRequest
from app.config import settings
from app.services.ai.backend import BackendLease
from app.services.ai.messages.calls import CallerHeaders, MessagesCall, MessagesCalls
from app.services.ai.messages.thinking_binding import BINDING_BETA
from app.services.ai.providers.auth import AuthMethod
from app.services.ai.providers.kinds import BackendKind
from tests.cloud_fakes import FakeCloud

_THINKING = {'type': 'enabled', 'budget_tokens': 1024}
_LEASES = {
    BackendKind.ANTHROPIC: {'base_url': 'https://api.anthropic.com', 'auth': AuthMethod.API_KEY, 'api_key': 'k'},
    BackendKind.AZURE_ANTHROPIC: {
        'base_url': 'https://res.services.ai.azure.com/anthropic',
        'auth': AuthMethod.API_KEY,
        'api_key': 'k',
    },
    BackendKind.VERTEX_ANTHROPIC: {
        'base_url': 'https://europe-west4-aiplatform.googleapis.com/v1/projects/p/locations/europe-west4/'
        'publishers/anthropic/models',
        'auth': AuthMethod.AMBIENT,
        'project': 'p',
    },
    BackendKind.BEDROCK: {
        'base_url': 'https://bedrock-runtime.eu-central-1.amazonaws.com',
        'auth': AuthMethod.AMBIENT,
        'region': 'eu-central-1',
    },
}
_HEADER_KINDS = [BackendKind.ANTHROPIC, BackendKind.AZURE_ANTHROPIC, BackendKind.VERTEX_ANTHROPIC]


def _lease(kind: BackendKind, model: str = 'claude-opus') -> BackendLease:
    return BackendLease.model_validate(
        {'lease_id': 'l', 'backend_id': 'b', 'model': model, 'kind': kind, **_LEASES[kind]}
    )


async def _call(
    kind: BackendKind, *, model: str = 'claude-opus', betas: tuple[str, ...] = (), **body: Any
) -> MessagesCall:
    request = MessagesRequest(model=model, max_tokens=64, messages=[{'role': 'user', 'content': 'hi'}], **body)
    return await MessagesCalls(FakeCloud().credentials()).prepare(
        _lease(kind, model), request=request, stream=False, asked=CallerHeaders(betas=betas)
    )


def _betas(kind: BackendKind, call: MessagesCall) -> list[str]:
    if kind is BackendKind.BEDROCK:
        return list(json.loads(call.content).get('anthropic_beta', []))
    header = call.headers.get('anthropic-beta', '')
    return [beta for beta in header.split(',') if beta]


@pytest.fixture
def every_kind_listed(monkeypatch):
    monkeypatch.setattr(
        settings.ai, 'thinking_drop_block_backends', 'anthropic, azure_anthropic, vertex_anthropic, BEDROCK'
    )


class TestByDefault:
    @pytest.mark.parametrize('kind', [BackendKind.ANTHROPIC, BackendKind.AZURE_ANTHROPIC])
    async def test_anthropic_and_foundry_are_asked(self, kind):
        call = await _call(kind, thinking=_THINKING)

        assert json.loads(call.content)['thinking']['block_binding'] == {'prefix_mismatch_behavior': 'drop_block'}
        assert _betas(kind, call) == [BINDING_BETA]

    @pytest.mark.parametrize('kind', [BackendKind.VERTEX_ANTHROPIC, BackendKind.BEDROCK])
    async def test_bedrock_and_vertex_are_left_as_sent(self, kind):
        call = await _call(kind, thinking=_THINKING)

        assert json.loads(call.content)['thinking'] == _THINKING
        assert _betas(kind, call) == []

    def test_the_settings_default_to_on_for_anthropic_and_foundry(self):
        defaults = type(settings.ai)()

        assert defaults.thinking_drop_mismatched_blocks is True
        assert defaults.thinking_drop_block_backends == 'anthropic,azure_anthropic'


@pytest.mark.usefixtures('every_kind_listed')
class TestEveryListedKindAsksToDropTheBlock:
    @pytest.mark.parametrize('kind', list(_LEASES))
    async def test_the_body_says_drop_block_and_keeps_the_rest_of_thinking(self, kind):
        call = await _call(kind, thinking=_THINKING)

        assert json.loads(call.content)['thinking'] == {
            **_THINKING,
            'block_binding': {'prefix_mismatch_behavior': 'drop_block'},
        }

    @pytest.mark.parametrize('kind', _HEADER_KINDS)
    async def test_the_beta_goes_in_the_header_after_the_callers_own(self, kind):
        call = await _call(kind, betas=('prompt-caching-2024-07-31',), thinking=_THINKING)

        assert call.headers['anthropic-beta'] == f'prompt-caching-2024-07-31,{BINDING_BETA}'
        assert 'anthropic_beta' not in json.loads(call.content)

    async def test_bedrock_takes_the_beta_in_the_body_after_the_callers_own(self):
        call = await _call(BackendKind.BEDROCK, betas=('prompt-caching-2024-07-31',), thinking=_THINKING)

        assert json.loads(call.content)['anthropic_beta'] == ['prompt-caching-2024-07-31', BINDING_BETA]
        assert 'anthropic-beta' not in {name.lower() for name in call.headers}

    @pytest.mark.parametrize('kind', list(_LEASES))
    async def test_a_beta_the_caller_already_sent_is_not_sent_twice(self, kind):
        call = await _call(kind, betas=(BINDING_BETA,), thinking=_THINKING)

        assert _betas(kind, call) == [BINDING_BETA]

    async def test_adaptive_thinking_is_bound_too(self):
        call = await _call(BackendKind.ANTHROPIC, thinking={'type': 'adaptive'})

        assert json.loads(call.content)['thinking']['block_binding'] == {'prefix_mismatch_behavior': 'drop_block'}


@pytest.mark.usefixtures('every_kind_listed')
class TestWhatIsLeftAsSent:
    @pytest.mark.parametrize('kind', list(_LEASES))
    async def test_a_behaviour_the_caller_chose_and_its_betas(self, kind):
        thinking = {**_THINKING, 'block_binding': {'prefix_mismatch_behavior': 'error'}}

        call = await _call(kind, betas=('other-beta',), thinking=thinking)

        assert json.loads(call.content)['thinking'] == thinking
        assert _betas(kind, call) == ['other-beta']

    @pytest.mark.parametrize('kind', list(_LEASES))
    async def test_a_request_without_thinking(self, kind):
        call = await _call(kind)

        assert 'thinking' not in json.loads(call.content)
        assert _betas(kind, call) == []

    async def test_thinking_turned_off(self):
        call = await _call(BackendKind.ANTHROPIC, thinking={'type': 'disabled'})

        assert json.loads(call.content)['thinking'] == {'type': 'disabled'}
        assert 'anthropic-beta' not in call.headers

    async def test_a_model_that_is_not_claude(self):
        call = await _call(BackendKind.BEDROCK, model='meta.llama3-70b', thinking=_THINKING)

        assert json.loads(call.content)['thinking'] == _THINKING
        assert 'anthropic_beta' not in json.loads(call.content)

    async def test_a_server_with_the_setting_off(self, monkeypatch):
        monkeypatch.setattr(settings.ai, 'thinking_drop_mismatched_blocks', False)

        call = await _call(BackendKind.ANTHROPIC, thinking=_THINKING)

        assert json.loads(call.content)['thinking'] == _THINKING
        assert 'anthropic-beta' not in call.headers

    async def test_a_kind_the_setting_does_not_list(self, monkeypatch):
        monkeypatch.setattr(settings.ai, 'thinking_drop_block_backends', 'azure_anthropic,nonsense')

        call = await _call(BackendKind.ANTHROPIC, thinking=_THINKING)

        assert json.loads(call.content)['thinking'] == _THINKING
        assert 'anthropic-beta' not in call.headers
