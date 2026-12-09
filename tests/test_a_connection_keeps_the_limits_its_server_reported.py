"""A connection keeps the limits its own server's listing reported, and Refresh models asks again.

Adding an own server carries what the probe reported (`detected_limits`);
`POST /portal/inference/nodes/{node_id}/discover` replaces it with what the
server says now, and the model list uses it at once where neither the model
nor the connection sets a maximum. A cloud's models are typed, so it keeps none.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.services.ai.chat.services import chat_services, ChatServices
from app.services.ai.detected_limits import DetectedLimits
from app.services.ai.schemas import HealthState, NodeHealth, ProbedNode
from tests.conftest import auth_header, create_org, create_user, make_token
from tests.portal_backends import added, ANTHROPIC, AZURE, routed

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures('no_probing')]

NODE = {'node_id': 'gpu-01', 'base_url': 'http://gpu-01.internal:8000/v1', 'models': ['qwen', 'llama']}
QWEN = {'model': 'qwen', 'max_output_tokens': 32_000, 'context_length': 131_072}
LLAMA = {'model': 'llama', 'max_output_tokens': None, 'context_length': 8_192}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
def services(app, only_pinned_nodes):
    fresh = ChatServices()
    app.dependency_overrides[chat_services] = lambda: fresh
    yield fresh
    app.dependency_overrides.pop(chat_services, None)


@pytest.fixture
async def admin(db, services) -> dict[str, str]:
    await create_user(db, user_id='admin-1', email='admin@test.com', is_super_admin=True)
    org = await create_org(db, owner_user_id='admin-1', slug='acme', display_name='Acme')
    return auth_header(make_token('admin-1', org_id=str(org.id)))


class FakeServer:
    """What the server's listing reports now."""

    def __init__(self) -> None:
        self.detected = [DetectedLimits(model='qwen', max_output_tokens=16_000, context_length=65_536)]
        self.state = HealthState.HEALTHY

    async def list_models(self, *, base_url: str, api_key: str | None = None) -> ProbedNode:
        return ProbedNode(
            health=NodeHealth(state=self.state, latency_ms=3.0),
            models=[] if self.state is HealthState.UNREACHABLE else ['qwen', 'llama'],
            detected=[] if self.state is HealthState.UNREACHABLE else self.detected,
        )


@pytest.fixture
def server(monkeypatch) -> FakeServer:
    fake = FakeServer()

    async def _list(self, *, base_url, api_key=None):
        return await fake.list_models(base_url=base_url, api_key=api_key)

    monkeypatch.setattr('app.services.ai.health.NodeHealthProbe.list_models', _list)
    return fake


async def _kept(client, node_id: str, admin: dict[str, str]) -> list[dict]:
    resp = await client.get(f'/portal/inference/nodes/{node_id}', headers=admin)
    assert resp.status_code == 200, resp.text
    return resp.json()['detected_limits']


async def _listed(client, admin: dict[str, str], services: ChatServices) -> dict[str, tuple]:
    services.catalog.clear()
    models = (await client.get('/chat/models', headers=admin)).json()['models']
    return {e['id']: (e['max_output_tokens'], e['max_output_tokens_source'], e['context_length']) for e in models}


class TestAdding:
    async def test_the_probe_answers_with_what_it_reported(self, client, admin, server):
        resp = await client.post('/portal/inference/nodes/discover', json={'base_url': NODE['base_url']}, headers=admin)

        assert resp.json()['detected'] == [{'model': 'qwen', 'max_output_tokens': 16_000, 'context_length': 65_536}]

    async def test_added_with_what_was_reported_it_keeps_it(self, client, admin):
        node_id = await added(client, {**NODE, 'detected_limits': [QWEN, LLAMA]}, admin)

        assert await _kept(client, node_id, admin) == [QWEN, LLAMA]

    async def test_added_without_it_keeps_none(self, client, admin):
        node_id = await added(client, NODE, admin)

        assert await _kept(client, node_id, admin) == []

    async def test_a_listing_clouds_is_kept(self, client, admin):
        claude = {**QWEN, 'model': 'claude-opus-5-5'}
        node_id = await added(client, {**ANTHROPIC, 'detected_limits': [claude]}, admin)

        assert await _kept(client, node_id, admin) == [claude]

    async def test_the_limits_of_a_cloud_that_does_not_list_are_not_kept(self, client, admin):
        node_id = await added(client, {**AZURE, 'detected_limits': [{**QWEN, 'model': 'gpt-5'}]}, admin)

        assert await _kept(client, node_id, admin) == []

    async def test_the_router_loads_it(self, client, admin):
        await added(client, {**NODE, 'detected_limits': [QWEN]}, admin)

        (backend,) = (await routed()).values()
        assert backend.detected_limits == [DetectedLimits.model_validate(QWEN)]

    async def test_the_model_list_uses_it_where_nothing_is_set(self, client, admin, services):
        await added(client, {**NODE, 'detected_limits': [QWEN, LLAMA]}, admin)

        assert await _listed(client, admin, services) == {
            'qwen': (32_000, 'detected', 131_072),
            'llama': (None, None, 8_192),
        }


class TestRefreshing:
    async def test_refresh_replaces_what_was_reported_before(self, client, admin, server):
        node_id = await added(client, {**NODE, 'detected_limits': [QWEN, LLAMA]}, admin)

        resp = await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        assert resp.json()['detected'] == [{'model': 'qwen', 'max_output_tokens': 16_000, 'context_length': 65_536}]
        assert await _kept(client, node_id, admin) == [
            {'model': 'qwen', 'max_output_tokens': 16_000, 'context_length': 65_536}
        ]

    async def test_the_model_list_follows_at_once(self, client, admin, services, server):
        node_id = await added(client, {**NODE, 'detected_limits': [QWEN]}, admin)
        await _listed(client, admin, services)

        await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        assert (await _listed(client, admin, services))['qwen'] == (16_000, 'detected', 65_536)

    async def test_an_unreachable_server_leaves_what_was_reported_before(self, client, admin, server):
        node_id = await added(client, {**NODE, 'detected_limits': [QWEN]}, admin)
        server.state = HealthState.UNREACHABLE

        await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        assert await _kept(client, node_id, admin) == [QWEN]

    async def test_what_the_admin_set_still_wins(self, client, admin, services, server):
        node_id = await added(client, {**NODE, 'max_output_tokens': 4_000}, admin)

        await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        assert (await _listed(client, admin, services))['qwen'] == (4_000, 'connection', 65_536)
