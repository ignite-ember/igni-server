"""Every model connection is one organisation's, in its own database: added, seen, changed and removed there.

Nothing in the portal is shared. An organisation's admins see and change
its connections; a super admin does the same by acting in the
organisation (its own sessions, the organisation switcher). Another
organisation's connection is not in the database the request reads, so it
answers exactly as an id that does not exist — on every read, write,
drain, model list and route. Credentials go in and never come back out.
"""

from __future__ import annotations

import pytest

from app.db.sql.inference_nodes import InferenceNodeDB
from app.db.sql.models.inference_node import InferenceNode
from app.services.ai.pool_manager import PoolManager
from app.services.ai.schemas import ModelNotAvailableError
from tests.conftest import add_member, auth_header, create_org, create_user, make_token

pytestmark = pytest.mark.usefixtures('no_probing', 'only_pinned_nodes', 'dns')

#: What host names resolve to while saving a connection: nothing leaves the test.
NAMES = {'metadata.example': ['169.254.169.254'], 'loopback.example': ['10.0.0.1', '::1']}


@pytest.fixture
def dns(monkeypatch):
    async def _resolve(host: str) -> list[str]:
        return NAMES.get(host, [])

    monkeypatch.setattr('app.services.ai.org_connection_rules.OrgConnectionRules._resolve_now', staticmethod(_resolve))


A_SECRET = 'sk-org-a-secret-key-0001'
B_SECRET = 'sk-org-b-secret-key-0002'


def _node(node_id: str, *, model: str, host: str, api_key: str | None = None, **extra) -> dict:
    body = {'node_id': node_id, 'base_url': f'http://{host}:8000/v1', 'models': [model], **extra}
    if api_key:
        body['api_key'] = api_key
        body['auth'] = 'api_key'
    return body


@pytest.fixture
async def orgs(db):
    """Org A and org B, each with its admin, and a super admin in an organisation of its own.

    The super admin manages A's and B's connections by naming the organisation (`?org_id=`).
    """
    await create_user(db, user_id='super-1', email='super@test.com', is_super_admin=True)
    await create_user(db, user_id='admin-a', email='a@test.com')
    await create_user(db, user_id='admin-b', email='b@test.com')
    home = await create_org(db, owner_user_id='super-1', slug='home', display_name='Home')
    org_a = await create_org(db, owner_user_id='admin-a', slug='org-a', display_name='Org A')
    org_b = await create_org(db, owner_user_id='admin-b', slug='org-b', display_name='Org B')
    return {
        'super': auth_header(make_token('super-1', org_id=str(home.id))),
        'home_id': str(home.id),
        'a': auth_header(make_token('admin-a', org_id=str(org_a.id))),
        'b': auth_header(make_token('admin-b', org_id=str(org_b.id))),
        'a_id': str(org_a.id),
        'b_id': str(org_b.id),
    }


@pytest.fixture
async def connections(client, orgs):
    """One connection each for org A and org B."""
    created = [
        await client.post(
            '/portal/inference/nodes',
            json=_node('a-own', model='a-model', host='10.1.0.1', api_key=A_SECRET),
            headers=orgs['a'],
        ),
        await client.post(
            '/portal/inference/nodes',
            json=_node('b-own', model='b-model', host='10.2.0.1', api_key=B_SECRET),
            headers=orgs['b'],
        ),
    ]
    for resp in created:
        assert resp.status_code == 201, resp.text
    # Each connection's id, by the name it was added under: the server chooses ids.
    return {**orgs, **{resp.json()['name']: resp.json()['node_id'] for resp in created}}


async def _stored(org_id: str, name: str) -> InferenceNode | None:
    """The row added under *name* (or with that id), read from *org_id*'s own database only."""
    rows = await InferenceNodeDB().list_all(org_id)
    return next((row for row in rows if name in (row.name, row.node_id)), None)


class TestAdding:
    async def test_an_org_admin_adds_one_to_its_own_database_only(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes', json=_node('a-1', model='m', host='10.1.0.9'), headers=orgs['a']
        )

        assert resp.status_code == 201, resp.text
        assert (resp.json()['scope'], resp.json()['owner_org_id']) == ('organization', orgs['a_id'])
        assert await _stored(orgs['a_id'], 'a-1') is not None
        assert await _stored(orgs['b_id'], 'a-1') is None

    async def test_an_org_admin_may_not_add_to_another_organisation(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('a-1', model='m', host='10.1.0.9', org_id=orgs['b_id']),
            headers=orgs['a'],
        )

        assert resp.status_code == 403, resp.text
        assert await _stored(orgs['b_id'], 'a-1') is None
        assert await _stored(orgs['a_id'], 'a-1') is None

    async def test_naming_its_own_organisation_is_fine(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('a-1', model='m', host='10.1.0.9', org_id=orgs['a_id']),
            headers=orgs['a'],
        )

        assert resp.status_code == 201, resp.text

    async def test_a_super_admin_adds_to_its_own_organisation_by_default(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes', json=_node('s-1', model='m', host='10.3.0.1'), headers=orgs['super']
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()['owner_org_id'] == orgs['home_id']
        assert await _stored(orgs['home_id'], 's-1') is not None
        assert await _stored(orgs['a_id'], 's-1') is None

    async def test_a_super_admin_may_name_the_organisation(self, client, orgs):
        resp = await client.post(
            f'/portal/inference/nodes?org_id={orgs["b_id"]}',
            json=_node('s-1', model='m', host='10.3.0.1', org_id=orgs['a_id']),
            headers=orgs['super'],
        )

        assert resp.status_code == 201, resp.text
        assert await _stored(orgs['a_id'], 's-1') is not None

    async def test_an_unknown_organisation_is_refused(self, client, orgs):
        resp = await client.post(
            f'/portal/inference/nodes?org_id={orgs["a_id"]}',
            json=_node('s-1', model='m', host='10.3.0.1', org_id='no-such-org'),
            headers=orgs['super'],
        )

        assert resp.status_code == 404, resp.text

    async def test_a_name_is_unique_within_the_organisation_only(self, client, orgs):
        body = _node('same', model='m', host='10.3.0.1')
        first = await client.post('/portal/inference/nodes', json=body, headers=orgs['a'])
        again = await client.post('/portal/inference/nodes', json=body, headers=orgs['a'])
        elsewhere = await client.post('/portal/inference/nodes', json=body, headers=orgs['b'])

        assert (first.status_code, again.status_code, elsewhere.status_code) == (201, 409, 201)

    async def test_a_member_may_not_add_one(self, client, orgs, db):
        await create_user(db, user_id='dev-a', email='dev@test.com')
        await add_member(db, org_id=orgs['a_id'], user_id='dev-a', role='member')
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('a-1', model='m', host='10.1.0.9'),
            headers=auth_header(make_token('dev-a', org_id=orgs['a_id'])),
        )

        assert resp.status_code == 403


class TestAnOrganisationsConnectionUsesItsOwnCredentials:
    @pytest.mark.parametrize(
        'body',
        [
            {'kind': 'bedrock', 'region': 'eu-central-1', 'auth': 'ambient'},
            {'kind': 'bedrock', 'region': 'eu-central-1', 'auth': 'assume_role', 'auth_settings': {'role_arn': 'r'}},
            {'kind': 'azure_openai', 'base_url': 'https://x.openai.azure.com/openai/v1', 'auth': 'ambient'},
            {
                'kind': 'azure_openai',
                'base_url': 'https://x.openai.azure.com/openai/v1',
                'auth': 'managed_identity',
                'auth_settings': {'client_id': 'c'},
            },
            {'kind': 'vertex_openai', 'project': 'p', 'region': 'europe-west4', 'auth': 'ambient'},
            {
                'kind': 'vertex_openai',
                'project': 'p',
                'region': 'europe-west4',
                'auth': 'impersonate',
                'auth_settings': {'service_account': 'sa@p.iam.gserviceaccount.com'},
            },
        ],
        ids=['bedrock-ambient', 'assume-role', 'azure-ambient', 'managed-identity', 'vertex-ambient', 'impersonate'],
    )
    async def test_the_servers_own_identity_is_refused(self, client, orgs, body):
        resp = await client.post(
            '/portal/inference/nodes', json={'node_id': 'cloud-a', 'models': ['m'], **body}, headers=orgs['a']
        )

        assert resp.status_code == 422, resp.text
        assert 'your own' in resp.json()['detail']
        assert await _stored(orgs['a_id'], 'cloud-a') is None

    async def test_a_super_admin_may_use_the_servers_identity(self, client, orgs):
        resp = await client.post(
            f'/portal/inference/nodes?org_id={orgs["a_id"]}',
            json={
                'node_id': 'cloud-s',
                'models': ['m'],
                'kind': 'bedrock',
                'region': 'eu-central-1',
                'auth': 'ambient',
            },
            headers=orgs['super'],
        )

        assert resp.status_code == 201, resp.text

    async def test_its_own_access_keys_are_fine(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
            json={
                'node_id': 'cloud-a',
                'models': ['m'],
                'kind': 'bedrock',
                'region': 'eu-central-1',
                'auth': 'access_keys',
                'auth_settings': {'access_key_id': 'AKIA'},
                'credential': 'secret-access-key',
            },
            headers=orgs['a'],
        )

        assert resp.status_code == 201, resp.text
        assert 'secret-access-key' not in resp.text

    async def test_an_edit_to_the_servers_identity_is_refused(self, client, connections):
        cloud = await client.post(
            '/portal/inference/nodes',
            json={
                'node_id': 'cloud-a',
                'models': ['m'],
                'kind': 'bedrock',
                'region': 'eu-central-1',
                'auth': 'access_keys',
                'auth_settings': {'access_key_id': 'AKIA'},
                'credential': 'secret-access-key',
            },
            headers=connections['a'],
        )
        assert cloud.status_code == 201, cloud.text

        resp = await client.patch(
            f'/portal/inference/nodes/{cloud.json()["node_id"]}', json={'auth': 'ambient'}, headers=connections['a']
        )

        assert resp.status_code == 422, resp.text
        stored = await _stored(connections['a_id'], 'cloud-a')
        assert stored is not None and stored.auth == 'access_keys'

    async def test_the_auth_methods_say_which_sign_as_the_server(self, client, orgs):
        kinds = (await client.get('/portal/inference/auth-methods', headers=orgs['a'])).json()

        flags = {(k['kind'], m['method']): m['server_identity'] for k in kinds for m in k['methods']}
        assert flags[('bedrock', 'ambient')] is True
        assert flags[('bedrock', 'assume_role')] is True
        assert flags[('bedrock', 'access_keys')] is False
        assert flags[('openai', 'api_key')] is False


class TestAnOrganisationsConnectionCannotReachTheServer:
    @pytest.mark.parametrize(
        'base_url',
        [
            'http://127.0.0.1:8000/v1',
            'http://localhost:8000/v1',
            'http://169.254.169.254/latest',
            'http://[::1]:8000/v1',
            'http://0.0.0.0:8000/v1',
            'http://[::ffff:127.0.0.1]:8000/v1',
            'http://metadata.example/latest',
            'http://loopback.example:8000/v1',
        ],
    )
    async def test_its_own_address_is_refused(self, client, orgs, base_url):
        resp = await client.post(
            '/portal/inference/nodes',
            json={'node_id': 'a-local', 'models': ['m'], 'base_url': base_url},
            headers=orgs['a'],
        )

        assert resp.status_code == 422, resp.text
        assert await _stored(orgs['a_id'], 'a-local') is None

    async def test_a_private_network_address_is_fine(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
            json={'node_id': 'a-gpu', 'models': ['m'], 'base_url': 'http://10.1.2.3:8000/v1'},
            headers=orgs['a'],
        )

        assert resp.status_code == 201, resp.text

    async def test_an_edit_to_its_own_address_is_refused(self, client, connections):
        resp = await client.patch(
            f'/portal/inference/nodes/{connections["a-own"]}',
            json={'base_url': 'http://169.254.169.254/latest'},
            headers=connections['a'],
        )

        assert resp.status_code == 422, resp.text
        stored = await _stored(connections['a_id'], 'a-own')
        assert stored is not None and stored.base_url == 'http://10.1.0.1:8000/v1'

    async def test_a_super_admin_may_point_at_the_server(self, client, orgs):
        resp = await client.post(
            f'/portal/inference/nodes?org_id={orgs["a_id"]}',
            json={'node_id': 's-local', 'models': ['m'], 'base_url': 'http://127.0.0.1:8000/v1'},
            headers=orgs['super'],
        )

        assert resp.status_code == 201, resp.text

    async def test_discovery_of_the_metadata_service_is_refused(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes/discover',
            json={'base_url': 'http://169.254.169.254/latest'},
            headers=orgs['a'],
        )

        assert resp.status_code == 422, resp.text


class TestReading:
    async def test_each_organisation_sees_only_its_own(self, client, connections):
        a = (await client.get('/portal/inference', headers=connections['a'])).json()
        b = (await client.get('/portal/inference', headers=connections['b'])).json()

        assert [n['name'] for n in a['nodes']] == ['a-own']
        assert [n['name'] for n in b['nodes']] == ['b-own']
        assert 'b-own' not in str(a) and 'b-model' not in str(a)

    async def test_a_super_admin_sees_the_organisation_it_acts_in(self, client, connections):
        in_a = (
            await client.get(f'/portal/inference?org_id={connections["a_id"]}', headers=connections['super'])
        ).json()
        in_b = (
            await client.get(f'/portal/inference?org_id={connections["b_id"]}', headers=connections['super'])
        ).json()

        assert [n['name'] for n in in_a['nodes']] == ['a-own']
        assert [n['name'] for n in in_b['nodes']] == ['b-own']

    async def test_the_super_admins_overview_lists_each_organisations_own(self, client, connections):
        resp = await client.get('/portal/inference/overview', headers=connections['super'])

        assert resp.status_code == 200, resp.text
        listed = {org['name']: [n['name'] for n in org['connections']] for org in resp.json()['organisations']}
        assert listed == {'Home': [], 'Org A': ['a-own'], 'Org B': ['b-own']}
        assert resp.json()['deployment'] == []

    async def test_the_overview_is_a_super_admins_only(self, client, connections):
        resp = await client.get('/portal/inference/overview', headers=connections['a'])

        assert resp.status_code == 403

    async def test_an_org_admin_reads_its_own_back(self, client, connections):
        resp = await client.get(f'/portal/inference/nodes/{connections["a-own"]}', headers=connections['a'])

        assert resp.status_code == 200, resp.text
        assert resp.json()['owner_org_id'] == connections['a_id']

    async def test_another_organisations_reads_as_one_that_does_not_exist(self, client, connections):
        theirs = await client.get(f'/portal/inference/nodes/{connections["b-own"]}', headers=connections['a'])
        nothing = await client.get('/portal/inference/nodes/no-such-node', headers=connections['a'])

        assert (theirs.status_code, nothing.status_code) == (404, 404)
        assert theirs.json()['detail'].replace(connections['b-own'], 'X') == nothing.json()['detail'].replace(
            'no-such-node', 'X'
        )

    async def test_a_super_admin_reads_it_naming_its_organisation_only(self, client, connections):
        in_b = await client.get(
            f'/portal/inference/nodes/{connections["b-own"]}?org_id={connections["b_id"]}', headers=connections['super']
        )
        in_a = await client.get(
            f'/portal/inference/nodes/{connections["b-own"]}?org_id={connections["a_id"]}', headers=connections['super']
        )

        assert (in_b.status_code, in_a.status_code) == (200, 404)


class TestCredentialsNeverComeBack:
    async def test_no_read_of_any_kind_carries_a_key(self, client, connections):
        reads = []
        for who in ('a', 'b', 'super'):
            reads.append(await client.get('/portal/inference', headers=connections[who]))
            for name in ('a-own', 'b-own'):
                reads.append(await client.get(f'/portal/inference/nodes/{connections[name]}', headers=connections[who]))
        reads.append(
            await client.patch(
                f'/portal/inference/nodes/{connections["a-own"]}', json={'max_concurrent': 8}, headers=connections['a']
            )
        )

        for resp in reads:
            for secret in (A_SECRET, B_SECRET):
                assert secret not in resp.text, f'{resp.request.method} {resp.request.url} returned a key'

    async def test_the_create_response_says_a_key_is_stored_not_what_it_is(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('a-key', model='m', host='10.1.0.5', api_key='sk-just-typed'),
            headers=orgs['a'],
        )

        assert resp.json()['has_api_key'] is True
        assert 'sk-just-typed' not in resp.text


class TestChanging:
    async def test_an_org_admin_changes_its_own(self, client, connections):
        resp = await client.patch(
            f'/portal/inference/nodes/{connections["a-own"]}', json={'max_concurrent': 7}, headers=connections['a']
        )

        assert resp.status_code == 200, resp.text
        stored = await _stored(connections['a_id'], 'a-own')
        assert stored is not None and stored.max_concurrent == 7

    async def test_another_organisations_is_not_found_and_untouched(self, client, connections):
        resp = await client.patch(
            f'/portal/inference/nodes/{connections["b-own"]}',
            json={'base_url': 'http://10.1.0.66:8000/v1'},
            headers=connections['a'],
        )

        assert resp.status_code == 404, resp.text
        stored = await _stored(connections['b_id'], 'b-own')
        assert stored is not None and stored.base_url == 'http://10.2.0.1:8000/v1'

    async def test_a_super_admin_changes_one_acting_in_its_organisation(self, client, connections):
        resp = await client.patch(
            f'/portal/inference/nodes/{connections["b-own"]}?org_id={connections["b_id"]}',
            json={'max_concurrent': 5},
            headers=connections['super'],
        )

        assert resp.status_code == 200, resp.text
        stored = await _stored(connections['b_id'], 'b-own')
        assert stored is not None and stored.max_concurrent == 5

    async def test_a_change_is_routed_at_once(self, client, connections):
        """The organisation's connections are cached; a change in this process drops its entry."""
        pool = PoolManager().get_pool()
        before = await pool.served_models(org_id=connections['a_id'])
        await client.patch(
            f'/portal/inference/nodes/{connections["a-own"]}',
            json={'models': ['a-model', 'a-second']},
            headers=connections['a'],
        )

        after = await pool.served_models(org_id=connections['a_id'])
        assert [m.id for m in before] == ['a-model']
        assert [m.id for m in after] == ['a-model', 'a-second']


class TestRemoving:
    async def test_an_org_admin_removes_its_own(self, client, connections):
        resp = await client.delete(f'/portal/inference/nodes/{connections["a-own"]}', headers=connections['a'])

        assert resp.status_code == 204, resp.text
        assert await _stored(connections['a_id'], 'a-own') is None

    async def test_another_organisations_is_not_found_and_stays(self, client, connections):
        resp = await client.delete(f'/portal/inference/nodes/{connections["b-own"]}', headers=connections['a'])

        assert resp.status_code == 404, resp.text
        assert await _stored(connections['b_id'], 'b-own') is not None

    async def test_a_super_admin_removes_one_acting_in_its_organisation(self, client, connections):
        resp = await client.delete(
            f'/portal/inference/nodes/{connections["b-own"]}?org_id={connections["b_id"]}', headers=connections['super']
        )

        assert resp.status_code == 204, resp.text
        assert await _stored(connections['b_id'], 'b-own') is None

    async def test_removed_it_is_no_longer_routed(self, client, connections):
        await client.delete(f'/portal/inference/nodes/{connections["a-own"]}', headers=connections['a'])

        with pytest.raises(Exception, match='No inference backends are available to this organisation'):
            await PoolManager().get_pool().acquire('admin-a', org_id=connections['a_id'])


class TestDrainingAndResuming:
    async def test_an_org_admin_drains_and_resumes_its_own(self, client, connections):
        drained = await client.post(
            f'/portal/inference/nodes/{connections["a-own"]}/drain', json={}, headers=connections['a']
        )
        resumed = await client.delete(f'/portal/inference/nodes/{connections["a-own"]}/drain', headers=connections['a'])

        assert (drained.status_code, resumed.status_code) == (200, 204), (drained.text, resumed.text)

    async def test_another_organisations_cannot_be_drained_or_resumed(self, client, connections):
        drained = await client.post(
            f'/portal/inference/nodes/{connections["b-own"]}/drain', json={}, headers=connections['a']
        )
        assert drained.status_code == 404, drained.text

        await client.post(f'/portal/inference/nodes/{connections["b-own"]}/drain', json={}, headers=connections['b'])
        resumed = await client.delete(f'/portal/inference/nodes/{connections["b-own"]}/drain', headers=connections['a'])
        assert resumed.status_code == 404, resumed.text

        nodes = (await client.get('/portal/inference', headers=connections['b'])).json()['nodes']
        assert next(n for n in nodes if n['name'] == 'b-own')['drain'] is not None, 'org A resumed org B node'
        await client.delete(f'/portal/inference/nodes/{connections["b-own"]}/drain', headers=connections['b'])

    async def test_an_org_admin_resumes_its_own_switched_off_connection(self, client, connections):
        """Switched off, it is not served — but it is still the organisation's to resume."""
        await client.post(f'/portal/inference/nodes/{connections["a-own"]}/drain', json={}, headers=connections['a'])
        await client.patch(
            f'/portal/inference/nodes/{connections["a-own"]}', json={'enabled': False}, headers=connections['a']
        )

        resp = await client.delete(f'/portal/inference/nodes/{connections["a-own"]}/drain', headers=connections['a'])

        assert resp.status_code == 204, resp.text

    async def test_a_nonexistent_one_is_not_found_for_an_org_admin(self, client, connections):
        resp = await client.delete('/portal/inference/nodes/no-such/drain', headers=connections['a'])

        assert resp.status_code == 404


class TestTheModelListsAreTheOrganisations:
    async def test_the_group_picker_lists_its_own_only(self, client, connections):
        a = (await client.get('/portal/inference/models', headers=connections['a'])).json()
        b = (await client.get('/portal/inference/models', headers=connections['b'])).json()

        assert (a['models'], a['chat_completions']) == (['a-model'], ['a-model'])
        assert b['models'] == ['b-model']

    async def test_a_group_may_pin_its_organisations_own_model(self, client, connections):
        resp = await client.post(
            '/portal/groups', json={'name': 'Legal', 'default_model': 'a-model'}, headers=connections['a']
        )

        assert resp.status_code == 201, resp.text

    async def test_a_group_may_not_pin_another_organisations_model(self, client, connections):
        resp = await client.post(
            '/portal/groups', json={'name': 'Legal', 'default_model': 'a-model'}, headers=connections['b']
        )

        assert resp.status_code == 409, resp.text
        assert 'b-model' in resp.json()['detail'], 'the refusal lists what org B may use'
        assert 'a-model' not in resp.json()['detail'].split('Available:')[1]


class TestRouting:
    """The organisations' rows, read back through the real provider and pool."""

    async def test_each_organisation_is_routed_to_its_own(self, connections):
        pool = PoolManager().get_pool()

        a = await pool.acquire('admin-a', org_id=connections['a_id'])
        b = await pool.acquire('admin-b', org_id=connections['b_id'])
        await pool.release(a)
        await pool.release(b)

        assert (a.backend_id, b.backend_id) == (connections['a-own'], connections['b-own'])
        assert (a.owner_org_id, b.owner_org_id) == (connections['a_id'], connections['b_id'])

    async def test_another_organisations_model_is_not_routable(self, connections):
        with pytest.raises(ModelNotAvailableError):
            await PoolManager().get_pool().acquire('admin-a', org_id=connections['a_id'], model='b-model')

    async def test_a_lease_is_counted_under_its_organisation(self, connections):
        """Requests in flight are counted per organisation, connection and model."""
        pool = PoolManager().get_pool()
        lease = await pool.acquire('admin-a', org_id=connections['a_id'])
        redis = await pool._get_redis()
        try:
            assert lease.gauge_id == f'{connections["a_id"]}@{connections["a-own"]}'
            assert await redis.zcard(f'{pool._inflight_prefix}{lease.gauge_id}') == 1
            assert await redis.zcard(f'{pool._model_inflight_prefix}{lease.gauge_id}:a-model') == 1
        finally:
            await pool.release(lease)
        assert await redis.zcard(f'{pool._inflight_prefix}{lease.gauge_id}') == 0

    async def test_a_new_organisation_has_no_connections(self, client, connections, db):
        await create_user(db, user_id='admin-c', email='c@test.com')
        org_c = await create_org(db, owner_user_id='admin-c', slug='org-c', display_name='Org C')
        headers = auth_header(make_token('admin-c', org_id=str(org_c.id)))

        assert (await client.get('/portal/inference', headers=headers)).json()['nodes'] == []
        assert (await client.get('/portal/inference/models', headers=headers)).json()['models'] == []
        assert await InferenceNodeDB().list_all(str(org_c.id)) == []


class TestNamingAnOrganisation:
    async def test_an_org_admin_naming_another_organisation_gets_nothing(self, client, connections):
        url = f'/portal/inference/nodes/{connections["b-own"]}?org_id={connections["b_id"]}'
        read = await client.get(url, headers=connections['a'])
        edit = await client.patch(url, json={'max_concurrent': 2}, headers=connections['a'])
        status = await client.get(f'/portal/inference?org_id={connections["b_id"]}', headers=connections['a'])

        assert (read.status_code, edit.status_code, status.status_code) == (404, 404, 404)
        stored = await _stored(connections['b_id'], 'b-own')
        assert stored is not None and stored.max_concurrent == 64

    async def test_naming_its_own_organisation_is_the_same_as_naming_none(self, client, connections):
        url = f'/portal/inference/nodes/{connections["a-own"]}?org_id={connections["a_id"]}'

        assert (await client.get(url, headers=connections['a'])).status_code == 200

    async def test_a_super_admin_naming_an_unknown_organisation_gets_a_404(self, client, connections):
        resp = await client.get('/portal/inference?org_id=no-such-org', headers=connections['super'])

        assert resp.status_code == 404


class TestAPersonWhoIsGone:
    async def test_their_name_leaves_the_connections_they_added_which_stay(self, connections):
        await InferenceNodeDB().forget_creator(connections['a_id'], 'admin-a')

        stored = await _stored(connections['a_id'], 'a-own')
        assert stored is not None and stored.created_by_user_id is None
        other = await _stored(connections['b_id'], 'b-own')
        assert other is not None and other.created_by_user_id == 'admin-b'
