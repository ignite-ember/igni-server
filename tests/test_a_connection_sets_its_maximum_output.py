"""A portal connection's maximum output: set when adding, changed or cleared when editing, and served.

Absent from an edit leaves it; null goes back to the model family's
default. What is stored is what `/chat/models` reports and what the proxy
holds a request to.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.pool_manager import PoolManager
from tests.conftest import auth_header, create_org, create_user, make_token
from tests.portal_backends import added

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures('no_probing')]

NODE = {
    'node_id': 'claude-gw',
    'base_url': 'http://claude-gw.internal:8000/v1',
    'models': ['claude-sonnet-5-5'],
}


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


async def _stored(client, node_id: str, admin: dict[str, str]) -> int | None:
    resp = await client.get(f'/portal/inference/nodes/{node_id}', headers=admin)
    assert resp.status_code == 200, resp.text
    return resp.json()['max_output_tokens']


async def _edit(client, node_id: str, admin: dict[str, str], body: dict) -> None:
    resp = await client.patch(f'/portal/inference/nodes/{node_id}', json=body, headers=admin)
    assert resp.status_code == 200, resp.text


async def test_a_connection_added_with_one_keeps_it(client, admin):
    resp = await client.post('/portal/inference/nodes', json={**NODE, 'max_output_tokens': 32_000}, headers=admin)

    assert resp.status_code == 201, resp.text
    assert resp.json()['max_output_tokens'] == 32_000
    assert await _stored(client, resp.json()['node_id'], admin) == 32_000


async def test_a_connection_added_without_one_has_none(client, admin):
    node_id = await added(client, NODE, admin)

    assert await _stored(client, node_id, admin) is None


async def test_an_edit_changes_it_and_null_clears_it(client, admin):
    node_id = await added(client, {**NODE, 'max_output_tokens': 32_000}, admin)

    await _edit(client, node_id, admin, {'max_output_tokens': 16_000})
    assert await _stored(client, node_id, admin) == 16_000

    await _edit(client, node_id, admin, {'max_output_tokens': None})
    assert await _stored(client, node_id, admin) is None


async def test_an_edit_that_does_not_name_it_leaves_it(client, admin):
    node_id = await added(client, {**NODE, 'max_output_tokens': 32_000}, admin)

    await _edit(client, node_id, admin, {'max_concurrent': 8})

    assert await _stored(client, node_id, admin) == 32_000


@pytest.mark.parametrize('value', [0, -1])
async def test_a_maximum_below_one_is_refused(client, admin, value):
    resp = await client.post('/portal/inference/nodes', json={**NODE, 'max_output_tokens': value}, headers=admin)
    assert resp.status_code == 422

    node_id = await added(client, {**NODE, 'node_id': f'other{-value}'}, admin)
    resp = await client.patch(f'/portal/inference/nodes/{node_id}', json={'max_output_tokens': value}, headers=admin)
    assert resp.status_code == 422


async def test_the_stored_maximum_is_what_the_model_list_and_the_router_see(client, admin, services):
    node_id = await added(client, {**NODE, 'max_output_tokens': 20_000}, admin)

    listed = (await client.get('/chat/models', headers=admin)).json()['models']
    (backend,) = [b for b in await PoolManager().provider.load() if b.id == node_id]

    assert [(entry['id'], entry['max_output_tokens']) for entry in listed] == [('claude-sonnet-5-5', 20_000)]
    assert backend.max_output_tokens == 20_000

    await _edit(client, node_id, admin, {'max_output_tokens': None})
    services.catalog.clear()
    listed = (await client.get('/chat/models', headers=admin)).json()['models']

    assert [(entry['id'], entry['max_output_tokens']) for entry in listed] == [('claude-sonnet-5-5', 128_000)]
