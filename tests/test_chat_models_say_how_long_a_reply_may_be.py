"""`/v1/chat/models` says how long a reply each model may write, per the caller's organisation.

igni-core sets a model's `max_tokens` from `max_output_tokens`; without it
Agno's Claude class sends 8,192 and a cloud workspace's long replies stop
mid-sentence. The value is the smallest maximum set on the connections
serving the model to the caller's organisation, else the model family's
default, else null.
"""

from __future__ import annotations

from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import patch

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.services.ai.backend import InferenceBackend
from app.services.ai.backend_pool import InferenceBackendPool
from app.services.ai.backend_provider import InferenceBackendProvider
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.family_output_limits import family_max_output_tokens
from tests.backend_pool_fakes import FakeRedis, FakeRegistry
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
    backend_id: str, model: str, *, max_output_tokens: int | None = None, owner: str | None = None
) -> InferenceBackend:
    return InferenceBackend(
        id=backend_id,
        base_url=f'http://{backend_id}.internal:8000/v1',
        models=[model],
        max_output_tokens=max_output_tokens,
        owner_org_id=owner,
    )


class _Connections:
    """The portal's connections table, as the provider reads it: rows in the order given."""

    def __init__(self, backends: list[InferenceBackend]) -> None:
        self._backends = backends

    async def list_all(self):
        return [SimpleNamespace(node_id=backend.id, enabled=True, backend=backend) for backend in self._backends]

    async def all_chosen(self):
        return []

    def to_backend(self, row, chosen_org_ids=()) -> InferenceBackend:
        return row.backend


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
    connections = _Connections(backends or [])
    pool = _pool(InferenceBackendProvider(path='', inline=inline, registry=FakeRegistry(), pinned=connections))
    with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: pool):
        yield


async def _limits(client, headers: dict[str, str]) -> dict[str, int | None]:
    response = await client.get('/chat/models', headers=headers)
    assert response.status_code == 200, response.text
    return {entry['id']: entry['max_output_tokens'] for entry in response.json()['models']}


async def test_a_connections_own_maximum_is_the_models(client):
    acme = await CloudOrg(client).create()

    with _serving([_backend('claude', 'claude-sonnet-5-5', max_output_tokens=20_000)]):
        assert await _limits(client, acme.admin) == {'claude-sonnet-5-5': 20_000}


async def test_a_connection_that_sets_none_gets_the_familys_default(client):
    acme = await CloudOrg(client).create()

    with _serving([_backend('claude', 'claude-sonnet-5-5'), _backend('gpt', 'gpt-5-mini')]):
        assert await _limits(client, acme.admin) == {'claude-sonnet-5-5': 128_000, 'gpt-5-mini': 128_000}


async def test_a_model_of_no_known_family_has_none(client):
    acme = await CloudOrg(client).create()

    with _serving([_backend('gpu', 'igni-1.0-27b')]):
        assert await _limits(client, acme.admin) == {'igni-1.0-27b': None}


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


class TestTheFamilyDefaults:
    @pytest.mark.parametrize(
        ('model', 'expected'),
        [
            ('claude-sonnet-5-5', 128_000),
            ('claude-opus-5-5', 128_000),
            ('claude-fable-5-1', 128_000),
            ('claude-opus-4-6', 128_000),
            ('claude-sonnet-4-6', 128_000),
            ('claude-opus-4-5@20251101', 64_000),
            ('claude-sonnet-4-5', 64_000),
            ('claude-haiku-4-5', 64_000),
            ('claude-opus-4-1', 32_000),
            ('claude-opus-4-20250514', 32_000),
            ('claude-3-haiku-20240307', 4_096),
            ('claude-3-5-sonnet-20241022', 8_192),
            ('claude-something-new', 64_000),
            ('us.anthropic.claude-sonnet-5-5', 128_000),
            ('gpt-5', 128_000),
            ('openai/gpt-5-mini', 128_000),
            ('gpt-4o', None),
            ('igni-1.0-27b', None),
        ],
    )
    def test_each_family_by_its_longest_prefix(self, model, expected):
        assert family_max_output_tokens(model) == expected
