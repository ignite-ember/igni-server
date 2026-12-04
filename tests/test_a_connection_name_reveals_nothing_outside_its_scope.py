"""Adding a model connection never says whether a name is used where the caller cannot see.

Each organisation's connections live in its own database, and the server
picks every new connection's id — the name typed, plus a random suffix — so
an id an admin typed can never collide with, or reveal, another
organisation's. A name is refused only among the organisation's own
connections. Rows added before names keep their ids, and go by them.
"""

from __future__ import annotations

import re

import pytest

from app.db.sql.inference_nodes import InferenceNodeDB
from app.services.ai.backend import InferenceBackend
from app.services.ai.pool_manager import PoolManager
from tests.conftest import auth_header, create_org, create_user, make_token
from tests.portal_backends import added

pytestmark = pytest.mark.usefixtures('no_probing', 'only_pinned_nodes')

#: What a generated id looks like for the name ``gpu``.
GENERATED = re.compile(r'^gpu-[0-9a-f]{8}$')


def _node(name: str, host: str, **extra) -> dict:
    return {'node_id': name, 'base_url': f'http://{host}:8000/v1', 'models': [f'{host}-model'], **extra}


@pytest.fixture
async def orgs(db):
    """Org A and org B, each with its admin, and a super admin in an org of their own."""
    await create_user(db, user_id='super-1', email='super@test.com', is_super_admin=True)
    await create_user(db, user_id='admin-a', email='a@test.com')
    await create_user(db, user_id='admin-b', email='b@test.com')
    home = await create_org(db, owner_user_id='super-1', slug='home', display_name='Home')
    org_a = await create_org(db, owner_user_id='admin-a', slug='org-a', display_name='Org A')
    org_b = await create_org(db, owner_user_id='admin-b', slug='org-b', display_name='Org B')
    return {
        'super': auth_header(make_token('super-1', org_id=str(home.id))),
        'a': auth_header(make_token('admin-a', org_id=str(org_a.id))),
        'b': auth_header(make_token('admin-b', org_id=str(org_b.id))),
        'a_id': str(org_a.id),
        'b_id': str(org_b.id),
    }


async def _legacy(node_id: str, *, owner: str, host: str) -> None:
    """A row added before names: its id is the one typed, and it has no name."""
    backend = InferenceBackend(id=node_id, base_url=f'http://{host}:8000/v1', models=[f'{host}-model'])
    await InferenceNodeDB().create(owner, backend, created_by_user_id='super-1')
    PoolManager().provider.invalidate(owner)


class TestAnOrganisationAdminLearnsNothing:
    async def test_a_name_another_organisation_uses_is_free(self, client, orgs):
        theirs = await added(client, _node('gpu', '10.2.0.1'), orgs['b'])

        resp = await client.post('/portal/inference/nodes', json=_node('gpu', '10.1.0.1'), headers=orgs['a'])

        assert resp.status_code == 201, resp.text
        assert resp.json()['name'] == 'gpu'
        assert GENERATED.match(resp.json()['node_id'])
        assert resp.json()['node_id'] != theirs

    async def test_an_id_another_organisation_holds_from_before_names_is_free(self, client, orgs):
        await _legacy('gpu', owner=orgs['b_id'], host='10.2.0.1')

        resp = await client.post('/portal/inference/nodes', json=_node('gpu', '10.1.0.1'), headers=orgs['a'])

        assert resp.status_code == 201, resp.text
        assert (resp.json()['name'], resp.json()['owner_org_id']) == ('gpu', orgs['a_id'])
        assert GENERATED.match(resp.json()['node_id'])

    async def test_the_answer_is_the_same_whether_or_not_the_name_is_used_elsewhere(self, client, orgs):
        theirs = await added(client, _node('gpu', '10.2.0.1'), orgs['b'])
        clash = await client.post('/portal/inference/nodes', json=_node('gpu', '10.1.0.1'), headers=orgs['a'])
        await client.delete(f'/portal/inference/nodes/{clash.json()["node_id"]}', headers=orgs['a'])
        await client.delete(f'/portal/inference/nodes/{theirs}', headers=orgs['b'])

        alone = await client.post('/portal/inference/nodes', json=_node('gpu', '10.1.0.1'), headers=orgs['a'])

        assert clash.status_code == alone.status_code == 201
        assert {**clash.json(), 'node_id': ''} == {**alone.json(), 'node_id': ''}
        assert GENERATED.match(clash.json()['node_id']) and GENERATED.match(alone.json()['node_id'])

    async def test_the_portal_shows_the_name_chosen(self, client, orgs):
        await added(client, _node('gpu', '10.2.0.1'), orgs['b'])
        node_id = await added(client, _node('gpu', '10.1.0.1'), orgs['a'])

        nodes = (await client.get('/portal/inference', headers=orgs['a'])).json()['nodes']
        read = (await client.get(f'/portal/inference/nodes/{node_id}', headers=orgs['a'])).json()

        assert [(n['id'], n['name']) for n in nodes] == [(node_id, 'gpu')]
        assert (read['node_id'], read['name']) == (node_id, 'gpu')


class TestAClashTheCallerCanSee:
    async def test_its_own_organisations_name_is_a_409(self, client, orgs):
        await added(client, _node('gpu', '10.1.0.1'), orgs['a'])

        resp = await client.post('/portal/inference/nodes', json=_node('gpu', '10.1.0.2'), headers=orgs['a'])

        assert resp.status_code == 409, resp.text
        assert (
            resp.json()['detail'] == "This organisation already has a connection called 'gpu'. Choose a different name."
        )

    async def test_its_own_id_from_before_names_is_a_409(self, client, orgs):
        await _legacy('gpu', owner=orgs['a_id'], host='10.1.0.1')

        resp = await client.post('/portal/inference/nodes', json=_node('gpu', '10.1.0.2'), headers=orgs['a'])

        assert resp.status_code == 409, resp.text
        assert 'already has a connection called' in resp.json()['detail']


class TestOtherOrganisationsAreUnaffected:
    async def test_their_connection_keeps_its_id_definition_and_routing(self, client, orgs):
        theirs = await added(client, _node('gpu', '10.2.0.1'), orgs['b'])
        before = (await client.get(f'/portal/inference/nodes/{theirs}', headers=orgs['b'])).json()

        await added(client, _node('gpu', '10.1.0.1'), orgs['a'])

        after = (await client.get(f'/portal/inference/nodes/{theirs}', headers=orgs['b'])).json()
        listed = (await client.get('/portal/inference', headers=orgs['b'])).json()['nodes']
        pool = PoolManager().get_pool()
        lease = await pool.acquire('admin-b', org_id=orgs['b_id'])
        await pool.release(lease)
        assert after == before
        assert [n['id'] for n in listed] == [theirs]
        assert lease.backend_id == theirs

    async def test_a_legacy_row_keeps_its_id_and_goes_by_it(self, client, orgs):
        await _legacy('gpu', owner=orgs['b_id'], host='10.2.0.1')

        await added(client, _node('gpu', '10.1.0.1'), orgs['a'])

        read = (await client.get('/portal/inference/nodes/gpu', headers=orgs['b'])).json()
        assert (read['node_id'], read['name'], read['base_url']) == ('gpu', 'gpu', 'http://10.2.0.1:8000/v1')
