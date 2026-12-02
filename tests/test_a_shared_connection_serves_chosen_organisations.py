"""A super admin decides which organisations may use a shared model connection.

A shared connection serves every organisation until the super admin chooses
some. Chosen, it routes, lists and validates a pin only for them; to every
other organisation it is as if it were not there. The super admin still
sees it. An organisation's own connection serves only that organisation and
cannot be narrowed further; a connection the static file or a node's
registration defines stays open to every organisation.
"""

from __future__ import annotations

import pytest

from app.db.sql.inference_nodes import InferenceNodeDB
from app.services.ai.backend_provider import BackendConfigError
from app.services.ai.pool_manager import PoolManager
from app.services.ai.schemas import ModelNotAvailableError
from tests.conftest import audit_rows, auth_header, create_org, create_user, make_token
from tests.portal_backends import routed

pytestmark = pytest.mark.usefixtures('no_probing', 'only_pinned_nodes', 'own_chat_services')

OPEN = {'node_id': 'open-1', 'base_url': 'http://10.9.0.1:8000/v1', 'models': ['open-model']}
NARROW = {'node_id': 'narrow-1', 'base_url': 'http://10.9.0.2:8000/v1', 'models': ['narrow-model']}


@pytest.fixture
def own_chat_services(app):
    """`/chat/models` builds its catalog on this test's pool, and no later test inherits it."""
    before = dict(app.state._state)
    app.state._state.pop('chat_services', None)
    yield
    app.state._state.clear()
    app.state._state.update(before)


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
        'home_id': str(home.id),
        'a_id': str(org_a.id),
        'b_id': str(org_b.id),
    }


@pytest.fixture
async def narrowed(client, orgs):
    """An open shared connection, and one shared with org A only."""
    opened = await client.post('/portal/inference/nodes', json=OPEN, headers=orgs['super'])
    chosen = await client.post(
        '/portal/inference/nodes',
        json={**NARROW, 'available_to': 'chosen', 'org_ids': [orgs['a_id']]},
        headers=orgs['super'],
    )
    assert opened.status_code == 201, opened.text
    assert chosen.status_code == 201, chosen.text
    # Each connection's id, by the name it was added under: the server chooses ids.
    return {**orgs, **{resp.json()['name']: resp.json()['node_id'] for resp in (opened, chosen)}}


async def _listed(client, headers: dict[str, str]) -> list[str]:
    response = await client.get('/portal/inference', headers=headers)
    assert response.status_code == 200, response.text
    return sorted(node['name'] for node in response.json()['nodes'])


async def _chat_models(client, headers: dict[str, str]) -> list[str]:
    response = await client.get('/chat/models', headers=headers)
    assert response.status_code == 200, response.text
    return sorted(entry['id'] for entry in response.json()['models'])


class TestTheSuperAdminChooses:
    async def test_a_new_shared_connection_serves_every_organisation(self, client, orgs):
        response = await client.post('/portal/inference/nodes', json=OPEN, headers=orgs['super'])

        assert (response.json()['available_to'], response.json()['available_org_ids']) == ('all', [])
        assert (await routed())['open-1'].available_org_ids is None

    async def test_choosing_on_add_is_returned_and_audited(self, client, narrowed):
        detail = (await client.get(f"/portal/inference/nodes/{narrowed['narrow-1']}", headers=narrowed['super'])).json()

        assert (detail['available_to'], detail['available_org_ids']) == ('chosen', [narrowed['a_id']])
        [row] = [r for r in audit_rows(route='/v1/portal/inference/nodes') if r['detail']]
        assert row['detail'] == {
            'connection': narrowed['narrow-1'],
            'mode': {'from': 'all', 'to': 'chosen'},
            'organisations': {'from': '', 'to': narrowed['a_id']},
        }

    async def test_an_edit_chooses_and_widens_again(self, client, narrowed):
        chosen = await client.patch(
            f"/portal/inference/nodes/{narrowed['open-1']}",
            json={'available_to': 'chosen', 'org_ids': [narrowed['b_id']]},
            headers=narrowed['super'],
        )
        renamed = await client.patch(
            f"/portal/inference/nodes/{narrowed['open-1']}", json={'max_concurrent': 8}, headers=narrowed['super']
        )
        widened = await client.patch(
            f"/portal/inference/nodes/{narrowed['narrow-1']}", json={'available_to': 'all'}, headers=narrowed['super']
        )

        assert chosen.status_code == 200, chosen.text
        assert (chosen.json()['available_to'], chosen.json()['available_org_ids']) == ('chosen', [narrowed['b_id']])
        assert renamed.json()['available_org_ids'] == [narrowed['b_id']], 'an edit of anything else keeps the choice'
        assert (widened.json()['available_to'], widened.json()['available_org_ids']) == ('all', [])
        assert await _listed(client, narrowed['a']) == ['narrow-1']
        assert await _listed(client, narrowed['b']) == ['narrow-1', 'open-1']

    async def test_an_org_admin_cannot_choose(self, client, orgs):
        own = await client.post(
            '/portal/inference/nodes',
            json={**OPEN, 'available_to': 'chosen', 'org_ids': [orgs['a_id']]},
            headers=orgs['a'],
        )

        assert own.status_code == 403, own.text

    async def test_an_organisations_own_connection_cannot_be_narrowed(self, client, orgs):
        response = await client.post(
            '/portal/inference/nodes',
            json={**OPEN, 'scope': 'organization', 'org_id': orgs['a_id'], 'available_to': 'chosen', 'org_ids': []},
            headers=orgs['super'],
        )

        assert response.status_code == 422, response.text
        assert 'shared connection' in response.json()['detail']

    async def test_an_unknown_organisation_is_refused_and_nothing_is_stored(self, client, orgs):
        response = await client.post(
            '/portal/inference/nodes',
            json={**NARROW, 'available_to': 'chosen', 'org_ids': ['no-such-org']},
            headers=orgs['super'],
        )

        assert response.status_code == 422, response.text
        assert await InferenceNodeDB().get_by_node_id('narrow-1') is None


class TestAnOrganisationNotChosen:
    async def test_does_not_see_it_on_its_models_page(self, client, narrowed):
        b_detail = await client.get(f"/portal/inference/nodes/{narrowed['narrow-1']}", headers=narrowed['b'])

        assert await _listed(client, narrowed['b']) == ['open-1']
        assert await _listed(client, narrowed['a']) == ['narrow-1', 'open-1']
        assert b_detail.status_code == 404

    async def test_is_not_offered_its_model_for_a_group(self, client, narrowed):
        b = (await client.get('/portal/inference/models', headers=narrowed['b'])).json()
        a = (await client.get('/portal/inference/models', headers=narrowed['a'])).json()

        assert b['models'] == ['open-model']
        assert a['models'] == ['narrow-model', 'open-model']

    async def test_is_not_listed_its_model_by_chat_models(self, client, narrowed):
        assert await _chat_models(client, narrowed['b']) == ['open-model']
        assert await _chat_models(client, narrowed['a']) == ['narrow-model', 'open-model']

    async def test_is_never_routed_to_it(self, narrowed):
        pool = PoolManager().get_pool()

        with pytest.raises((ModelNotAvailableError, BackendConfigError)):
            await pool.acquire('admin-b', org_id=narrowed['b_id'], model='narrow-model')
        async with pool.lease('admin-a', org_id=narrowed['a_id'], model='narrow-model') as lease:
            assert lease.backend_id == narrowed['narrow-1']

    async def test_gets_it_once_chosen_and_the_listing_is_current_at_once(self, client, narrowed):
        assert await _chat_models(client, narrowed['b']) == ['open-model']

        await client.patch(
            f"/portal/inference/nodes/{narrowed['narrow-1']}",
            json={'org_ids': [narrowed['a_id'], narrowed['b_id']]},
            headers=narrowed['super'],
        )

        assert await _chat_models(client, narrowed['b']) == ['narrow-model', 'open-model']


class TestTheSuperAdminStillSeesIt:
    async def test_with_every_chosen_organisation(self, client, narrowed):
        nodes = {
            n['name']: n for n in (await client.get('/portal/inference', headers=narrowed['super'])).json()['nodes']
        }

        assert (nodes['narrow-1']['available_to'], nodes['narrow-1']['available_org_ids']) == (
            'chosen',
            [narrowed['a_id']],
        )
        assert nodes['open-1']['available_to'] == 'all'

    async def test_a_chosen_organisation_is_told_it_is_chosen_but_not_who_else_is(self, client, narrowed):
        nodes = {n['name']: n for n in (await client.get('/portal/inference', headers=narrowed['a'])).json()['nodes']}

        assert (nodes['narrow-1']['available_to'], nodes['narrow-1']['available_org_ids']) == ('chosen', [])


#: Every org-admin route on one connection: method, path suffix, body.
ROUTES = [
    ('GET', '', None),
    ('PATCH', '', {'max_concurrent': 3}),
    ('DELETE', '', None),
    ('POST', '/drain', {}),
    ('DELETE', '/drain', None),
]
ROUTE_IDS = ['read', 'edit', 'remove', 'drain', 'resume']


async def _call(client, method: str, node_id: str, suffix: str, body: dict | None, headers: dict[str, str]):
    url = f'/portal/inference/nodes/{node_id}{suffix}'
    if body is None:
        return await client.request(method, url, headers=headers)
    return await client.request(method, url, json=body, headers=headers)


class TestToAnOrganisationNotChosenItDoesNotExist:
    @pytest.mark.parametrize(('method', 'suffix', 'body'), ROUTES, ids=ROUTE_IDS)
    async def test_every_route_answers_as_a_made_up_id(self, client, narrowed, method, suffix, body):
        narrow = await _call(client, method, narrowed['narrow-1'], suffix, body, narrowed['b'])
        ghost = await _call(client, method, 'ghost-1', suffix, body, narrowed['b'])

        assert narrow.status_code == ghost.status_code == 404, narrow.text
        assert narrow.json() == {'detail': ghost.json()['detail'].replace('ghost-1', narrowed['narrow-1'])}

    async def test_nothing_was_changed_by_trying(self, client, narrowed):
        for method, suffix, body in ROUTES:
            await _call(client, method, narrowed['narrow-1'], suffix, body, narrowed['b'])

        listed = (await client.get('/portal/inference', headers=narrowed['super'])).json()['nodes']
        status = {n['name']: n for n in listed}
        stored = (await client.get(f"/portal/inference/nodes/{narrowed['narrow-1']}", headers=narrowed['super'])).json()

        assert stored['max_concurrent'] != 3
        assert status['narrow-1']['drain'] is None


class TestAChosenOrganisationSeesItReadOnly:
    async def test_reads_it(self, client, narrowed):
        response = await client.get(f"/portal/inference/nodes/{narrowed['narrow-1']}", headers=narrowed['a'])

        assert response.status_code == 200, response.text

    @pytest.mark.parametrize(('method', 'suffix', 'body'), ROUTES[1:], ids=ROUTE_IDS[1:])
    async def test_is_told_it_is_read_only(self, client, narrowed, method, suffix, body):
        response = await _call(client, method, narrowed['narrow-1'], suffix, body, narrowed['a'])

        assert response.status_code == 403, response.text
        assert 'only a super admin' in response.json()['detail']


class TestTheSuperAdminManagesIt:
    async def test_reads_edits_drains_resumes_and_removes_it(self, client, narrowed):
        statuses = [
            (await _call(client, method, narrowed['narrow-1'], suffix, body, narrowed['super'])).status_code
            for method, suffix, body in [ROUTES[0], ROUTES[1], ROUTES[3], ROUTES[4], ROUTES[2]]
        ]

        assert statuses == [200, 200, 200, 204, 204]
        assert await InferenceNodeDB().get_by_node_id(narrowed['narrow-1']) is None
