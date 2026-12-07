"""An app's VMs approve their tool calls by the policy its org admin sets (D-FR2).

An app's workflow ran in its own workspace, and every tool call of its
agents paused until a connected client approved it. An org admin now sets
the app's approvals policy on its page — `ask` (as before), `rules` or
`sandbox` — and how long a call igni's guard stops waits for a client. The
app may make one of its spaces stricter, never looser. igni gets the policy
in effect in the pack its VM polls, signed; a person's pack is as it was.
Every change is audited (igni-core `docs/design/sandbox-approvals.md`).
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import jwt
import pytest

from app.config import settings
from tests.cloud_world import CloudOrg
from tests.conftest import audit_rows, auth_header

pytestmark = pytest.mark.anyio

EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
ACCESS = 'urn:ietf:params:oauth:token-type:access_token'


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


class QA:
    """An organisation whose app runs its workflows in its own spaces, in a group."""

    def __init__(self, client, acme: CloudOrg) -> None:
        self.client = client
        self.acme = acme
        self.app_id = ''
        self.app: dict[str, str] = {}

    async def open(self, *, in_group: bool = True) -> QA:
        app = await self.acme.app('abb-qa')
        self.app_id = app.client_id
        self.app = await self.acme.app_token(app)
        if in_group:
            group = await self.acme.group('QA')
            assert (await self.set({'group_id': group})).status_code == 200
        return self

    async def set(self, body: dict) -> object:
        return await self.client.patch(f'/portal/apps/{self.app_id}', json=body, headers=self.acme.admin)

    async def space(self, name: str) -> tuple[str, dict[str, str]]:
        """A space of the app, and the space's own token, as its VM holds it."""
        space = (await self.client.put(f'/apps/{self.app_id}/spaces/{name}', headers=self.app)).json()
        token = (
            await self.client.post(
                '/oauth/token',
                data={
                    'grant_type': EXCHANGE,
                    'subject_token': self.app['Authorization'].removeprefix('Bearer '),
                    'subject_token_type': ACCESS,
                    'space': space['space_id'],
                },
            )
        ).json()['access_token']
        return str(space['space_id']), auth_header(token)

    def space_path(self, name: str) -> str:
        return f'/apps/{self.app_id}/spaces/{name}/approvals'

    async def signed_policy(self, headers: dict[str, str]) -> dict:
        """The `policy` claim of the pack the VM holding *headers* gets, its signature verified."""
        response = await self.client.get('/portal/me/group/pack', headers=headers)
        assert response.status_code == 200, response.text
        signed = response.json()['signed_pack']
        kid = jwt.get_unverified_header(signed)['kid']
        published = (await self.client.get('http://test/.well-known/jwks.json')).json()
        key = next(k for k in published['keys'] if k['kid'] == kid)
        claims = jwt.decode(signed, jwt.PyJWK(key), algorithms=['RS256'], options={'verify_aud': False})
        return dict(claims['policy'])


@pytest.fixture
async def qa(client) -> QA:
    return await QA(client, await CloudOrg(client).create()).open()


class TestTheAdminSetsItOnTheApp:
    async def test_an_app_asks_until_its_admin_changes_it(self, qa):
        app = (await qa.client.get(f'/portal/apps/{qa.app_id}', headers=qa.acme.admin)).json()
        assert (app['approvals'], app['approvals_guard_wait_seconds']) == ('ask', 300)
        assert 'approvals' not in await qa.signed_policy(qa.app)

    async def test_the_app_and_its_spaces_get_the_policy_signed_into_their_pack(self, qa):
        response = await qa.set({'approvals': 'sandbox'})
        assert response.status_code == 200, response.text
        assert response.json()['approvals'] == 'sandbox'
        space_id, space = await qa.space('commit-1a2b')

        assert (await qa.signed_policy(qa.app))['approvals'] == {
            'mode': 'sandbox',
            'set_on': f'app {qa.app_id}',
            'guard_wait_seconds': 300,
        }
        assert (await qa.signed_policy(space))['approvals']['mode'] == 'sandbox'

    async def test_the_guard_wait_is_set_with_it_and_null_waits_for_ever(self, qa):
        await qa.set({'approvals': 'rules', 'approvals_guard_wait_seconds': 0})
        assert (await qa.signed_policy(qa.app))['approvals']['guard_wait_seconds'] == 0
        await qa.set({'approvals_guard_wait_seconds': None})
        policy = (await qa.signed_policy(qa.app))['approvals']
        assert (policy['mode'], policy['guard_wait_seconds']) == ('rules', None)

    async def test_a_changed_policy_is_a_new_pack(self, qa):
        before = (await qa.client.get('/portal/me/group/pack', headers=qa.app)).headers['ETag']
        await qa.set({'approvals': 'sandbox'})
        again = await qa.client.get('/portal/me/group/pack', headers={**qa.app, 'If-None-Match': before})
        assert again.status_code == 200, 'a VM holding the old pack would never learn of the policy'

    async def test_a_persons_pack_never_carries_one(self, client, qa):
        await qa.set({'approvals': 'sandbox'})
        _, person = await qa.acme.person('ada@acme.com')
        assert 'approvals' not in await qa.signed_policy(person)

    async def test_only_an_org_admin_sets_it(self, client, qa):
        _, member = await qa.acme.person('bob@acme.com')
        refused = await client.patch(f'/portal/apps/{qa.app_id}', json={'approvals': 'sandbox'}, headers=member)
        assert refused.status_code == 403
        bad = await qa.set({'approvals': 'everything'})
        assert bad.status_code == 422

    async def test_every_change_is_audited_with_what_it_was(self, qa):
        await qa.set({'approvals': 'sandbox', 'approvals_guard_wait_seconds': 60})

        [row] = [
            r
            for r in audit_rows(target_type='app', target_id=qa.app_id)
            if r['detail'] and 'approvals' in r['detail']
        ]
        assert row['detail']['approvals'] == {'from': 'ask', 'to': 'sandbox'}
        assert row['detail']['guard_wait_seconds'] == {'from': '300', 'to': '60'}
        assert row['actor_user_id']


class TestTheAppSetsASpacesOwn:
    async def test_a_space_may_be_stricter_than_its_app(self, qa):
        await qa.set({'approvals': 'sandbox'})
        _, space = await qa.space('commit-1')

        response = await qa.client.put(qa.space_path('commit-1'), json={'approvals': 'rules'}, headers=qa.app)

        assert response.status_code == 200, response.text
        assert response.json() == {
            'approvals': 'rules',
            'app_approvals': 'sandbox',
            'effective': 'rules',
            'guard_wait_seconds': 300,
        }
        assert (await qa.signed_policy(space))['approvals']['mode'] == 'rules'
        assert (await qa.signed_policy(space))['approvals']['set_on'].startswith('space ')

    async def test_never_looser_than_its_app(self, qa):
        await qa.set({'approvals': 'rules'})
        _, space = await qa.space('commit-2')

        refused = await qa.client.put(qa.space_path('commit-2'), json={'approvals': 'sandbox'}, headers=qa.app)

        assert refused.status_code == 403
        assert "looser than its app's" in refused.json()['detail']
        assert (await qa.signed_policy(space))['approvals']['mode'] == 'rules'

    async def test_tightening_the_app_tightens_every_space_at_once(self, qa):
        await qa.set({'approvals': 'sandbox'})
        _, space = await qa.space('commit-3')
        await qa.client.put(qa.space_path('commit-3'), json={'approvals': 'sandbox'}, headers=qa.app)

        await qa.set({'approvals': 'ask'})

        assert 'approvals' not in await qa.signed_policy(space)
        view = (await qa.client.get(qa.space_path('commit-3'), headers=qa.app)).json()
        assert (view['approvals'], view['effective']) == ('sandbox', 'ask')

    async def test_null_follows_the_app_again(self, qa):
        await qa.set({'approvals': 'sandbox'})
        await qa.space('commit-4')
        await qa.client.put(qa.space_path('commit-4'), json={'approvals': 'ask'}, headers=qa.app)

        response = await qa.client.put(qa.space_path('commit-4'), json={'approvals': None}, headers=qa.app)

        assert (response.json()['approvals'], response.json()['effective']) == (None, 'sandbox')

    async def test_the_app_reads_its_own_policy(self, qa):
        await qa.set({'approvals': 'sandbox', 'approvals_guard_wait_seconds': 30})
        response = await qa.client.get(f'/apps/{qa.app_id}/approvals', headers=qa.app)
        assert response.json() == {'approvals': 'sandbox', 'guard_wait_seconds': 30}

    async def test_only_the_app_itself(self, client, qa):
        await qa.space('commit-5')
        other = await qa.acme.app('Other')
        other_headers = await qa.acme.app_token(other)
        _, space = await qa.space('commit-6')

        assert (await client.get(f'/apps/{qa.app_id}/approvals', headers=other_headers)).status_code == 403
        put = await client.put(qa.space_path('commit-5'), json={'approvals': 'rules'}, headers=space)
        assert put.status_code == 403, 'a space cannot set its own policy'
        assert (await client.get(qa.space_path('nobody'), headers=qa.app)).status_code == 404

    async def test_a_space_change_is_audited(self, qa):
        await qa.set({'approvals': 'sandbox'})
        space_id, _ = await qa.space('commit-7')
        await qa.client.put(qa.space_path('commit-7'), json={'approvals': 'rules'}, headers=qa.app)

        [row] = [r for r in audit_rows(target_type='app', target_id=qa.app_id) if (r['detail'] or {}).get('space_id')]
        assert row['detail'] == {'space_id': space_id, 'approvals': {'from': 'app', 'to': 'rules'}}
        assert row['actor_user_id'] == f'app:{qa.app_id}'


async def test_an_app_in_no_group_has_no_pack_to_carry_it(client):
    qa = await QA(client, await CloudOrg(client).create()).open(in_group=False)
    assert (await qa.set({'approvals': 'sandbox'})).status_code == 200
    response = await client.get('/portal/me/group/pack', headers=qa.app)
    assert response.json()['no_pack'] is True
