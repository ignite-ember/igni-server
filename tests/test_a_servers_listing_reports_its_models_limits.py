"""A server's own model listing says each model's limits, and only what it documents is taken.

Each body is the shape the server returns from `GET {base_url}/models` (and
LM Studio's `/api/v0/models`), from its own documentation. A context length is
never taken as the longest reply: vLLM's `max_model_len` is prompt and reply
together.
"""

from __future__ import annotations

import pytest

from app.services.ai.detected_limits import DetectedLimits
from app.services.ai.health import NodeHealthProbe
from app.services.ai.model_listing import ModelListing
from app.services.ai.providers.credentials import CloudCredentials

VLLM = {
    'object': 'list',
    'data': [
        {
            'id': 'Qwen/Qwen3-32B',
            'object': 'model',
            'created': 1764806400,
            'owned_by': 'vllm',
            'root': 'Qwen/Qwen3-32B',
            'parent': None,
            'max_model_len': 40960,
            'permission': [{'id': 'modelperm-1', 'object': 'model_permission', 'allow_sampling': True}],
        },
        {
            'id': 'sql-expert',
            'object': 'model',
            'owned_by': 'vllm',
            'root': '/adapters/sql',
            'parent': 'Qwen/Qwen3-32B',
            'max_model_len': 40960,
        },
    ],
}

OPENROUTER = {
    'data': [
        {
            'id': 'minimax/minimax-m2',
            'canonical_slug': 'minimax/minimax-m2',
            'name': 'MiniMax: MiniMax M2',
            'created': 1761252093,
            'context_length': 204800,
            'architecture': {'modality': 'text->text', 'input_modalities': ['text'], 'output_modalities': ['text']},
            'pricing': {'prompt': '0.000000255', 'completion': '0.00000102'},
            'top_provider': {'context_length': 204800, 'max_completion_tokens': 131072, 'is_moderated': False},
            'supported_parameters': ['max_tokens', 'temperature', 'tools'],
        },
        {
            'id': 'meta-llama/llama-3.3-70b-instruct',
            'context_length': 131072,
            'top_provider': {'context_length': 131072, 'max_completion_tokens': None, 'is_moderated': False},
        },
    ]
}

GROQ = {
    'object': 'list',
    'data': [
        {
            'id': 'llama-3.3-70b-versatile',
            'object': 'model',
            'created': 1733447754,
            'owned_by': 'Meta',
            'active': True,
            'context_window': 131072,
            'public_apps': None,
            'max_completion_tokens': 32768,
        }
    ],
}

MISTRAL = {
    'object': 'list',
    'data': [
        {
            'id': 'mistral-large-latest',
            'object': 'model',
            'created': 1764806400,
            'owned_by': 'mistralai',
            'capabilities': {'completion_chat': True, 'function_calling': True, 'vision': False},
            'max_context_length': 131072,
            'type': 'base',
        }
    ],
}

LM_STUDIO_NATIVE = {
    'object': 'list',
    'data': [
        {
            'id': 'qwen2-vl-7b-instruct',
            'object': 'model',
            'type': 'vlm',
            'publisher': 'mlx-community',
            'arch': 'qwen2_vl',
            'compatibility_type': 'mlx',
            'quantization': '4bit',
            'state': 'not-loaded',
            'max_context_length': 32768,
        }
    ],
}

#: LM Studio's, Ollama's, OpenAI's and LiteLLM's `/v1/models`: ids and owners, no limits.
IDS_ONLY = {
    'object': 'list',
    'data': [
        {'id': 'qwen2-vl-7b-instruct', 'object': 'model', 'owned_by': 'organization_owner'},
        {'id': 'llama3.2:latest', 'object': 'model', 'created': 1764806400, 'owned_by': 'library'},
        {'id': 'gpt-5', 'object': 'model', 'created': 1754425777, 'owned_by': 'system'},
    ],
}


class TestEachServersFields:
    def test_vllm_says_a_context_length_and_no_maximum_output(self):
        assert ModelListing(VLLM).limits == [
            DetectedLimits(model='Qwen/Qwen3-32B', context_length=40960),
            DetectedLimits(model='sql-expert', context_length=40960),
        ]

    def test_openrouter_says_both_and_a_null_maximum_is_none(self):
        assert ModelListing(OPENROUTER).limits == [
            DetectedLimits(model='minimax/minimax-m2', max_output_tokens=131072, context_length=204800),
            DetectedLimits(model='meta-llama/llama-3.3-70b-instruct', context_length=131072),
        ]

    def test_groq_says_both(self):
        assert ModelListing(GROQ).limits == [
            DetectedLimits(model='llama-3.3-70b-versatile', max_output_tokens=32768, context_length=131072)
        ]

    def test_mistral_says_a_context_length(self):
        assert ModelListing(MISTRAL).limits == [DetectedLimits(model='mistral-large-latest', context_length=131072)]

    def test_lm_studios_own_listing_says_a_context_length(self):
        assert ModelListing(LM_STUDIO_NATIVE).limits == [
            DetectedLimits(model='qwen2-vl-7b-instruct', context_length=32768)
        ]

    def test_a_listing_of_ids_alone_says_nothing(self):
        listing = ModelListing(IDS_ONLY)

        assert listing.limits == []
        assert listing.ids == ['qwen2-vl-7b-instruct', 'llama3.2:latest', 'gpt-5']


class TestWhatIsNotTaken:
    @pytest.mark.parametrize('value', [0, -1, True, '4096', 4096.5, None, [], {}])
    def test_only_a_positive_whole_number_counts(self, value):
        body = {'data': [{'id': 'm', 'max_completion_tokens': value, 'max_model_len': value}]}

        assert ModelListing(body).limits == []

    @pytest.mark.parametrize('payload', [None, [], 'text', {'data': 'x'}, {'data': [1, {'object': 'model'}]}])
    def test_an_odd_body_yields_nothing(self, payload):
        listing = ModelListing(payload)

        assert (listing.ids, listing.limits) == ([], [])


@pytest.fixture
def probe(monkeypatch):
    """A prober whose HTTP answers by path, and the URLs it was asked."""
    instance = NodeHealthProbe(credentials=CloudCredentials())
    answers: dict[str, tuple[int, object]] = {}
    asked: list[str] = []

    class FakeResponse:
        def __init__(self, status: int, body: object) -> None:
            self.status_code = status
            self._body = body

        def json(self) -> object:
            return self._body

    class FakeClient:
        def __init__(self, *args, **kwargs) -> None:
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args) -> bool:
            return False

        async def get(self, url: str, headers=None) -> FakeResponse:
            asked.append(url)
            return FakeResponse(*answers.get(url, (404, {'error': 'not found'})))

    monkeypatch.setattr('app.services.ai.models_endpoint.httpx.AsyncClient', FakeClient)
    monkeypatch.setattr('app.services.ai.lm_studio_listing.httpx.AsyncClient', FakeClient)
    instance.answers = answers  # type: ignore[attr-defined]
    instance.asked = asked  # type: ignore[attr-defined]
    return instance


class TestDiscoveryKeepsTheLimits:
    async def test_a_vllm_listing_is_kept_without_asking_further(self, probe):
        probe.answers['http://gpu:8000/v1/models'] = (200, VLLM)

        found = await probe.list_models(base_url='http://gpu:8000/v1')

        assert found.models == ['Qwen/Qwen3-32B', 'sql-expert']
        assert found.detected == ModelListing(VLLM).limits
        assert probe.asked == ['http://gpu:8000/v1/models']

    async def test_a_listing_with_no_limits_asks_lm_studios_own(self, probe):
        probe.answers['http://mac:1234/v1/models'] = (200, IDS_ONLY)
        probe.answers['http://mac:1234/api/v0/models'] = (200, LM_STUDIO_NATIVE)

        found = await probe.list_models(base_url='http://mac:1234/v1/')

        assert found.detected == [DetectedLimits(model='qwen2-vl-7b-instruct', context_length=32768)]
        assert probe.asked == ['http://mac:1234/v1/models', 'http://mac:1234/api/v0/models']

    async def test_no_lm_studio_there_is_no_limits(self, probe):
        probe.answers['http://ollama:11434/v1/models'] = (200, IDS_ONLY)

        found = await probe.list_models(base_url='http://ollama:11434/v1')

        assert (found.models, found.detected) == (ModelListing(IDS_ONLY).ids, [])

    async def test_an_address_not_ending_in_v1_asks_nothing_further(self, probe):
        probe.answers['http://gw/openai/models'] = (200, IDS_ONLY)

        await probe.list_models(base_url='http://gw/openai')

        assert probe.asked == ['http://gw/openai/models']

    async def test_nothing_listed_asks_nothing_further(self, probe):
        await probe.list_models(base_url='http://down:8000/v1')

        assert probe.asked == ['http://down:8000/v1/models']
