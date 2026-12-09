"""A connection remembers every model its own server listed, served or not, so the portal can offer the rest.

The add dialog asks the server what it serves and the admin picks some;
the others were forgotten, so a model left out at first could only be
added by typing its exact id. Now the list is kept (`discovered_models`)
and `POST /portal/inference/nodes/{node_id}/discover` asks again with the
stored address and credentials. A cloud whose provider lists (Anthropic, Bedrock)
is kept and asked again the same way; Vertex AI's and Azure's models are typed.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.services.ai.schemas import HealthState, NodeHealth, ProbedNode
from tests.conftest import add_member, auth_header, create_org, create_user, make_token
from tests.portal_backends import added, BEDROCK, VERTEX_CLAUDE

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures('no_probing', 'only_pinned_nodes')]

NODE = {
    'node_id': 'gpu-01',
    'base_url': 'http://gpu-01.internal:8000/v1',
    'models': ['base-27b'],
    'api_key': 'sk-node',
}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


class Admins:
    """A super admin's headers and a plain member's, in one organisation."""

    def __init__(self, admin: dict[str, str], member: dict[str, str]) -> None:
        self.admin = admin
        self.member = member


@pytest.fixture
async def people(db) -> Admins:
    await create_user(db, user_id='admin-1', email='admin@test.com', is_super_admin=True)
    org = await create_org(db, owner_user_id='admin-1', slug='acme', display_name='Acme')
    await create_user(db, user_id='dev-1', email='dev@test.com')
    await add_member(db, org_id=str(org.id), user_id='dev-1', role='member')
    return Admins(
        admin=auth_header(make_token('admin-1', org_id=str(org.id))),
        member=auth_header(make_token('dev-1', org_id=str(org.id))),
    )


@pytest.fixture
def admin(people: Admins) -> dict[str, str]:
    return people.admin


class FakeServer:
    """What the server answers when asked for its models, and every address and key it was asked with."""

    def __init__(self) -> None:
        self.models = ['base-27b', 'sql-expert']
        self.state = HealthState.HEALTHY
        self.needs_credentials = False
        self.asked: list[tuple[str, str | None]] = []

    async def list_models(self, *, base_url: str, api_key: str | None = None) -> ProbedNode:
        self.asked.append((base_url, api_key))
        return ProbedNode(
            health=NodeHealth(state=self.state, detail='said', latency_ms=4.0),
            models=self.models,
            needs_credentials=self.needs_credentials,
        )


@pytest.fixture
def server(monkeypatch) -> FakeServer:
    fake = FakeServer()

    async def _list(self, *, base_url, api_key=None):
        return await fake.list_models(base_url=base_url, api_key=api_key)

    monkeypatch.setattr('app.services.ai.health.NodeHealthProbe.list_models', _list)
    return fake


async def _found(client, node_id: str, admin: dict[str, str]) -> list[str] | None:
    resp = await client.get(f'/portal/inference/nodes/{node_id}', headers=admin)
    assert resp.status_code == 200, resp.text
    return resp.json()['discovered_models']


class TestAddingKeepsTheList:
    async def test_added_with_what_it_found_it_keeps_all_of_it(self, client, admin):
        node_id = await added(client, {**NODE, 'discovered_models': ['base-27b', 'sql-expert', 'docs-writer']}, admin)

        assert await _found(client, node_id, admin) == ['base-27b', 'sql-expert', 'docs-writer']

    async def test_added_without_one_it_was_never_asked(self, client, admin):
        node_id = await added(client, NODE, admin)

        assert await _found(client, node_id, admin) is None

    async def test_a_listing_clouds_list_is_kept(self, client, admin):
        node_id = await added(client, {**BEDROCK, 'discovered_models': ['claude-opus-5-5', 'other']}, admin)

        assert await _found(client, node_id, admin) == ['claude-opus-5-5', 'other']

    async def test_the_list_of_a_cloud_that_does_not_list_is_not_kept(self, client, admin):
        node_id = await added(client, {**VERTEX_CLAUDE, 'discovered_models': ['claude-opus-5-5', 'other']}, admin)

        assert await _found(client, node_id, admin) is None


class TestAskingAgain:
    async def test_it_asks_with_the_stored_address_and_key_and_keeps_the_answer(self, client, admin, server):
        node_id = await added(client, NODE, admin)

        resp = await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        assert resp.status_code == 200, resp.text
        assert resp.json()['reachable'] is True
        assert resp.json()['models'] == ['base-27b', 'sql-expert']
        assert server.asked == [('http://gpu-01.internal:8000/v1', 'sk-node')]
        assert await _found(client, node_id, admin) == ['base-27b', 'sql-expert']

    async def test_it_changes_nothing_it_serves(self, client, admin, server):
        node_id = await added(client, NODE, admin)

        await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        resp = await client.get(f'/portal/inference/nodes/{node_id}', headers=admin)
        assert resp.json()['models'] == ['base-27b']

    async def test_an_unreachable_server_leaves_what_was_found_before(self, client, admin, server):
        node_id = await added(client, {**NODE, 'discovered_models': ['base-27b', 'old']}, admin)
        server.models, server.state = [], HealthState.UNREACHABLE

        resp = await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        assert resp.status_code == 200
        assert resp.json()['reachable'] is False
        assert await _found(client, node_id, admin) == ['base-27b', 'old']

    async def test_a_refused_key_leaves_what_was_found_before(self, client, admin, server):
        node_id = await added(client, {**NODE, 'discovered_models': ['base-27b', 'old']}, admin)
        server.models, server.state, server.needs_credentials = [], HealthState.DEGRADED, True

        resp = await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        assert resp.json()['needs_credentials'] is True
        assert await _found(client, node_id, admin) == ['base-27b', 'old']

    async def test_a_server_that_lists_nothing_is_remembered_as_listing_nothing(self, client, admin, server):
        node_id = await added(client, {**NODE, 'discovered_models': ['old']}, admin)
        server.models = []

        await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        assert await _found(client, node_id, admin) == []

    async def test_a_cloud_that_does_not_list_is_refused_and_nothing_is_asked(self, client, admin, server):
        node_id = await added(client, VERTEX_CLAUDE, admin)

        resp = await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=admin)

        assert resp.status_code == 422
        assert resp.json()['detail'] == (
            f"Connection {node_id!r} is on vertex_anthropic, whose provider does not list its models: add each by "
            'its id and test it'
        )
        assert server.asked == []

    async def test_an_unknown_connection_is_404(self, client, admin, server):
        resp = await client.post('/portal/inference/nodes/nothing-here/discover', headers=admin)

        assert resp.status_code == 404
        assert server.asked == []

    async def test_a_member_may_not_ask(self, client, people, server):
        node_id = await added(client, NODE, people.admin)

        resp = await client.post(f'/portal/inference/nodes/{node_id}/discover', headers=people.member)

        assert resp.status_code == 403
        assert server.asked == []
