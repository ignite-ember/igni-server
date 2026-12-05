"""`/v1/chat/models` says how long a reply each model may write, per the caller's organisation.

igni-core sets a model's `max_tokens` from `max_output_tokens`; without it
Agno's Claude class sends 8,192 and a cloud workspace's long replies stop
mid-sentence. The value is the smallest of the connections serving the
model to the caller's organisation, each the model's own maximum, else the
connection's, else what its server's listing reported, else null; it says
which, and the context length the listing reported.
"""

from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
import re
from unittest.mock import patch

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.services.ai.backend import InferenceBackend
from app.services.ai.backend_pool import InferenceBackendPool
from app.services.ai.backend_provider import InferenceBackendProvider
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.detected_limits import DetectedLimits
from app.services.ai.model_settings import ModelSettings
from tests.backend_pool_fakes import FakeRedis, provider_over
from tests.cloud_world import CloudOrg

pytestmark = pytest.mark.anyio


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture(autouse=True)
def services(app):
    """A fresh `ChatServices` per test, so the 60-second model cache never carries over."""
    fresh = ChatServices()
    app.dependency_overrides[chat_services] = lambda: fresh
    yield fresh
    app.dependency_overrides.pop(chat_services, None)


def _backend(
    backend_id: str,
    model: str,
    *,
    max_output_tokens: int | None = None,
    owner: str | None = None,
    own: int | None = None,
    detected: DetectedLimits | None = None,
) -> InferenceBackend:
    return InferenceBackend(
        id=backend_id,
        base_url=f'http://{backend_id}.internal:8000/v1',
        models=[model],
        max_output_tokens=max_output_tokens,
        model_settings=[] if own is None else [ModelSettings(model=model, max_output_tokens=own)],
        detected_limits=[] if detected is None else [detected],
        owner_org_id=owner,
    )


class _NoDrains:
    async def drained_ids(self) -> set[str]:
        return set()


def _pool(provider: InferenceBackendProvider) -> InferenceBackendPool:
    pool = InferenceBackendPool(provider=provider, drains=_NoDrains())  # type: ignore[arg-type]
    redis = FakeRedis()

    async def _redis() -> FakeRedis:
        return redis

    pool._get_redis = _redis  # type: ignore[method-assign]
    return pool


@contextmanager
def _serving(backends: list[InferenceBackend] | None = None, *, inline: str = ''):
    pool = _pool(provider_over(backends or [], inline=inline))
    with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: pool):
        yield


async def _limits(client, headers: dict[str, str]) -> dict[str, int | None]:
    response = await client.get('/chat/models', headers=headers)
    assert response.status_code == 200, response.text
    return {entry['id']: entry['max_output_tokens'] for entry in response.json()['models']}


async def _entries(client, headers: dict[str, str]) -> list[dict[str, object]]:
    response = await client.get('/chat/models', headers=headers)
    assert response.status_code == 200, response.text
    return response.json()['models']


async def test_a_connections_own_maximum_is_the_models(client):
    acme = await CloudOrg(client).create()

    with _serving([_backend('claude', 'claude-sonnet-5-5', max_output_tokens=20_000)]):
        assert await _limits(client, acme.admin) == {'claude-sonnet-5-5': 20_000}


async def test_a_connection_that_sets_none_and_reports_none_has_none(client):
    """No model name decides a limit: Claude and GPT-5 get none either, and the provider's own maximum applies."""
    acme = await CloudOrg(client).create()

    with _serving(
        [_backend('claude', 'claude-sonnet-5-5'), _backend('gpt', 'gpt-5-mini'), _backend('m', 'MiniMax-M2')]
    ):
        assert await _entries(client, acme.admin) == [
            {
                'id': name,
                'api': 'openai',
                'multimodal': False,
                'max_output_tokens': None,
                'max_output_tokens_source': None,
                'context_length': None,
                'prompt_cache_ttl': '5m',
            }
            for name in ('claude-sonnet-5-5', 'gpt-5-mini', 'MiniMax-M2')
        ]


class TestWhereTheMaximumComesFrom:
    """The model's own maximum, then the connection's, then what the server reported."""

    REPORTED = DetectedLimits(model='qwen', max_output_tokens=32_000, context_length=131_072)

    async def _one(self, client, backend: InferenceBackend) -> dict[str, object]:
        acme = await CloudOrg(client).create()
        with _serving([backend]):
            (entry,) = await _entries(client, acme.admin)
        return entry

    async def test_the_models_own_wins_over_the_connections_and_the_reported(self, client):
        entry = await self._one(
            client, _backend('n', 'qwen', own=4_000, max_output_tokens=8_000, detected=self.REPORTED)
        )
        assert (entry['max_output_tokens'], entry['max_output_tokens_source']) == (4_000, 'set')

    async def test_the_connections_wins_over_the_reported(self, client):
        entry = await self._one(client, _backend('n', 'qwen', max_output_tokens=8_000, detected=self.REPORTED))
        assert (entry['max_output_tokens'], entry['max_output_tokens_source']) == (8_000, 'connection')

    async def test_the_reported_when_nothing_is_set(self, client):
        entry = await self._one(client, _backend('n', 'qwen', detected=self.REPORTED))
        assert (entry['max_output_tokens'], entry['max_output_tokens_source']) == (32_000, 'detected')

    async def test_the_context_length_is_reported_whatever_sets_the_maximum(self, client):
        entry = await self._one(client, _backend('n', 'qwen', own=4_000, detected=self.REPORTED))
        assert entry['context_length'] == 131_072

    async def test_a_context_length_alone_sets_no_maximum(self, client):
        """vLLM's max_model_len is the prompt and reply together: never taken as the longest reply."""
        entry = await self._one(
            client, _backend('n', 'qwen', detected=DetectedLimits(model='qwen', context_length=8_192))
        )
        assert (entry['max_output_tokens'], entry['max_output_tokens_source'], entry['context_length']) == (
            None,
            None,
            8_192,
        )

    async def test_a_report_is_found_by_the_name_the_server_knows_the_model_by(self, client):
        backend = _backend('n', 'qwen', detected=DetectedLimits(model='Qwen/Qwen3-32B', max_output_tokens=9_000))
        entry = await self._one(client, backend.model_copy(update={'model_ids': {'qwen': 'Qwen/Qwen3-32B'}}))
        assert (entry['max_output_tokens'], entry['max_output_tokens_source']) == (9_000, 'detected')

    async def test_another_models_report_is_not_this_ones(self, client):
        entry = await self._one(
            client, _backend('n', 'qwen', detected=DetectedLimits(model='llama', max_output_tokens=1_000))
        )
        assert entry['max_output_tokens'] is None


async def test_the_smallest_wins_with_its_own_source(client):
    """A reported 6,000 under a connection's 30,000 is the model's, and says it was detected."""
    acme = await CloudOrg(client).create()
    backends = [
        _backend('a', 'qwen', max_output_tokens=30_000),
        _backend('b', 'qwen', detected=DetectedLimits(model='qwen', max_output_tokens=6_000, context_length=65_536)),
        _backend('c', 'qwen', detected=DetectedLimits(model='qwen', context_length=32_768)),
    ]

    with _serving(backends):
        (entry,) = await _entries(client, acme.admin)

    assert (entry['max_output_tokens'], entry['max_output_tokens_source'], entry['context_length']) == (
        6_000,
        'detected',
        32_768,
    )


async def test_the_smallest_maximum_across_its_connections_wins(client, services):
    """The router may pick any of them, in either order; one that sets none does not lift the others'."""
    acme = await CloudOrg(client).create()

    for order in ([30_000, None, 12_000], [12_000, 30_000, None], [None, 12_000, 30_000]):
        services.catalog.clear()
        backends = [_backend(f'n{i}', 'claude-opus-5-5', max_output_tokens=limit) for i, limit in enumerate(order)]
        with _serving(backends):
            assert await _limits(client, acme.admin) == {'claude-opus-5-5': 12_000}, order


async def test_another_organisations_connections_never_count(client):
    acme = await CloudOrg(client).create()
    globex = await CloudOrg(client, slug='globex').create()
    backends = [
        _backend('acme', 'claude-opus-5-5', max_output_tokens=50_000, owner=acme.org_id),
        _backend('globex', 'claude-opus-5-5', max_output_tokens=4_000, owner=globex.org_id),
    ]

    with _serving(backends):
        assert await _limits(client, acme.admin) == {'claude-opus-5-5': 50_000}
        assert await _limits(client, globex.admin) == {'claude-opus-5-5': 4_000}


async def test_a_statically_configured_connection_sets_one_too(client):
    acme = await CloudOrg(client).create()
    inline = '[{"id": "static", "base_url": "http://s.internal/v1", "model": "gpt-5", "max_output_tokens": 9000}]'

    with _serving(inline=inline):
        assert await _limits(client, acme.admin) == {'gpt-5': 9_000}


def test_no_model_name_decides_a_limit_anywhere_in_the_server():
    """The family table is gone: no source names a model family to give it a maximum."""
    app_dir = Path(__file__).resolve().parent.parent / 'app'
    tables = re.compile(r"FAMILY_MAX_OUTPUT|family_max_output|['\"](claude-|gpt-5)[^'\"]*['\"]\s*:\s*\d")
    offenders = [str(path) for path in app_dir.rglob('*.py') if tables.search(path.read_text(encoding='utf-8'))]
    assert offenders == []
    assert not (app_dir / 'services' / 'ai' / 'family_output_limits.py').exists()
