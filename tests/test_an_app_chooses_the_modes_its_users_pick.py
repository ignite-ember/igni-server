"""An app chooses the permission modes the people using it may pick.

A host such as Isora embeds igni's chat for its own users, who are not the
organisation's people. Its org admin switches, on the app's page, each mode
those users may switch their session to besides Ask (always open): Strict
(`dontAsk`), Plan, Accept edits and Auto (`bypassPermissions`). Every app
starts with Strict and Plan; Accept edits and Auto are off until turned on.
igni gets the set signed in the pack the app's VM and its spaces' poll, so
it is enforced in the VM whatever the frontend offers; a person's pack is as
it was. Every change is audited.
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


def _mode_changes(qa: QA) -> list[dict]:
    rows = audit_rows(target_type='app', target_id=qa.app_id)
    return [r['detail']['user_modes'] for r in rows if r['detail'] and 'user_modes' in r['detail']]


class TestTheAdminSwitchesThemOnTheApp:
    async def test_strict_and_plan_are_on_and_auto_off_until_the_admin_changes_them(self, qa):
        app = (await qa.client.get(f'/portal/apps/{qa.app_id}', headers=qa.acme.admin)).json()
        assert app['user_modes'] == ['dontAsk', 'plan']
        assert (await qa.signed_policy(qa.app))['user_modes'] == ['dontAsk', 'plan']

    async def test_the_app_and_its_spaces_get_them_signed_into_their_pack(self, qa):
        response = await qa.set({'user_modes': ['dontAsk', 'plan', 'bypassPermissions']})
        assert response.status_code == 200, response.text
        assert response.json()['user_modes'] == ['dontAsk', 'plan', 'bypassPermissions']
        _, space = await qa.space('user-7')

        expected = ['dontAsk', 'plan', 'bypassPermissions']
        assert (await qa.signed_policy(qa.app))['user_modes'] == expected
        assert (await qa.signed_policy(space))['user_modes'] == expected, "a space gets its app's modes"

    async def test_they_are_kept_in_one_order_and_once(self, qa):
        await qa.set({'user_modes': ['bypassPermissions', 'plan', 'plan', 'acceptEdits']})
        assert (await qa.signed_policy(qa.app))['user_modes'] == ['plan', 'acceptEdits', 'bypassPermissions']

    async def test_every_mode_but_ask_can_be_turned_off(self, qa):
        assert (await qa.set({'user_modes': []})).status_code == 200
        assert (await qa.signed_policy(qa.app))['user_modes'] == []

    async def test_they_and_the_approvals_policy_are_set_apart(self, qa):
        await qa.set({'approvals': 'sandbox'})
        await qa.set({'user_modes': ['acceptEdits']})
        policy = await qa.signed_policy(qa.app)
        assert policy['approvals']['mode'] == 'sandbox'
        assert policy['user_modes'] == ['acceptEdits']
        await qa.set({'name': 'abb-qa runner'})
        assert (await qa.signed_policy(qa.app))['user_modes'] == ['acceptEdits'], 'a patch without them leaves them'

    async def test_a_change_is_a_new_pack(self, qa):
        before = (await qa.client.get('/portal/me/group/pack', headers=qa.app)).headers['ETag']
        await qa.set({'user_modes': ['dontAsk', 'plan', 'bypassPermissions']})
        again = await qa.client.get('/portal/me/group/pack', headers={**qa.app, 'If-None-Match': before})
        assert again.status_code == 200, 'a VM holding the old pack would never learn of the change'

    async def test_a_persons_pack_never_carries_them(self, qa):
        await qa.set({'user_modes': ['bypassPermissions']})
        _, person = await qa.acme.person('ada@acme.com')
        assert 'user_modes' not in await qa.signed_policy(person)

    async def test_only_an_org_admin_sets_them_and_only_known_modes(self, client, qa):
        _, member = await qa.acme.person('bob@acme.com')
        refused = await client.patch(
            f'/portal/apps/{qa.app_id}', json={'user_modes': ['bypassPermissions']}, headers=member
        )
        assert refused.status_code == 403
        for bad in (['unchecked'], ['default'], ['auto'], 'plan', [3]):
            assert (await qa.set({'user_modes': bad})).status_code == 422, bad
        assert (await qa.signed_policy(qa.app))['user_modes'] == ['dontAsk', 'plan']

    async def test_every_change_is_audited_with_what_it_was_and_no_change_is_not(self, qa):
        await qa.set({'user_modes': ['dontAsk', 'plan', 'bypassPermissions']})
        await qa.set({'user_modes': ['dontAsk', 'plan', 'bypassPermissions']})

        assert _mode_changes(qa) == [{'from': ['dontAsk', 'plan'], 'to': ['dontAsk', 'plan', 'bypassPermissions']}]
        approvals = [
            r for r in audit_rows(target_type='app', target_id=qa.app_id) if r['detail'] and 'approvals' in r['detail']
        ]
        assert not approvals


async def test_an_app_in_no_group_has_no_pack_to_carry_them(client):
    qa = await QA(client, await CloudOrg(client).create()).open(in_group=False)
    assert (await qa.set({'user_modes': ['bypassPermissions']})).status_code == 200
    response = await client.get('/portal/me/group/pack', headers=qa.app)
    assert response.json()['no_pack'] is True
