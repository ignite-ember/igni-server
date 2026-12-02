"""`/v1/chat/models` says which models take images, per the caller's organisation.

igni-core lets `read_document` show images to a model only when its entry
says `multimodal: true`. The router may send a request to any connection
serving the model, so the flag is true only when every connection the
caller's organisation may use for it is multimodal; another
organisation's connections never count. A person, an app and a space in
one organisation get the same answer, and the per-organisation cache
keeps it.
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
from tests.backend_pool_fakes import FakeRedis, FakeRegistry
from tests.cloud_world import CloudOrg
from tests.conftest import auth_header

pytestmark = pytest.mark.anyio

EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
ACCESS = 'urn:ietf:params:oauth:token-type:access_token'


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


def _backend(backend_id: str, model: str, *, multimodal: bool, owner: str | None = None) -> InferenceBackend:
    return InferenceBackend(
        id=backend_id,
        base_url=f'http://{backend_id}.internal:8000/v1',
        models=[model],
        multimodal=multimodal,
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


def _pool(backends: list[InferenceBackend]) -> InferenceBackendPool:
    """A real pool over the portal's connections, each organisation's own ones scoped to it."""
    provider = InferenceBackendProvider(path='', inline='', registry=FakeRegistry(), pinned=_Connections(backends))
    pool = InferenceBackendPool(provider=provider, drains=_NoDrains())  # type: ignore[arg-type]
    redis = FakeRedis()

    async def _redis() -> FakeRedis:
        return redis

    pool._get_redis = _redis  # type: ignore[method-assign]
    return pool


@contextmanager
def _serving(backends: list[InferenceBackend]):
    pool = _pool(backends)
    with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: pool):
        yield


async def _flags(client, headers: dict[str, str]) -> dict[str, bool]:
    response = await client.get('/chat/models', headers=headers)
    assert response.status_code == 200, response.text
    return {entry['id']: entry['multimodal'] for entry in response.json()['models']}


async def _space_headers(client, app_headers: dict[str, str], app_id: str) -> dict[str, str]:
    space = (await client.put(f'/apps/{app_id}/spaces/cust-1', headers=app_headers)).json()
    token = (
        await client.post(
            '/oauth/token',
            data={
                'grant_type': EXCHANGE,
                'subject_token': app_headers['Authorization'].removeprefix('Bearer '),
                'subject_token_type': ACCESS,
                'space': space['space_id'],
            },
        )
    ).json()['access_token']
    return auth_header(token)


async def test_a_model_on_a_multimodal_connection_takes_images(client):
    acme = await CloudOrg(client).create()

    with _serving([_backend('vision', 'vl-model', multimodal=True)]):
        assert await _flags(client, acme.admin) == {'vl-model': True}


async def test_a_model_on_a_text_only_connection_does_not(client):
    acme = await CloudOrg(client).create()

    with _serving([_backend('text', 'text-model', multimodal=False)]):
        assert await _flags(client, acme.admin) == {'text-model': False}


async def test_one_text_only_connection_among_multimodal_ones_makes_it_false(client, services):
    """The router may pick either connection, so one that cannot read images rules the model out — in either order."""
    acme = await CloudOrg(client).create()

    for order in ([True, False], [False, True]):
        services.catalog.clear()
        with _serving([_backend(f'n{i}', 'm', multimodal=flag) for i, flag in enumerate(order)]):
            assert await _flags(client, acme.admin) == {'m': False}, order


async def test_another_organisations_connections_never_count(client):
    """Globex's text-only connection does not take images away from Acme, nor its multimodal one give them."""
    acme = await CloudOrg(client).create()
    globex = await CloudOrg(client, slug='globex').create()
    backends = [
        _backend('acme-vision', 'm', multimodal=True, owner=acme.org_id),
        _backend('globex-text', 'm', multimodal=False, owner=globex.org_id),
        _backend('acme-text', 'n', multimodal=False, owner=acme.org_id),
        _backend('globex-vision', 'n', multimodal=True, owner=globex.org_id),
    ]

    with _serving(backends):
        by_acme = await _flags(client, acme.admin)
        by_globex = await _flags(client, globex.admin)

    assert by_acme == {'m': True, 'n': False}
    assert by_globex == {'m': False, 'n': True}


async def test_a_shared_text_only_connection_counts_for_every_organisation(client):
    acme = await CloudOrg(client).create()

    with _serving(
        [_backend('acme-vision', 'm', multimodal=True, owner=acme.org_id), _backend('shared', 'm', multimodal=False)]
    ):
        assert await _flags(client, acme.admin) == {'m': False}


async def test_a_person_an_app_and_a_space_get_the_same_flags(client):
    acme = await CloudOrg(client).create()
    app = await acme.app()
    app_headers = await acme.app_token(app)
    backends = [
        _backend('shared-text', 'igni-1.0-27b', multimodal=False),
        _backend('acme-vision', 'vl-model', multimodal=True, owner=acme.org_id),
    ]

    with _serving(backends):
        by_person = await _flags(client, acme.admin)
        by_app = await _flags(client, app_headers)
        by_space = await _flags(client, await _space_headers(client, app_headers, app.client_id))

    assert by_person == {'igni-1.0-27b': False, 'vl-model': True}
    assert by_app == by_person
    assert by_space == by_person


async def test_the_group_pin_leads_and_keeps_its_flag(client):
    acme = await CloudOrg(client).create()
    app = await acme.app()
    app_headers = await acme.app_token(app)
    group = await client.post(
        '/portal/groups', json={'name': 'Vision', 'default_model': 'vl-model'}, headers=acme.admin
    )
    assert group.status_code == 201, group.text
    assigned = await client.patch(
        f'/portal/apps/{app.client_id}', json={'group_id': group.json()['id']}, headers=acme.admin
    )
    assert assigned.status_code == 200, assigned.text

    with _serving(
        [_backend('shared-text', 'igni-1.0-27b', multimodal=False), _backend('vision', 'vl-model', multimodal=True)]
    ):
        response = await client.get('/chat/models', headers=app_headers)

    assert [(entry['id'], entry['multimodal']) for entry in response.json()['models']] == [
        ('vl-model', True),
        ('igni-1.0-27b', False),
    ]


async def test_the_organisations_cache_holds_the_flag(client, services):
    """A second read within the minute is the cached list, flag included, even with the connections changed."""
    acme = await CloudOrg(client).create()

    with _serving([_backend('vision', 'vl-model', multimodal=True)]):
        await _flags(client, acme.admin)
    with _serving([_backend('vision', 'vl-model', multimodal=False)]):
        assert await _flags(client, acme.admin) == {'vl-model': True}
    assert [(m.id, m.multimodal) for m in await services.catalog.models(org_id=acme.org_id)] == [('vl-model', True)]
