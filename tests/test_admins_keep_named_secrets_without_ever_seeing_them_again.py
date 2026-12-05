"""Named secrets on the portal: an org admin sets a group's, an app's and a VM profile's.

A secret is a name and a value attached to one scope. The value is
encrypted at rest and never shown back: every answer carries the name,
when it was set and by whom. Each set and removal is audited by name,
never by value, and deleting the scope deletes its secrets.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest
from sqlalchemy import select

from app.config import settings
from app.db.sql.models.named_secret import NamedSecret
from app.db.sql.tenancy import TenantSessions
from app.services.cloud.secret_errors import SecretNameRefused, SecretNameReserved, SecretValueRefused
from app.services.cloud.secret_rules import SecretRules
from app.services.secrets import decrypt_secret
from tests.cloud_world import CloudOrg
from tests.conftest import audit_rows

pytestmark = pytest.mark.anyio

VALUE = 'ghp_value-that-must-never-come-back'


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


async def _profile(client, acme: CloudOrg, name: str = 'Builders') -> str:
    response = await client.post(
        f'/portal/orgs/{acme.org_id}/vm-profiles',
        json={'name': name, 'memory_mib': 2048, 'vcpus': 1, 'idle_before_pause_s': 600},
        headers=acme.admin,
    )
    assert response.status_code == 201, response.text
    return str(response.json()['id'])


async def _bases(client, acme: CloudOrg) -> list[str]:
    """The secrets path of a group, an app and a VM profile of the organisation."""
    group_id = await acme.group('Engineering')
    app = await acme.app('Tutor')
    profile_id = await _profile(client, acme)
    return [
        f'/portal/groups/{group_id}/secrets',
        f'/portal/apps/{app.client_id}/secrets',
        f'/portal/orgs/{acme.org_id}/vm-profiles/{profile_id}/secrets',
    ]


class TestTheRules:
    @pytest.mark.parametrize('name', ['A', '_', 'GITHUB_TOKEN', 'A1', '_X9', 'PATHS', 'MY_IGNI_KEY', 'X' * 128])
    def test_names_an_environment_variable_can_have_are_taken(self, name):
        assert SecretRules.name(name) == name

    @pytest.mark.parametrize('name', ['', 'lower', 'Github', '1ABC', 'A-B', 'A B', 'A.B', 'X' * 129, 'A\n', 'É'])
    def test_other_names_are_refused(self, name):
        with pytest.raises(SecretNameRefused):
            SecretRules.name(name)

    @pytest.mark.parametrize('name', ['PATH', 'HOME', 'USER', 'SHELL', 'PWD', 'TERM', 'LANG'])
    def test_the_shells_own_names_are_reserved(self, name):
        with pytest.raises(SecretNameReserved, match=name):
            SecretRules.name(name)

    @pytest.mark.parametrize('name', ['IGNI_', 'IGNI_TOKEN', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES'])
    def test_igni_and_the_linkers_prefixes_are_reserved(self, name):
        with pytest.raises(SecretNameReserved):
            SecretRules.name(name)

    def test_a_value_of_up_to_32_kib_is_taken(self):
        assert SecretRules.value('x' * 32 * 1024) == 'x' * 32 * 1024
        assert SecretRules.value('x') == 'x'

    def test_an_empty_value_is_refused(self):
        with pytest.raises(SecretValueRefused, match='needs a value'):
            SecretRules.value('')

    def test_a_longer_one_is_refused_counting_bytes(self):
        with pytest.raises(SecretValueRefused, match='32 KiB'):
            SecretRules.value('x' * (32 * 1024 + 1))
        # 16,385 two-byte characters: under the limit in characters, over it in bytes.
        with pytest.raises(SecretValueRefused, match='32 KiB'):
            SecretRules.value('é' * (16 * 1024 + 1))

    def test_a_nul_is_refused(self):
        with pytest.raises(SecretValueRefused, match='NUL'):
            SecretRules.value('a\x00b')


class TestSettingAndReading:
    async def test_set_replaced_listed_and_removed_in_every_scope(self, client, acme):
        for base in await _bases(client, acme):
            created = await client.put(f'{base}/GITHUB_TOKEN', json={'value': VALUE}, headers=acme.admin)
            replaced = await client.put(f'{base}/GITHUB_TOKEN', json={'value': 'second'}, headers=acme.admin)
            listed = await client.get(base, headers=acme.admin)
            removed = await client.delete(f'{base}/GITHUB_TOKEN', headers=acme.admin)
            after = await client.get(base, headers=acme.admin)

            assert (created.status_code, replaced.status_code, listed.status_code) == (201, 200, 200), base
            record = created.json()
            assert record == {
                'name': 'GITHUB_TOKEN',
                'updated_at': record['updated_at'],
                'updated_by': 'admin@acme.com',
            }
            assert replaced.json()['updated_at'] >= record['updated_at']
            assert listed.json() == {'secrets': [replaced.json()]}
            assert removed.status_code == 204
            assert after.json() == {'secrets': []}

    async def test_a_value_is_never_in_any_answer(self, client, acme):
        for base in await _bases(client, acme):
            answers = [
                await client.put(f'{base}/API_KEY', json={'value': VALUE}, headers=acme.admin),
                await client.get(base, headers=acme.admin),
            ]

            for answer in answers:
                assert VALUE not in answer.text
                assert 'value' not in answer.text

    async def test_the_value_is_stored_encrypted(self, client, acme):
        group_id = await acme.group('Engineering')

        await client.put(f'/portal/groups/{group_id}/secrets/API_KEY', json={'value': VALUE}, headers=acme.admin)

        [row] = await stored(acme.org_id)
        assert (row.scope, row.scope_id, row.name, row.updated_by) == ('group', group_id, 'API_KEY', acme.admin_id)
        assert row.value.startswith('gAAAAA')
        assert VALUE not in row.value
        assert decrypt_secret(row.value) == VALUE

    async def test_replacing_keeps_one_row_with_the_new_value(self, client, acme):
        group_id = await acme.group('Engineering')
        base = f'/portal/groups/{group_id}/secrets'

        await client.put(f'{base}/API_KEY', json={'value': 'first'}, headers=acme.admin)
        await client.put(f'{base}/API_KEY', json={'value': 'second'}, headers=acme.admin)

        [row] = await stored(acme.org_id)
        assert decrypt_secret(row.value) == 'second'

    async def test_listed_by_name(self, client, acme):
        group_id = await acme.group('Engineering')
        base = f'/portal/groups/{group_id}/secrets'
        for name in ('ZED', 'ALPHA', 'MIDDLE'):
            await client.put(f'{base}/{name}', json={'value': 'v'}, headers=acme.admin)

        listed = (await client.get(base, headers=acme.admin)).json()['secrets']

        assert [s['name'] for s in listed] == ['ALPHA', 'MIDDLE', 'ZED']

    async def test_each_scope_has_its_own(self, client, acme):
        first, second = await acme.group('One'), await acme.group('Two')
        app = await acme.app('Tutor')

        await client.put(f'/portal/groups/{first}/secrets/TOKEN', json={'value': 'a'}, headers=acme.admin)

        assert (await client.get(f'/portal/groups/{second}/secrets', headers=acme.admin)).json() == {'secrets': []}
        assert (await client.get(f'/portal/apps/{app.client_id}/secrets', headers=acme.admin)).json() == {'secrets': []}
        assert (await client.delete(f'/portal/groups/{second}/secrets/TOKEN', headers=acme.admin)).status_code == 404
        assert len((await client.get(f'/portal/groups/{first}/secrets', headers=acme.admin)).json()['secrets']) == 1

    async def test_the_default_group_takes_secrets_too(self, client, acme):
        groups = (await client.get('/portal/groups', headers=acme.admin)).json()['groups']
        default = next(g for g in groups if g['is_default'])

        response = await client.put(
            f'/portal/groups/{default["id"]}/secrets/TOKEN', json={'value': 'v'}, headers=acme.admin
        )

        assert response.status_code == 201, response.text


class TestRefusals:
    async def test_a_bad_or_reserved_name_is_a_422_in_words(self, client, acme):
        for base in await _bases(client, acme):
            bad = await client.put(f'{base}/lower-case', json={'value': 'v'}, headers=acme.admin)
            reserved = await client.put(f'{base}/LD_PRELOAD', json={'value': 'v'}, headers=acme.admin)

            assert bad.status_code == 422
            assert bad.json()['detail'].startswith('A secret name is 1 to 128 capital letters')
            assert reserved.status_code == 422
            assert reserved.json()['detail'] == 'LD_PRELOAD is reserved for the VM itself and cannot be a secret'
        assert await stored(acme.org_id) == []

    async def test_an_empty_or_huge_value_is_a_422_that_does_not_echo_it(self, client, acme):
        group_id = await acme.group('Engineering')
        base = f'/portal/groups/{group_id}/secrets'
        huge = 'SECRETPAYLOAD' * 3000

        empty = await client.put(f'{base}/TOKEN', json={'value': ''}, headers=acme.admin)
        long = await client.put(f'{base}/TOKEN', json={'value': huge}, headers=acme.admin)

        assert (empty.status_code, empty.json()) == (422, {'detail': 'A secret needs a value'})
        assert (long.status_code, long.json()) == (422, {'detail': 'A secret value may be at most 32 KiB'})
        assert 'SECRETPAYLOAD' not in long.text
        assert await stored(acme.org_id) == []

    async def test_removing_one_that_is_not_there_is_a_404(self, client, acme):
        for base in await _bases(client, acme):
            response = await client.delete(f'{base}/NOPE', headers=acme.admin)

            assert (response.status_code, response.json()) == (404, {'detail': 'No such secret'})

    async def test_an_unknown_scope_is_a_404(self, client, acme):
        bases = {
            '/portal/groups/no-such-group/secrets': 'Group not found',
            '/portal/apps/no-such-app/secrets': 'App not found',
            f'/portal/orgs/{acme.org_id}/vm-profiles/no-such-profile/secrets': 'VM profile not found',
        }
        for base, detail in bases.items():
            for response in (
                await client.get(base, headers=acme.admin),
                await client.put(f'{base}/TOKEN', json={'value': 'v'}, headers=acme.admin),
                await client.delete(f'{base}/TOKEN', headers=acme.admin),
            ):
                assert (response.status_code, response.json()) == (404, {'detail': detail}), base
        assert await stored(acme.org_id) == []

    async def test_another_organisations_scopes_are_not_found(self, client, acme):
        globex = await CloudOrg(client, slug='globex').create()
        bases = await _bases(client, globex)
        profile_id = bases[2].rsplit('/', 2)[-2]

        for base in [*bases[:2], f'/portal/orgs/{acme.org_id}/vm-profiles/{profile_id}/secrets']:
            response = await client.put(f'{base}/TOKEN', json={'value': 'v'}, headers=acme.admin)
            assert response.status_code == 404, base
        assert await stored(acme.org_id) == []
        assert await stored(globex.org_id) == []

    async def test_a_member_who_is_not_an_admin_is_refused(self, client, acme):
        bases = await _bases(client, acme)
        _, member = await acme.person('max@acme.com')

        for base in bases:
            assert (await client.get(base, headers=member)).status_code == 403, base
            assert (await client.put(f'{base}/TOKEN', json={'value': 'v'}, headers=member)).status_code == 403
            assert (await client.delete(f'{base}/TOKEN', headers=member)).status_code == 403
        assert await stored(acme.org_id) == []

    async def test_signed_out_is_refused(self, client, acme):
        for base in await _bases(client, acme):
            assert (await client.get(base)).status_code == 401


class TestTheAuditTrail:
    async def test_setting_and_removing_are_recorded_by_name_never_by_value(self, client, acme):
        group_id = await acme.group('Engineering')
        base = f'/portal/groups/{group_id}/secrets'

        await client.put(f'{base}/API_KEY', json={'value': VALUE}, headers=acme.admin)
        await client.put(f'{base}/API_KEY', json={'value': VALUE + '2'}, headers=acme.admin)
        await client.delete(f'{base}/API_KEY', headers=acme.admin)

        rows = [r for r in audit_rows(actor_user_id=acme.admin_id) if '/secrets/' in r['route']]
        assert [(r['method'], r['target_type'], r['target_id'], r['detail']) for r in reversed(rows)] == [
            ('PUT', 'group', group_id, {'scope': 'group', 'scope_id': group_id, 'name': 'API_KEY', 'created': True}),
            ('PUT', 'group', group_id, {'scope': 'group', 'scope_id': group_id, 'name': 'API_KEY', 'created': False}),
            ('DELETE', 'group', group_id, {'scope': 'group', 'scope_id': group_id, 'name': 'API_KEY'}),
        ]
        assert not any(VALUE in str(value) for row in audit_rows() for value in row.values())

    async def test_an_app_and_a_profile_are_named_as_the_target(self, client, acme):
        _, app_base, profile_base = await _bases(client, acme)
        app_id = app_base.split('/')[3]
        profile_id = profile_base.split('/')[5]

        await client.put(f'{app_base}/TOKEN', json={'value': 'v'}, headers=acme.admin)
        await client.put(f'{profile_base}/TOKEN', json={'value': 'v'}, headers=acme.admin)

        rows = [r for r in audit_rows(actor_user_id=acme.admin_id) if r['route'].endswith('/secrets/{name}')]
        assert {(r['target_type'], r['target_id'], r['detail']['scope']) for r in rows} == {
            ('app', app_id, 'app'),
            ('vm_profile', profile_id, 'profile'),
        }


class TestDeletingTheScopeDeletesItsSecrets:
    async def test_a_group(self, client, acme):
        kept, gone = await acme.group('Kept'), await acme.group('Gone')
        await client.put(f'/portal/groups/{kept}/secrets/TOKEN', json={'value': 'v'}, headers=acme.admin)
        await client.put(f'/portal/groups/{gone}/secrets/TOKEN', json={'value': 'v'}, headers=acme.admin)

        assert (await client.delete(f'/portal/groups/{gone}', headers=acme.admin)).status_code == 204

        assert [(r.scope, r.scope_id) for r in await stored(acme.org_id)] == [('group', kept)]

    async def test_an_app(self, client, acme):
        kept, gone = await acme.app('Kept'), await acme.app('Gone')
        for app in (kept, gone):
            await client.put(f'/portal/apps/{app.client_id}/secrets/TOKEN', json={'value': 'v'}, headers=acme.admin)

        assert (await client.delete(f'/portal/apps/{gone.client_id}', headers=acme.admin)).status_code == 204

        assert [(r.scope, r.scope_id) for r in await stored(acme.org_id)] == [('app', kept.client_id)]

    async def test_a_vm_profile(self, client, acme):
        kept, gone = await _profile(client, acme, 'Kept'), await _profile(client, acme, 'Gone')
        for profile_id in (kept, gone):
            await client.put(
                f'/portal/orgs/{acme.org_id}/vm-profiles/{profile_id}/secrets/TOKEN',
                json={'value': 'v'},
                headers=acme.admin,
            )

        deleted = await client.delete(f'/portal/orgs/{acme.org_id}/vm-profiles/{gone}', headers=acme.admin)

        assert deleted.status_code == 204
        assert [(r.scope, r.scope_id) for r in await stored(acme.org_id)] == [('profile', kept)]
