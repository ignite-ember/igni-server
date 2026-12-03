"""An app's igni and a space's discover the models their chat is routed to.

`/v1/chat/models` takes the callers `/v1/chat/completions` takes: a
person's session, an app's token or a space's (`docs/service-identity.md`
§11, §17). The list is the caller organisation's own connections and the
shared ones; an app in a group, or its space, has the group's model first,
the one igni-core takes as its default.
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


def _backend(backend_id: str, *models: str, owner: str | None = None) -> InferenceBackend:
    return InferenceBackend(
        id=backend_id, base_url=f'http://{backend_id}.internal:8000/v1', models=list(models), owner_org_id=owner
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
def _serving(pool: InferenceBackendPool):
    with patch('app.services.ai.pool_manager.PoolManager.get_pool', new=lambda _self: pool):
        yield


async def _two_orgs(client) -> tuple[CloudOrg, CloudOrg, InferenceBackendPool]:
    acme = await CloudOrg(client).create()
    globex = await CloudOrg(client, slug='globex').create()
    pool = _pool(
        [
            _backend('shared', 'igni-1.0-27b', 'legal-reviewer'),
            _backend('acme-own', 'acme-model', owner=acme.org_id),
            _backend('globex-own', 'globex-model', owner=globex.org_id),
        ]
    )
    return acme, globex, pool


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


async def _listed(client, headers: dict[str, str]) -> list[str]:
    response = await client.get('/chat/models', headers=headers)
    assert response.status_code == 200, response.text
    return [entry['id'] for entry in response.json()['models']]


async def _in_legal(client, acme: CloudOrg, app_id: str) -> None:
    """The admin puts the app in a group that pins `legal-reviewer`."""
    group = await client.post(
        '/portal/groups', json={'name': 'Legal', 'default_model': 'legal-reviewer'}, headers=acme.admin
    )
    assert group.status_code == 201, group.text
    assigned = await client.patch(f'/portal/apps/{app_id}', json={'group_id': group.json()['id']}, headers=acme.admin)
    assert assigned.status_code == 200, assigned.text


async def test_an_app_token_gets_its_orgs_models_and_the_shared_ones(client):
    acme, _globex, pool = await _two_orgs(client)
    app = await acme.app()

    with _serving(pool):
        listed = await _listed(client, await acme.app_token(app))

    assert listed == ['igni-1.0-27b', 'legal-reviewer', 'acme-model']


async def test_a_space_token_gets_its_apps_models(client):
    acme, _globex, pool = await _two_orgs(client)
    app = await acme.app()
    app_headers = await acme.app_token(app)

    with _serving(pool):
        listed = await _listed(client, await _space_headers(client, app_headers, app.client_id))

    assert listed == ['igni-1.0-27b', 'legal-reviewer', 'acme-model']


async def test_an_app_in_a_group_gets_the_groups_model_first(client):
    acme, _globex, pool = await _two_orgs(client)
    app = await acme.app()
    app_headers = await acme.app_token(app)

    with _serving(pool):
        await _in_legal(client, acme, app.client_id)
        by_app = await _listed(client, app_headers)
        by_space = await _listed(client, await _space_headers(client, app_headers, app.client_id))

    assert by_app == ['legal-reviewer', 'igni-1.0-27b', 'acme-model']
    assert by_space == by_app, "a space's chat is routed to its app's group model too"


async def test_another_orgs_connection_never_appears(client):
    acme, globex, pool = await _two_orgs(client)
    acme_app = await acme.app()
    globex_app = await globex.app('Globex bot')

    with _serving(pool):
        by_acme = await _listed(client, await acme.app_token(acme_app))
        by_globex = await _listed(client, await globex.app_token(globex_app))

    assert 'globex-model' not in by_acme
    assert by_globex == ['igni-1.0-27b', 'legal-reviewer', 'globex-model']


async def test_a_persons_answer_is_unchanged_by_the_groups_their_org_pins(client):
    """A person's list keeps the catalogue's order and shape, even with an app of theirs in a pinning group."""
    acme, _globex, pool = await _two_orgs(client)
    app = await acme.app()

    with _serving(pool):
        await _in_legal(client, acme, app.client_id)
        response = await client.get('/chat/models', headers=acme.admin)

    assert response.status_code == 200
    assert response.json() == {
        'models': [
            {'id': 'igni-1.0-27b', 'api': 'openai', 'multimodal': False, 'max_output_tokens': None},
            {'id': 'legal-reviewer', 'api': 'openai', 'multimodal': False, 'max_output_tokens': None},
            {'id': 'acme-model', 'api': 'openai', 'multimodal': False, 'max_output_tokens': None},
        ]
    }


async def test_the_group_pin_is_not_cached_into_the_orgs_listing(client, services):
    """The 60-second cache is the organisation's; a pin reorders only the app's answer, never the cached list."""
    acme, _globex, pool = await _two_orgs(client)
    app = await acme.app()
    app_headers = await acme.app_token(app)

    with _serving(pool):
        await _in_legal(client, acme, app.client_id)
        await _listed(client, app_headers)
        cached = [entry.id for entry in await services.catalog.models(org_id=acme.org_id)]

    assert cached == ['igni-1.0-27b', 'legal-reviewer', 'acme-model']
