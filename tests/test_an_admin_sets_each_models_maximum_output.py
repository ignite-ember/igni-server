"""An admin sets each model's maximum output on a connection, and it wins over every default.

The model tables only know families: `gpt-5-chat-latest` took `gpt-5`'s
128,000 although it writes far less. Rather than a new row per model, an
admin enters a model's maximum on the connection serving it. That number
is what `/chat/models` reports and what a request for the model is held
to; a model with none falls back to the connection's maximum, then to the
family's default. Names and numbers are audited.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.services.ai.backend import BackendLease, InferenceBackend
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.model_output_limit import ModelOutputLimit
from app.services.ai.pool_manager import PoolManager
from tests.conftest import audit_rows, auth_header, create_org, create_user, make_token
from tests.portal_backends import added

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures('no_probing')]

NODE = {
    'node_id': 'openai',
    'base_url': 'http://openai-gw.internal:8000/v1',
    'models': ['gpt-5-chat-latest', 'gpt-5', 'local-llm'],
}
CHAT_LATEST = {'model': 'gpt-5-chat-latest', 'max_output_tokens': 16_384}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture(autouse=True)
def services(app, only_pinned_nodes):
    """A fresh `ChatServices` over the pool the connections just added are in."""
    fresh = ChatServices()
    app.dependency_overrides[chat_services] = lambda: fresh
    yield fresh
    app.dependency_overrides.pop(chat_services, None)


@pytest.fixture
async def admin(db) -> dict[str, str]:
    await create_user(db, user_id='admin-1', email='admin@test.com', is_super_admin=True)
    org = await create_org(db, owner_user_id='admin-1', slug='acme', display_name='Acme')
    return auth_header(make_token('admin-1', org_id=str(org.id)))


async def _stored(client, node_id: str, admin: dict[str, str]) -> list[dict]:
    resp = await client.get(f'/portal/inference/nodes/{node_id}', headers=admin)
    assert resp.status_code == 200, resp.text
    return resp.json()['model_max_output_tokens']


async def _edit(client, node_id: str, admin: dict[str, str], body: dict):
    return await client.patch(f'/portal/inference/nodes/{node_id}', json=body, headers=admin)


async def _listed(client, admin: dict[str, str], services: ChatServices) -> dict[str, int | None]:
    services.catalog.clear()
    models = (await client.get('/chat/models', headers=admin)).json()['models']
    return {entry['id']: entry['max_output_tokens'] for entry in models}


class TestTheConnectionKeepsThem:
    async def test_added_with_some_it_keeps_them(self, client, admin):
        resp = await client.post(
            '/portal/inference/nodes', json={**NODE, 'model_max_output_tokens': [CHAT_LATEST]}, headers=admin
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()['model_max_output_tokens'] == [CHAT_LATEST]
        assert await _stored(client, resp.json()['node_id'], admin) == [CHAT_LATEST]

    async def test_added_without_any_it_has_none(self, client, admin):
        node_id = await added(client, NODE, admin)

        assert await _stored(client, node_id, admin) == []

    async def test_an_edit_replaces_them_and_an_empty_list_clears_them(self, client, admin):
        node_id = await added(client, {**NODE, 'model_max_output_tokens': [CHAT_LATEST]}, admin)
        other = {'model': 'local-llm', 'max_output_tokens': 4096}

        assert (await _edit(client, node_id, admin, {'model_max_output_tokens': [other]})).status_code == 200
        assert await _stored(client, node_id, admin) == [other]

        assert (await _edit(client, node_id, admin, {'model_max_output_tokens': []})).status_code == 200
        assert await _stored(client, node_id, admin) == []

    async def test_an_edit_that_does_not_name_them_leaves_them(self, client, admin):
        node_id = await added(client, {**NODE, 'model_max_output_tokens': [CHAT_LATEST]}, admin)

        await _edit(client, node_id, admin, {'max_output_tokens': 50_000})

        assert await _stored(client, node_id, admin) == [CHAT_LATEST]


class TestWhatIsRefused:
    @pytest.mark.parametrize('tokens', [0, -1, 1_000_001])
    async def test_a_number_below_one_or_past_a_million(self, client, admin, tokens):
        limit = [{'model': 'gpt-5', 'max_output_tokens': tokens}]

        created = await client.post(
            '/portal/inference/nodes', json={**NODE, 'model_max_output_tokens': limit}, headers=admin
        )
        node_id = await added(client, {**NODE, 'node_id': 'other'}, admin)
        edited = await _edit(client, node_id, admin, {'model_max_output_tokens': limit})

        assert (created.status_code, edited.status_code) == (422, 422)

    async def test_a_model_the_connection_does_not_serve(self, client, admin):
        limit = [{'model': 'gpt-4o', 'max_output_tokens': 8192}]

        resp = await client.post(
            '/portal/inference/nodes', json={**NODE, 'model_max_output_tokens': limit}, headers=admin
        )

        assert resp.status_code == 422, resp.text
        assert 'a maximum output is set for models it does not serve: gpt-4o' in resp.text

    async def test_a_model_named_twice(self, client, admin):
        limits = [CHAT_LATEST, {**CHAT_LATEST, 'max_output_tokens': 8192}]

        resp = await client.post(
            '/portal/inference/nodes', json={**NODE, 'model_max_output_tokens': limits}, headers=admin
        )

        assert resp.status_code == 422, resp.text
        assert 'a model has more than one maximum output: gpt-5-chat-latest' in resp.text

    async def test_dropping_a_model_that_still_has_one(self, client, admin):
        node_id = await added(client, {**NODE, 'model_max_output_tokens': [CHAT_LATEST]}, admin)

        resp = await _edit(client, node_id, admin, {'models': ['gpt-5']})

        assert resp.status_code == 422, resp.text


class TestTheModelListAndTheRouterUseThem:
    async def test_a_models_own_wins_then_the_connections_then_the_familys(self, client, admin, services):
        node_id = await added(client, {**NODE, 'model_max_output_tokens': [CHAT_LATEST]}, admin)

        assert await _listed(client, admin, services) == {
            'gpt-5-chat-latest': 16_384,
            'gpt-5': 128_000,
            'local-llm': None,
        }

        await _edit(client, node_id, admin, {'max_output_tokens': 64_000})
        assert await _listed(client, admin, services) == {
            'gpt-5-chat-latest': 16_384,
            'gpt-5': 64_000,
            'local-llm': 64_000,
        }

        await _edit(client, node_id, admin, {'model_max_output_tokens': []})
        assert (await _listed(client, admin, services))['gpt-5-chat-latest'] == 64_000

    async def test_the_smallest_any_connection_serving_it_sets_is_listed(self, client, admin, services):
        await added(client, {**NODE, 'model_max_output_tokens': [CHAT_LATEST]}, admin)
        await added(
            client,
            {**NODE, 'node_id': 'second', 'model_max_output_tokens': [{**CHAT_LATEST, 'max_output_tokens': 8192}]},
            admin,
        )

        assert (await _listed(client, admin, services))['gpt-5-chat-latest'] == 8192

    async def test_the_router_loads_them(self, client, admin):
        node_id = await added(client, {**NODE, 'model_max_output_tokens': [CHAT_LATEST]}, admin)

        (backend,) = [b for b in await PoolManager().provider.load() if b.id == node_id]

        assert backend.model_max_output_tokens == [ModelOutputLimit(**CHAT_LATEST)]


def test_a_lease_holds_a_request_to_its_models_own_maximum():
    backend = InferenceBackend(
        id='b',
        base_url='http://b.internal/v1',
        models=['gpt-5-chat-latest', 'gpt-5'],
        max_output_tokens=64_000,
        model_max_output_tokens=[ModelOutputLimit(**CHAT_LATEST)],
    )

    leases = [BackendLease.for_backend(backend, lease_id='l', model=model) for model in backend.models]

    assert [lease.max_output_tokens for lease in leases] == [16_384, 64_000]


async def test_setting_them_is_audited_with_names_and_numbers(client, admin):
    node_id = await added(client, {**NODE, 'model_max_output_tokens': [CHAT_LATEST]}, admin)
    await _edit(client, node_id, admin, {'model_max_output_tokens': []})
    await _edit(client, node_id, admin, {'max_concurrent': 8})

    rows = [r for r in reversed(audit_rows(actor_user_id='admin-1')) if '/inference/nodes' in r['route']]

    assert [(r['method'], (r['detail'] or {}).get('model_max_output_tokens')) for r in rows] == [
        ('POST', [CHAT_LATEST]),
        ('PATCH', []),
        ('PATCH', None),
    ]
