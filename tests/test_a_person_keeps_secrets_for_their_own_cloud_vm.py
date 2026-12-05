"""A person's named secrets: set by the person or an org admin, given only to that person's own cloud VM.

`/v1/portal/me/secrets` is any member's own; `/v1/portal/members/{user_id}/secrets`
is an admin's view of one member's. Both carry names, never values. In
the person's cloud VM a person's secret replaces a group's or a VM
profile's of the same name; on their own computer, in another person's VM
and in an app's, they are not given. They go when the person leaves the
organisation, and their names, never their values, are in the person's
data export.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest
from sqlalchemy import select

from app.config import settings
from app.db.sql.models.named_secret import NamedSecret
from app.db.sql.tenancy import TenantSessions
from app.services.auth.jwt_service import JWTService
from app.services.secrets import decrypt_secret
from app.services.subject_access.service import SubjectAccessService
from tests.cloud_world import CloudOrg
from tests.conftest import audit_rows, auth_header

pytestmark = pytest.mark.anyio

VALUE = 'ghp_value-that-must-never-come-back'
MINE = '/portal/me/secrets'


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


async def stored(org_id: str) -> list[NamedSecret]:
    """Every secret row in the organisation's own database."""
    async with TenantSessions().session_scope(org_id) as session:
        return list((await session.execute(select(NamedSecret).order_by(NamedSecret.name))).scalars().all())


def member_base(user_id: str) -> str:
    return f'/portal/members/{user_id}/secrets'


def vm_session(user_id: str, org_id: str) -> dict[str, str]:
    """The session a person's cloud VM buys with its credential: it carries `inc`."""
    return auth_header(JWTService().create_token(user_id, org_id=org_id, incarnation='membership-1'))


async def put(client, base: str, name: str, value: str, headers: dict[str, str]) -> None:
    response = await client.put(f'{base}/{name}', json={'value': value}, headers=headers)
    assert response.status_code in (200, 201), response.text


async def vm_secrets(client, headers: dict[str, str]) -> dict[str, str]:
    response = await client.get('/me/secrets', headers=headers)
    assert response.status_code == 200, response.text
    return {s['name']: s['value'] for s in response.json()['secrets']}


class TestTheirOwn:
    async def test_a_member_sets_replaces_lists_and_removes_their_own(self, client, acme):
        _, ada = await acme.person('ada@acme.com')

        created = await client.put(f'{MINE}/GITHUB_TOKEN', json={'value': VALUE}, headers=ada)
        replaced = await client.put(f'{MINE}/GITHUB_TOKEN', json={'value': 'second'}, headers=ada)
        listed = await client.get(MINE, headers=ada)
        removed = await client.delete(f'{MINE}/GITHUB_TOKEN', headers=ada)
        after = await client.get(MINE, headers=ada)

        assert (created.status_code, replaced.status_code, listed.status_code) == (201, 200, 200)
        assert created.json() == {
            'name': 'GITHUB_TOKEN',
            'updated_at': created.json()['updated_at'],
            'updated_by': 'ada@acme.com',
        }
        assert listed.json() == {'secrets': [replaced.json()]}
        assert removed.status_code == 204
        assert after.json() == {'secrets': []}

    async def test_stored_encrypted_under_the_person(self, client, acme):
        ada_id, ada = await acme.person('ada@acme.com')

        await put(client, MINE, 'API_KEY', VALUE, ada)

        [row] = await stored(acme.org_id)
        assert (row.scope, row.scope_id, row.name, row.updated_by) == ('person', ada_id, 'API_KEY', ada_id)
        assert VALUE not in row.value
        assert decrypt_secret(row.value) == VALUE

    async def test_a_value_is_never_in_an_answer(self, client, acme):
        _, ada = await acme.person('ada@acme.com')

        answers = [
            await client.put(f'{MINE}/API_KEY', json={'value': VALUE}, headers=ada),
            await client.get(MINE, headers=ada),
        ]

        assert [answer.status_code for answer in answers] == [201, 200]
        for answer in answers:
            assert VALUE not in answer.text
            assert 'value' not in answer.text

    async def test_each_person_sees_only_their_own(self, client, acme):
        _, ada = await acme.person('ada@acme.com')
        _, max_ = await acme.person('max@acme.com')

        await put(client, MINE, 'ADAS', 'a', ada)
        await put(client, MINE, 'ADMINS', 'x', acme.admin)

        assert (await client.get(MINE, headers=max_)).json() == {'secrets': []}
        assert [s['name'] for s in (await client.get(MINE, headers=ada)).json()['secrets']] == ['ADAS']
        assert (await client.delete(f'{MINE}/ADAS', headers=max_)).status_code == 404
        assert len(await stored(acme.org_id)) == 2

    async def test_the_rules_on_a_name_and_a_value_hold(self, client, acme):
        _, ada = await acme.person('ada@acme.com')

        bad = await client.put(f'{MINE}/lower-case', json={'value': 'v'}, headers=ada)
        reserved = await client.put(f'{MINE}/IGNI_TOKEN', json={'value': 'v'}, headers=ada)
        empty = await client.put(f'{MINE}/TOKEN', json={'value': ''}, headers=ada)
        missing = await client.delete(f'{MINE}/NOPE', headers=ada)

        assert (bad.status_code, reserved.status_code, empty.status_code) == (422, 422, 422)
        assert (missing.status_code, missing.json()) == (404, {'detail': 'No such secret'})
        assert await stored(acme.org_id) == []

    async def test_signed_out_is_refused(self, client):
        assert (await client.get(MINE)).status_code == 401
        assert (await client.put(f'{MINE}/TOKEN', json={'value': 'v'})).status_code == 401


class TestAnAdminForAMember:
    async def test_an_admin_sets_and_removes_a_members_and_the_member_sees_who(self, client, acme):
        ada_id, ada = await acme.person('ada@acme.com')

        created = await client.put(f'{member_base(ada_id)}/TOKEN', json={'value': VALUE}, headers=acme.admin)
        await put(client, MINE, 'HERS', 'h', ada)

        assert created.status_code == 201
        assert VALUE not in created.text
        assert {s['name']: s['updated_by'] for s in (await client.get(MINE, headers=ada)).json()['secrets']} == {
            'HERS': 'ada@acme.com',
            'TOKEN': 'admin@acme.com',
        }
        listed = await client.get(member_base(ada_id), headers=acme.admin)
        assert [s['name'] for s in listed.json()['secrets']] == ['HERS', 'TOKEN']
        assert 'value' not in listed.text
        assert (await client.delete(f'{member_base(ada_id)}/HERS', headers=acme.admin)).status_code == 204
        assert [s['name'] for s in (await client.get(MINE, headers=ada)).json()['secrets']] == ['TOKEN']

    async def test_someone_who_is_not_a_member_is_not_found(self, client, acme):
        globex = await CloudOrg(client, slug='globex').create()
        stranger_id, _ = await globex.person('eve@globex.com')

        for user_id in ('no-such-user', stranger_id, globex.admin_id):
            base = member_base(user_id)
            for response in (
                await client.get(base, headers=acme.admin),
                await client.put(f'{base}/TOKEN', json={'value': 'v'}, headers=acme.admin),
                await client.delete(f'{base}/TOKEN', headers=acme.admin),
            ):
                assert (response.status_code, response.json()) == (404, {'detail': 'Member not found'}), user_id
        assert await stored(acme.org_id) == []
        assert await stored(globex.org_id) == []

    async def test_a_member_who_is_not_an_admin_cannot_set_anothers(self, client, acme):
        ada_id, _ = await acme.person('ada@acme.com')
        _, max_ = await acme.person('max@acme.com')

        assert (await client.get(member_base(ada_id), headers=max_)).status_code == 403
        assert (await client.put(f'{member_base(ada_id)}/T', json={'value': 'v'}, headers=max_)).status_code == 403
        assert (await client.delete(f'{member_base(ada_id)}/T', headers=max_)).status_code == 403
        assert await stored(acme.org_id) == []


class TestTheAuditTrail:
    async def test_set_and_removed_by_name_under_the_person_never_by_value(self, client, acme):
        ada_id, ada = await acme.person('ada@acme.com')

        await put(client, MINE, 'API_KEY', VALUE, ada)
        await client.delete(f'{MINE}/API_KEY', headers=ada)
        await put(client, member_base(ada_id), 'TOKEN', VALUE, acme.admin)

        def trail(actor: str) -> list[tuple]:
            rows = [r for r in audit_rows(actor_user_id=actor) if '/secrets/' in r['route']]
            return [(r['method'], r['target_type'], r['target_id'], r['detail']) for r in reversed(rows)]

        assert trail(ada_id) == [
            ('PUT', 'user', ada_id, {'scope': 'person', 'scope_id': ada_id, 'name': 'API_KEY', 'created': True}),
            ('DELETE', 'user', ada_id, {'scope': 'person', 'scope_id': ada_id, 'name': 'API_KEY'}),
        ]
        assert trail(acme.admin_id) == [
            ('PUT', 'user', ada_id, {'scope': 'person', 'scope_id': ada_id, 'name': 'TOKEN', 'created': True}),
        ]
        assert not any(VALUE in str(value) for row in audit_rows() for value in row.values())


class TestTheirCloudVm:
    async def test_profile_then_group_then_the_person(self, client, acme):
        group_id = await acme.group('Engineering')
        ada_id, ada = await acme.person('ada@acme.com', group_id=group_id)
        profiles = await client.get(f'/portal/orgs/{acme.org_id}/vm-profiles', headers=acme.admin)
        profile_base = f'/portal/orgs/{acme.org_id}/vm-profiles/{profiles.json()["default_profile_id"]}/secrets'

        for name in ('ONLY_PROFILE', 'ALL', 'GROUP_WINS'):
            await put(client, profile_base, name, 'p', acme.admin)
        for name in ('ONLY_GROUP', 'ALL', 'GROUP_WINS'):
            await put(client, f'/portal/groups/{group_id}/secrets', name, 'g', acme.admin)
        await put(client, MINE, 'ALL', 'mine', ada)
        await put(client, member_base(ada_id), 'ONLY_MINE', 'set-by-admin', acme.admin)

        assert await vm_secrets(client, vm_session(ada_id, acme.org_id)) == {
            'ALL': 'mine',
            'GROUP_WINS': 'g',
            'ONLY_GROUP': 'g',
            'ONLY_MINE': 'set-by-admin',
            'ONLY_PROFILE': 'p',
        }

    async def test_a_person_in_no_group_still_gets_their_own(self, client, acme):
        ada_id, ada = await acme.person('ada@acme.com')

        await put(client, MINE, 'MINE', 'm', ada)

        assert await vm_secrets(client, vm_session(ada_id, acme.org_id)) == {'MINE': 'm'}

    async def test_not_on_their_own_computer_nor_in_anyone_elses_vm_nor_an_apps(self, client, acme):
        group_id = await acme.group('Engineering')
        ada_id, ada = await acme.person('ada@acme.com', group_id=group_id)
        max_id, _ = await acme.person('max@acme.com', group_id=group_id)
        app = await acme.app('Tutor')
        await client.patch(f'/portal/apps/{app.client_id}', json={'group_id': group_id}, headers=acme.admin)

        await put(client, MINE, 'ADAS', 'a', ada)

        assert await vm_secrets(client, ada) == {}
        assert await vm_secrets(client, vm_session(max_id, acme.org_id)) == {}
        assert await vm_secrets(client, await acme.app_token(app)) == {}
        assert await vm_secrets(client, vm_session(ada_id, acme.org_id)) == {'ADAS': 'a'}


class TestLeavingTheOrganisation:
    async def test_an_admin_removing_a_member_deletes_their_secrets_only(self, client, acme):
        ada_id, ada = await acme.person('ada@acme.com')
        max_id, max_ = await acme.person('max@acme.com')
        group_id = await acme.group('Engineering')
        await put(client, MINE, 'ADAS', 'a', ada)
        await put(client, MINE, 'MAXS', 'm', max_)
        await put(client, f'/portal/groups/{group_id}/secrets', 'GROUPS', 'g', acme.admin)

        assert (await client.delete(f'/portal/team/{ada_id}', headers=acme.admin)).status_code == 204

        assert {(r.scope, r.scope_id) for r in await stored(acme.org_id)} == {
            ('person', max_id),
            ('group', group_id),
        }

    async def test_deleting_their_account_deletes_their_secrets(self, client, acme):
        ada_id, ada = await acme.person('ada@acme.com')
        max_id, max_ = await acme.person('max@acme.com')
        await put(client, MINE, 'ADAS', 'a', ada)
        await put(client, MINE, 'MAXS', 'm', max_)

        assert (await client.delete('/portal/me', headers=ada)).status_code == 200

        assert [(r.scope, r.scope_id) for r in await stored(acme.org_id)] == [('person', max_id)]


class TestTheirDataExport:
    async def test_names_their_own_secrets_and_never_a_value(self, client, acme):
        group_id = await acme.group('Engineering')
        _, ada = await acme.person('ada@acme.com', group_id=group_id)
        _, max_ = await acme.person('max@acme.com', group_id=group_id)
        await put(client, MINE, 'ZED', VALUE, ada)
        await put(client, MINE, 'ALPHA', VALUE, ada)
        await put(client, MINE, 'MAXS', VALUE, max_)
        await put(client, f'/portal/groups/{group_id}/secrets', 'GROUPS', VALUE, acme.admin)

        report = await SubjectAccessService().export(email='ada@acme.com', org_id=acme.org_id)

        assert [row.name for row in report.sections.own_secrets or []] == ['ALPHA', 'ZED']
        assert VALUE not in report.model_dump_json()
        assert 'named_secrets.value' in report.withheld
