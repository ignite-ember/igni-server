"""An app limits the permission modes the people using it may pick.

A host such as Isora embeds igni's chat for its own users, who are not the
organisation's people. Its org admin sets, on the app's page, the loosest
mode those users may switch their session to: Ask (`default`, every app's
until then), Accept edits (`acceptEdits`) or Auto (`bypassPermissions`).
igni gets it signed in the pack the app's VM and its spaces' poll, so it is
enforced in the VM whatever the frontend offers; a person's pack is as it
was. Every change is audited.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from tests.cloud_world import CloudOrg
from tests.conftest import audit_rows
from tests.test_an_apps_vms_approve_their_tool_calls_by_policy import QA

pytestmark = pytest.mark.anyio


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def qa(client) -> QA:
    return await QA(client, await CloudOrg(client).create()).open()


class TestTheAdminSetsItOnTheApp:
    async def test_auto_is_off_until_the_admin_turns_it_on(self, qa):
        app = (await qa.client.get(f'/portal/apps/{qa.app_id}', headers=qa.acme.admin)).json()
        assert app['user_mode_limit'] == 'default'
        assert (await qa.signed_policy(qa.app))['user_mode_limit'] == 'default'

    async def test_the_app_and_its_spaces_get_it_signed_into_their_pack(self, qa):
        response = await qa.set({'user_mode_limit': 'bypassPermissions'})
        assert response.status_code == 200, response.text
        assert response.json()['user_mode_limit'] == 'bypassPermissions'
        _, space = await qa.space('user-7')

        assert (await qa.signed_policy(qa.app))['user_mode_limit'] == 'bypassPermissions'
        assert (await qa.signed_policy(space))['user_mode_limit'] == 'bypassPermissions', "a space gets its app's limit"

    async def test_accept_edits_without_auto(self, qa):
        await qa.set({'user_mode_limit': 'acceptEdits'})
        assert (await qa.signed_policy(qa.app))['user_mode_limit'] == 'acceptEdits'

    async def test_it_and_the_approvals_policy_are_set_apart(self, qa):
        await qa.set({'approvals': 'sandbox'})
        await qa.set({'user_mode_limit': 'acceptEdits'})
        policy = await qa.signed_policy(qa.app)
        assert policy['approvals']['mode'] == 'sandbox'
        assert policy['user_mode_limit'] == 'acceptEdits'
        await qa.set({'name': 'abb-qa runner'})
        assert (await qa.signed_policy(qa.app))['user_mode_limit'] == 'acceptEdits', 'a patch without it leaves it'

    async def test_a_changed_limit_is_a_new_pack(self, qa):
        before = (await qa.client.get('/portal/me/group/pack', headers=qa.app)).headers['ETag']
        await qa.set({'user_mode_limit': 'bypassPermissions'})
        again = await qa.client.get('/portal/me/group/pack', headers={**qa.app, 'If-None-Match': before})
        assert again.status_code == 200, 'a VM holding the old pack would never learn of the limit'

    async def test_a_persons_pack_never_carries_one(self, qa):
        await qa.set({'user_mode_limit': 'bypassPermissions'})
        _, person = await qa.acme.person('ada@acme.com')
        assert 'user_mode_limit' not in await qa.signed_policy(person)

    async def test_only_an_org_admin_sets_it_and_only_to_a_known_mode(self, client, qa):
        _, member = await qa.acme.person('bob@acme.com')
        refused = await client.patch(
            f'/portal/apps/{qa.app_id}', json={'user_mode_limit': 'bypassPermissions'}, headers=member
        )
        assert refused.status_code == 403
        for bad in ('unchecked', 'plan', 'dontAsk', 'auto', ''):
            assert (await qa.set({'user_mode_limit': bad})).status_code == 422, bad
        assert (await qa.signed_policy(qa.app))['user_mode_limit'] == 'default'

    async def test_every_change_is_audited_with_what_it_was(self, qa):
        await qa.set({'user_mode_limit': 'bypassPermissions'})

        [row] = [
            r
            for r in audit_rows(target_type='app', target_id=qa.app_id)
            if r['detail'] and 'user_mode_limit' in r['detail']
        ]
        assert row['detail']['user_mode_limit'] == {'from': 'default', 'to': 'bypassPermissions'}
        assert row['actor_user_id']
        assert not [
            r for r in audit_rows(target_type='app', target_id=qa.app_id) if r['detail'] and 'approvals' in r['detail']
        ]


async def test_an_app_in_no_group_has_no_pack_to_carry_it(client):
    qa = await QA(client, await CloudOrg(client).create()).open(in_group=False)
    assert (await qa.set({'user_mode_limit': 'bypassPermissions'})).status_code == 200
    response = await client.get('/portal/me/group/pack', headers=qa.app)
    assert response.json()['no_pack'] is True
