"""An organisation admin adds, sees, changes and removes its own model connections; never another's.

The portal's side of per-organisation connections. A connection is shared
(the super admin's, every organisation's) or one organisation's own. An
organisation admin sees the shared ones and its own, manages only its own,
and another organisation's answers exactly as an id that does not exist. A
super admin sees and manages every one. Credentials go in and never come
back out, to anyone.
"""

from __future__ import annotations

import pytest
from sqlalchemy import or_, select

from app.db.sql.models.inference_node import InferenceNode
from app.services.ai.pool_manager import PoolManager
from tests.conftest import auth_header, create_org, create_user, make_token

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
SHARED_SECRET = 'sk-shared-secret-key-0003'


def _node(node_id: str, *, model: str, host: str, api_key: str | None = None, **extra) -> dict:
    body = {'node_id': node_id, 'base_url': f'http://{host}:8000/v1', 'models': [model], **extra}
    if api_key:
        body['api_key'] = api_key
        body['auth'] = 'api_key'
    return body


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
async def connections(client, orgs):
    """One shared connection, and one own connection each for org A and org B."""
    created = [
        await client.post(
            '/portal/inference/nodes',
            json=_node('shared-1', model='shared-model', host='10.9.0.1', api_key=SHARED_SECRET),
            headers=orgs['super'],
        ),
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


async def _stored(db, name: str) -> InferenceNode | None:
    """The row added under *name*, or with that id."""
    db.expire_all()
    found = await db.execute(
        select(InferenceNode).where(or_(InferenceNode.name == name, InferenceNode.node_id == name))
    )
    return found.scalars().first()


class TestAdding:
    async def test_an_org_admin_adds_a_connection_its_organisation_owns(self, client, orgs, db):
        resp = await client.post(
            '/portal/inference/nodes', json=_node('a-1', model='m', host='10.1.0.9'), headers=orgs['a']
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()['scope'] == 'organization'
        assert resp.json()['owner_org_id'] == orgs['a_id']
        stored = await _stored(db, 'a-1')
        assert stored is not None and stored.owner_org_id == orgs['a_id']

    async def test_an_org_admin_may_not_add_a_shared_connection(self, client, orgs, db):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('a-1', model='m', host='10.1.0.9', scope='shared'),
            headers=orgs['a'],
        )

        assert resp.status_code == 403, resp.text
        assert 'super admin' in resp.json()['detail']
        assert await _stored(db, 'a-1') is None

    async def test_an_org_admin_may_not_add_to_another_organisation(self, client, orgs, db):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('a-1', model='m', host='10.1.0.9', scope='organization', org_id=orgs['b_id']),
            headers=orgs['a'],
        )

        assert resp.status_code == 403, resp.text
        assert await _stored(db, 'a-1') is None

    async def test_naming_its_own_organisation_is_fine(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('a-1', model='m', host='10.1.0.9', scope='organization', org_id=orgs['a_id']),
            headers=orgs['a'],
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()['owner_org_id'] == orgs['a_id']

    async def test_a_super_admins_connection_is_shared_by_default(self, client, orgs, db):
        resp = await client.post(
            '/portal/inference/nodes', json=_node('s-1', model='m', host='10.9.0.9'), headers=orgs['super']
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()['scope'] == 'shared'
        assert resp.json()['owner_org_id'] is None
        stored = await _stored(db, 's-1')
        assert stored is not None and stored.owner_org_id is None
        assert stored.org_id == orgs['home_id'], 'provenance is still recorded'

    async def test_a_super_admin_may_add_one_for_an_organisation(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('for-b', model='m', host='10.2.0.9', scope='organization', org_id=orgs['b_id']),
            headers=orgs['super'],
        )

        assert resp.status_code == 201, resp.text
        assert resp.json()['owner_org_id'] == orgs['b_id']

    async def test_organization_scope_without_an_org_is_the_super_admins_own(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('for-home', model='m', host='10.9.0.8', scope='organization'),
            headers=orgs['super'],
        )

        assert resp.json()['owner_org_id'] == orgs['home_id']

    async def test_an_unknown_organisation_is_refused(self, client, orgs, db):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('x-1', model='m', host='10.9.0.7', scope='organization', org_id='no-such-org'),
            headers=orgs['super'],
        )

        assert resp.status_code == 404, resp.text
        assert await _stored(db, 'x-1') is None

    async def test_a_shared_connection_names_no_owner(self, client, orgs, db):
        resp = await client.post(
            '/portal/inference/nodes',
            json=_node('x-1', model='m', host='10.9.0.7', scope='shared', org_id=orgs['b_id']),
            headers=orgs['super'],
        )

        assert resp.status_code == 403, resp.text
        assert await _stored(db, 'x-1') is None

    async def test_a_member_may_not_add_one(self, client, orgs, db):
        from tests.conftest import add_member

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
    async def test_the_servers_own_identity_is_refused(self, client, orgs, db, body):
        resp = await client.post(
            '/portal/inference/nodes', json={'node_id': 'cloud-a', 'models': ['m'], **body}, headers=orgs['a']
        )

        assert resp.status_code == 422, resp.text
        assert 'your own' in resp.json()['detail']
        assert await _stored(db, 'cloud-a') is None

    async def test_a_super_admin_may_use_the_servers_identity(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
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

    async def test_an_edit_to_the_servers_identity_is_refused(self, client, connections, db):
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
            f"/portal/inference/nodes/{cloud.json()['node_id']}", json={'auth': 'ambient'}, headers=connections['a']
        )

        assert resp.status_code == 422, resp.text
        stored = await _stored(db, 'cloud-a')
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
    async def test_its_own_address_is_refused(self, client, orgs, db, base_url):
        resp = await client.post(
            '/portal/inference/nodes',
            json={'node_id': 'a-local', 'models': ['m'], 'base_url': base_url},
            headers=orgs['a'],
        )

        assert resp.status_code == 422, resp.text
        assert await _stored(db, 'a-local') is None

    async def test_a_private_network_address_is_fine(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
            json={'node_id': 'a-gpu', 'models': ['m'], 'base_url': 'http://10.1.2.3:8000/v1'},
            headers=orgs['a'],
        )

        assert resp.status_code == 201, resp.text

    async def test_an_edit_to_its_own_address_is_refused(self, client, connections, db):
        resp = await client.patch(
            f"/portal/inference/nodes/{connections['a-own']}",
            json={'base_url': 'http://169.254.169.254/latest'},
            headers=connections['a'],
        )

        assert resp.status_code == 422, resp.text
        stored = await _stored(db, 'a-own')
        assert stored is not None and stored.base_url == 'http://10.1.0.1:8000/v1'

    async def test_a_super_admin_may_point_at_the_server(self, client, orgs):
        resp = await client.post(
            '/portal/inference/nodes',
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
    async def test_an_org_admin_sees_its_own_and_the_shared(self, client, connections):
        nodes = (await client.get('/portal/inference', headers=connections['a'])).json()['nodes']

        assert {(n['name'], n['scope']) for n in nodes} == {('a-own', 'organization'), ('shared-1', 'shared')}

    async def test_the_other_organisation_sees_its_own_and_the_shared(self, client, connections):
        nodes = (await client.get('/portal/inference', headers=connections['b'])).json()['nodes']

        assert {n['id'] for n in nodes} == {connections['b-own'], connections['shared-1']}

    async def test_the_status_carries_nothing_of_another_organisation(self, client, connections):
        resp = await client.get('/portal/inference', headers=connections['a'])

        assert 'b-own' not in resp.text
        assert '10.2.0.1' not in resp.text
        assert 'b-model' not in resp.text

    async def test_a_super_admin_sees_every_connection_and_whose_it_is(self, client, connections):
        nodes = (await client.get('/portal/inference', headers=connections['super'])).json()['nodes']

        owners = {n['name']: n['owner_org_id'] for n in nodes}
        assert owners == {'shared-1': None, 'a-own': connections['a_id'], 'b-own': connections['b_id']}

    async def test_the_totals_count_only_what_the_admin_sees(self, client, connections):
        status = (await client.get('/portal/inference', headers=connections['a'])).json()

        assert status['total_capacity'] == 64 * 2

    async def test_an_org_admin_reads_its_own_back(self, client, connections):
        resp = await client.get(f"/portal/inference/nodes/{connections['a-own']}", headers=connections['a'])

        assert resp.status_code == 200, resp.text
        assert resp.json()['scope'] == 'organization'

    async def test_an_org_admin_reads_a_shared_one_back(self, client, connections):
        resp = await client.get(f"/portal/inference/nodes/{connections['shared-1']}", headers=connections['a'])

        assert resp.status_code == 200, resp.text
        assert resp.json()['scope'] == 'shared'

    async def test_another_organisations_reads_as_one_that_does_not_exist(self, client, connections):
        theirs = await client.get(f"/portal/inference/nodes/{connections['b-own']}", headers=connections['a'])
        missing = await client.get('/portal/inference/nodes/no-such', headers=connections['a'])

        assert theirs.status_code == missing.status_code == 404
        assert theirs.json()['detail'].replace(connections['b-own'], 'X') == missing.json()['detail'].replace(
            'no-such', 'X'
        )
        assert '10.2.0.1' not in theirs.text

    async def test_a_super_admin_reads_any_back(self, client, connections):
        resp = await client.get(f"/portal/inference/nodes/{connections['b-own']}", headers=connections['super'])

        assert resp.status_code == 200, resp.text
        assert resp.json()['owner_org_id'] == connections['b_id']


class TestCredentialsNeverComeBack:
    async def test_no_read_of_any_kind_carries_a_key(self, client, connections):
        reads = []
        for who in ('a', 'b', 'super'):
            reads.append(await client.get('/portal/inference', headers=connections[who]))
            for name in ('a-own', 'b-own', 'shared-1'):
                reads.append(await client.get(f'/portal/inference/nodes/{connections[name]}', headers=connections[who]))
        reads.append(
            await client.patch(
                f"/portal/inference/nodes/{connections['a-own']}", json={'max_concurrent': 8}, headers=connections['a']
            )
        )

        for resp in reads:
            for secret in (A_SECRET, B_SECRET, SHARED_SECRET):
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
    async def test_an_org_admin_changes_its_own(self, client, connections, db):
        resp = await client.patch(
            f"/portal/inference/nodes/{connections['a-own']}", json={'max_concurrent': 7}, headers=connections['a']
        )

        assert resp.status_code == 200, resp.text
        stored = await _stored(db, 'a-own')
        assert stored is not None and stored.max_concurrent == 7

    async def test_a_shared_one_is_read_only_to_an_org_admin(self, client, connections, db):
        resp = await client.patch(
            f"/portal/inference/nodes/{connections['shared-1']}", json={'max_concurrent': 7}, headers=connections['a']
        )

        assert resp.status_code == 403, resp.text
        assert 'shared' in resp.json()['detail']
        stored = await _stored(db, 'shared-1')
        assert stored is not None and stored.max_concurrent == 64

    async def test_another_organisations_is_not_found_and_untouched(self, client, connections, db):
        resp = await client.patch(
            f"/portal/inference/nodes/{connections['b-own']}",
            json={'base_url': 'http://10.1.0.66:8000/v1'},
            headers=connections['a'],
        )

        assert resp.status_code == 404, resp.text
        stored = await _stored(db, 'b-own')
        assert stored is not None and stored.base_url == 'http://10.2.0.1:8000/v1'

    async def test_a_super_admin_changes_an_organisations(self, client, connections, db):
        resp = await client.patch(
            f"/portal/inference/nodes/{connections['b-own']}", json={'max_concurrent': 5}, headers=connections['super']
        )

        assert resp.status_code == 200, resp.text
        stored = await _stored(db, 'b-own')
        assert stored is not None and stored.max_concurrent == 5
        assert stored.owner_org_id == connections['b_id'], 'an edit never changes the owner'

    async def test_a_super_admin_changes_a_shared_one(self, client, connections):
        resp = await client.patch(
            f"/portal/inference/nodes/{connections['shared-1']}",
            json={'max_concurrent': 5},
            headers=connections['super'],
        )

        assert resp.status_code == 200, resp.text


class TestRemoving:
    async def test_an_org_admin_removes_its_own(self, client, connections, db):
        resp = await client.delete(f"/portal/inference/nodes/{connections['a-own']}", headers=connections['a'])

        assert resp.status_code == 204, resp.text
        assert await _stored(db, 'a-own') is None

    async def test_a_shared_one_cannot_be_removed_by_an_org_admin(self, client, connections, db):
        resp = await client.delete(f"/portal/inference/nodes/{connections['shared-1']}", headers=connections['a'])

        assert resp.status_code == 403, resp.text
        assert await _stored(db, 'shared-1') is not None

    async def test_another_organisations_is_not_found_and_stays(self, client, connections, db):
        resp = await client.delete(f"/portal/inference/nodes/{connections['b-own']}", headers=connections['a'])

        assert resp.status_code == 404, resp.text
        assert await _stored(db, 'b-own') is not None

    async def test_one_that_is_gone_is_not_found_for_an_org_admin(self, client, connections):
        resp = await client.delete('/portal/inference/nodes/no-such', headers=connections['a'])

        assert resp.status_code == 404

    async def test_a_super_admin_removes_an_organisations(self, client, connections, db):
        resp = await client.delete(f"/portal/inference/nodes/{connections['b-own']}", headers=connections['super'])

        assert resp.status_code == 204, resp.text
        assert await _stored(db, 'b-own') is None


class TestDrainingAndResuming:
    async def test_an_org_admin_drains_and_resumes_its_own(self, client, connections):
        drained = await client.post(
            f"/portal/inference/nodes/{connections['a-own']}/drain", json={}, headers=connections['a']
        )
        resumed = await client.delete(f"/portal/inference/nodes/{connections['a-own']}/drain", headers=connections['a'])

        assert (drained.status_code, resumed.status_code) == (200, 204), (drained.text, resumed.text)

    async def test_a_shared_one_is_drained_by_a_super_admin_only(self, client, connections):
        refused = await client.post(
            f"/portal/inference/nodes/{connections['shared-1']}/drain", json={}, headers=connections['a']
        )
        allowed = await client.post(
            f"/portal/inference/nodes/{connections['shared-1']}/drain", json={}, headers=connections['super']
        )
        not_resumed = await client.delete(
            f"/portal/inference/nodes/{connections['shared-1']}/drain", headers=connections['a']
        )

        assert refused.status_code == 403, refused.text
        assert allowed.status_code == 200, allowed.text
        assert not_resumed.status_code == 403, not_resumed.text
        nodes = (await client.get('/portal/inference', headers=connections['super'])).json()['nodes']
        assert next(n for n in nodes if n['name'] == 'shared-1')['drain'] is not None
        await client.delete(f"/portal/inference/nodes/{connections['shared-1']}/drain", headers=connections['super'])

    async def test_another_organisations_cannot_be_drained_or_resumed(self, client, connections):
        drained = await client.post(
            f"/portal/inference/nodes/{connections['b-own']}/drain", json={}, headers=connections['a']
        )
        assert drained.status_code == 404, drained.text

        await client.post(f"/portal/inference/nodes/{connections['b-own']}/drain", json={}, headers=connections['b'])
        resumed = await client.delete(f"/portal/inference/nodes/{connections['b-own']}/drain", headers=connections['a'])
        assert resumed.status_code == 404, resumed.text

        nodes = (await client.get('/portal/inference', headers=connections['b'])).json()['nodes']
        assert next(n for n in nodes if n['name'] == 'b-own')['drain'] is not None, 'org A resumed org B node'
        await client.delete(f"/portal/inference/nodes/{connections['b-own']}/drain", headers=connections['b'])

    async def test_an_org_admin_resumes_its_own_switched_off_connection(self, client, connections):
        """Switched off, it is not served — but it is still the organisation's to resume."""
        await client.post(f"/portal/inference/nodes/{connections['a-own']}/drain", json={}, headers=connections['a'])
        await client.patch(
            f"/portal/inference/nodes/{connections['a-own']}", json={'enabled': False}, headers=connections['a']
        )

        resp = await client.delete(f"/portal/inference/nodes/{connections['a-own']}/drain", headers=connections['a'])

        assert resp.status_code == 204, resp.text

    async def test_a_nonexistent_one_is_not_found_for_an_org_admin(self, client, connections):
        resp = await client.delete('/portal/inference/nodes/no-such/drain', headers=connections['a'])

        assert resp.status_code == 404


class TestTheModelListsAreTheOrganisations:
    async def test_the_group_picker_lists_own_and_shared(self, client, connections):
        a = (await client.get('/portal/inference/models', headers=connections['a'])).json()
        b = (await client.get('/portal/inference/models', headers=connections['b'])).json()

        assert a['models'] == ['a-model', 'shared-model']
        assert a['chat_completions'] == ['a-model', 'shared-model']
        assert b['models'] == ['b-model', 'shared-model']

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
    """The portal's rows, read back through the real provider and pool."""

    async def test_each_organisation_is_routed_to_its_own(self, connections):
        pool = PoolManager().get_pool()

        a = await pool.acquire('admin-a', org_id=connections['a_id'])
        b = await pool.acquire('admin-b', org_id=connections['b_id'])
        await pool.release(a)
        await pool.release(b)

        assert (a.backend_id, b.backend_id) == (connections['a-own'], connections['b-own'])
        assert (a.owner_org_id, b.owner_org_id) == (connections['a_id'], connections['b_id'])

    async def test_once_its_own_is_removed_the_organisation_falls_back_to_the_shared(self, client, connections):
        await client.delete(f"/portal/inference/nodes/{connections['a-own']}", headers=connections['a'])
        pool = PoolManager().get_pool()

        lease = await pool.acquire('admin-a', org_id=connections['a_id'])
        await pool.release(lease)

        assert lease.backend_id == connections['shared-1']

    async def test_another_organisations_model_is_not_routable(self, connections):
        from app.services.ai.schemas import ModelNotAvailableError

        pool = PoolManager().get_pool()

        with pytest.raises(ModelNotAvailableError):
            await pool.acquire('admin-a', org_id=connections['a_id'], model='b-model')
