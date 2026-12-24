"""Whether people may open a terminal in a workspace and browse its files is part of its VM profile.

igni enforces both inside the VM, so they travel signed in the pack every VM polls, not in the gateway's feed,
and changing one moves no profile's version. An app's people (its own and its spaces') get the terminal only
from a profile assigned to the app itself: never from the organisation's default, nor from a group the app was
put in. t0060 keeps the terminal on where people had it.
"""

from __future__ import annotations

from alembic.config import Config
from cryptography.fernet import Fernet
import jwt
import pytest
from sqlalchemy import create_engine, Engine, text

from alembic import command

from app.api.base_v1.schema.vm_profile_requests import VmProfileRequestSettings
from app.api.base_v1.schema.vm_profiles import VmProfileSettings
from app.config import settings
from app.services.cloud.vm_defaults import VmDefaults
from app.services.cloud.vm_profile_request_records import VmProfileRequestRecords
from app.services.cloud.vm_profile_versions import ProfileVersion
from tests.cloud_world import CloudOrg, platform
from tests.conftest import audit_rows, auth_header, create_user, make_token, TEST_DB_URL_SYNC
from tests.test_an_apps_vms_approve_their_tool_calls_by_policy import QA
from tests.test_vm_profiles import _served

pytestmark = pytest.mark.anyio

_SCRATCH = 'igni_test_t0060_terminal_files'
SMALL = {'memory_mib': 2048, 'vcpus': 1}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


class Office:
    """One organisation whose admin gives profiles to groups and apps, and the packs its VMs poll."""

    def __init__(self, client, acme: CloudOrg) -> None:
        self.client = client
        self.acme = acme

    async def profile(self, name: str = 'Open', **fields) -> dict:
        response = await self.client.post(
            f'/portal/orgs/{self.acme.org_id}/vm-profiles',
            json={'name': name, **SMALL, **fields},
            headers=self.acme.admin,
        )
        assert response.status_code == 201, response.text
        return response.json()

    async def change(self, profile: dict, **fields) -> dict:
        response = await self.client.put(
            f'/portal/orgs/{self.acme.org_id}/vm-profiles/{profile["id"]}',
            json={
                'name': profile['name'],
                **SMALL,
                'terminal': profile['terminal'],
                'files': profile['files'],
                **fields,
            },
            headers=self.acme.admin,
        )
        assert response.status_code == 200, response.text
        return response.json()

    async def assign(self, to: str, target: str, profile_id: str | None) -> None:
        response = await self.client.put(
            f'/portal/orgs/{self.acme.org_id}/{to}/{target}/vm-profile',
            json={'profile_id': profile_id},
            headers=self.acme.admin,
        )
        assert response.status_code == 204, response.text

    async def default(self) -> dict:
        overview = await self.client.get(f'/portal/orgs/{self.acme.org_id}/vm-profiles', headers=self.acme.admin)
        [default] = [p for p in overview.json()['profiles'] if p['is_default']]
        return default

    async def poll(self, headers: dict[str, str], etag: str | None = None):
        held = {'If-None-Match': etag} if etag else {}
        return await self.client.get('/portal/me/group/pack', headers={**headers, **held})

    async def workspace(self, headers: dict[str, str]) -> dict | None:
        """The two values as igni reads them: from the verified pack, or from the verified absence of one."""
        response = await self.poll(headers)
        assert response.status_code == 200, response.text
        signed = response.json()['signed_pack']
        kid = jwt.get_unverified_header(signed)['kid']
        published = (await self.client.get('http://test/.well-known/jwks.json')).json()
        key = next(k for k in published['keys'] if k['kid'] == kid)
        claims = jwt.decode(signed, jwt.PyJWK(key), algorithms=['RS256'], options={'verify_aud': False})
        return (claims['policy'] or claims).get('workspace')


@pytest.fixture
async def office(client) -> Office:
    return Office(client, await CloudOrg(client).create())


@pytest.fixture
async def qa(client, office) -> QA:
    """An app in no group: only then is its own profile the one its VMs get."""
    return await QA(client, office.acme).open(in_group=False)


ON = {'terminal': True, 'files': True}
NO_TERMINAL = {'terminal': False, 'files': True}


class TestWhatAProfileStartsWith:
    def test_a_new_profile_has_files_and_no_terminal_and_a_new_organisations_default_has_both(self):
        made = VmProfileSettings(name='New')
        assert (made.terminal, made.files) == (False, True)
        standard = VmDefaults.standard()
        assert (standard.terminal, standard.files) == (True, True)

    async def test_the_portal_shows_and_saves_them(self, office):
        default = await office.default()
        assert (default['terminal'], default['files']) == (True, True)
        made = await office.profile(terminal=True, files=False)
        assert (made['terminal'], made['files']) == (True, False)
        changed = await office.change(made, terminal=False, files=True)
        assert (changed['terminal'], changed['files']) == (False, True)

    @pytest.mark.parametrize('bad', ['perhaps', 7, None, []])
    async def test_a_value_that_is_not_yes_or_no_is_refused(self, office, bad):
        response = await office.client.post(
            f'/portal/orgs/{office.acme.org_id}/vm-profiles',
            json={'name': 'Odd', **SMALL, 'terminal': bad},
            headers=office.acme.admin,
        )
        assert response.status_code == 422


class TestAPerson:
    async def test_the_default_profile_opens_both(self, office):
        _, ada = await office.acme.person('ada@acme.com')
        assert await office.workspace(ada) == ON

    async def test_their_groups_profile_decides_and_nobody_elses(self, office):
        legal, sales = await office.acme.group('Legal'), await office.acme.group('Sales')
        _, ada = await office.acme.person('ada@acme.com', legal)
        _, bob = await office.acme.person('bob@acme.com', sales)
        await office.assign('groups', legal, (await office.profile(files=False))['id'])

        assert await office.workspace(ada) == {'terminal': False, 'files': False}
        assert await office.workspace(bob) == ON

    async def test_somebody_in_no_organisation_gets_no_values(self, office, client, db):
        user = await create_user(db, email='alone@example.com')
        assert await office.workspace(auth_header(make_token(str(user.user_id)))) is None


class TestAnApp:
    async def test_the_default_profile_never_opens_the_terminal_for_an_app_or_its_spaces(self, office, qa):
        _, space = await qa.space('user-7')
        assert (await office.default())['terminal'] is True
        assert await office.workspace(qa.app) == NO_TERMINAL
        assert await office.workspace(space) == NO_TERMINAL

    async def test_a_profile_assigned_to_the_app_opens_it_for_the_app_and_its_spaces_only(self, office, qa):
        other = await QA(office.client, office.acme).open(in_group=False)
        _, space = await qa.space('user-7')
        await office.assign('apps', qa.app_id, (await office.profile(terminal=True))['id'])

        assert await office.workspace(qa.app) == ON
        assert await office.workspace(space) == ON
        assert await office.workspace(other.app) == NO_TERMINAL

        await office.assign('apps', qa.app_id, None)
        assert await office.workspace(qa.app) == NO_TERMINAL

    async def test_files_follow_whichever_profile_the_app_gets(self, office, qa):
        default = await office.default()
        await office.change(default, files=False)
        assert await office.workspace(qa.app) == {'terminal': False, 'files': False}
        await office.assign('apps', qa.app_id, (await office.profile())['id'])
        assert await office.workspace(qa.app) == NO_TERMINAL

    async def test_a_groups_profile_opens_it_for_the_groups_people_and_not_for_an_app_in_it(self, office):
        grouped = await QA(office.client, office.acme).open()
        app = (await office.client.get(f'/portal/apps/{grouped.app_id}', headers=office.acme.admin)).json()
        open_ = (await office.profile(terminal=True))['id']
        await office.assign('groups', app['group_id'], open_)
        await office.assign('apps', grouped.app_id, open_)
        _, ada = await office.acme.person('ada@acme.com', app['group_id'])

        assert await office.workspace(ada) == ON
        assert await office.workspace(grouped.app) == NO_TERMINAL

    async def test_what_the_app_reads_about_its_own_profile_says_the_same(self, office, qa):
        async def read() -> tuple[bool, bool]:
            answer = (await office.client.get(f'/apps/{qa.app_id}/vm-profile', headers=qa.app)).json()
            return answer['terminal'], answer['files']

        assert await read() == (False, True)
        await office.assign('apps', qa.app_id, (await office.profile(terminal=True, files=False))['id'])
        assert await read() == (True, False)


class TestAChangeReachesARunningVm:
    @pytest.mark.parametrize('field', ['terminal', 'files'])
    async def test_a_vm_holding_the_old_answer_gets_a_new_one(self, office, qa, field):
        profile = await office.profile(terminal=True)
        legal = await office.acme.group('Legal')
        await office.assign('groups', legal, profile['id'])
        await office.assign('apps', qa.app_id, profile['id'])
        _, ada = await office.acme.person('ada@acme.com', legal)
        for vm in (ada, qa.app):
            held = (await office.poll(vm)).headers['ETag']
            assert (await office.poll(vm, held)).status_code == 304

            await office.change(profile, **{field: False})
            answer = await office.poll(vm, held)

            assert answer.status_code == 200, 'a running VM would never learn of the change'
            assert (await office.workspace(vm))[field] is False
            await office.change(profile)

    async def test_no_version_moves_so_no_vm_is_provisioned_again_and_no_layer_is_rebuilt(self, office, qa):
        gateway = await platform(office.client)
        profile = await office.profile(terminal=True)
        await office.assign('apps', qa.app_id, profile['id'])
        before = await _served(office.client, gateway, 'app', qa.app_id)
        await office.change(profile, terminal=False, files=False)
        after = await _served(office.client, gateway, 'app', qa.app_id)

        assert after['profile_version'] == before['profile_version']
        assert after['profile'] == before['profile']
        assert not {'terminal', 'files'} & set(after['profile']), 'Fleet has no use for either'

    @pytest.mark.parametrize('terminal', [True, False])
    @pytest.mark.parametrize('files', [True, False])
    def test_neither_value_is_ever_in_a_profiles_version(self, terminal, files):
        plain = VmProfileSettings(name='P')
        changed = plain.model_copy(update={'terminal': terminal, 'files': files})
        assert ProfileVersion.of('id', changed) == ProfileVersion.of('id', plain)
        assert ProfileVersion.packages(changed) == ProfileVersion.packages(plain)


class TestAnAppAsksForTheTerminal:
    async def _ask(self, office: Office, qa: QA, body: dict) -> dict:
        asked = await office.client.put(f'/apps/{qa.app_id}/vm-profile-request', json=body, headers=qa.app)
        assert asked.status_code == 201, asked.text
        listed = await office.client.get(
            f'/portal/orgs/{office.acme.org_id}/vm-profile-requests', headers=office.acme.admin
        )
        return next(r for r in listed.json()['requests'] if r['state'] == 'pending')

    async def _approve(self, office: Office, request: dict) -> str:
        approved = await office.client.post(
            f'/portal/orgs/{office.acme.org_id}/vm-profile-requests/{request["id"]}/approve',
            json={'version': request['version']},
            headers=office.acme.admin,
        )
        assert approved.status_code == 200, approved.text
        return str(approved.json()['profile_id'])

    async def test_it_has_it_only_once_an_admin_approves_and_both_steps_are_audited(self, office, qa):
        request = await self._ask(office, qa, {**SMALL, 'terminal': True})
        assert request['requested']['terminal'] is True
        assert await office.workspace(qa.app) == NO_TERMINAL

        await self._approve(office, request)

        assert await office.workspace(qa.app) == ON
        recorded = [row['detail'] for row in audit_rows() if 'terminal' in (row['detail'] or {})]
        assert len(recorded) == 2 and all(detail['terminal'] is True for detail in recorded)

    async def test_an_approval_keeps_the_files_an_admin_turned_off(self, office, qa):
        profile_id = await self._approve(office, await self._ask(office, qa, SMALL))
        profile = next(
            p
            for p in (
                await office.client.get(f'/portal/orgs/{office.acme.org_id}/vm-profiles', headers=office.acme.admin)
            ).json()['profiles']
            if p['id'] == profile_id
        )
        await office.change(profile, files=False)

        again = await self._approve(office, await self._ask(office, qa, {**SMALL, 'memory_mib': 4096}))

        assert again == profile_id
        assert await office.workspace(qa.app) == {'terminal': False, 'files': False}

    def test_a_request_decided_before_the_terminal_existed_stays_decided_and_asking_for_it_is_new(self):
        asked = VmProfileRequestSettings(**SMALL)
        before = asked.model_dump(mode='json')
        assert before.pop('terminal') is False
        assert VmProfileRequestRecords.version_of(asked) == ProfileVersion.digest({'requested': before})
        wants = asked.model_copy(update={'terminal': True})
        assert VmProfileRequestRecords.version_of(wants) != VmProfileRequestRecords.version_of(asked)


async def test_the_save_is_audited_with_both(office):
    made = await office.profile(terminal=True, files=False)
    [row] = [row for row in audit_rows(target_id=made['id']) if row['method'] == 'POST']
    assert (row['detail']['terminal'], row['detail']['files']) == (True, False)


def _url(database: str) -> str:
    base, _, _ = TEST_DB_URL_SYNC.rpartition('/')
    return f'{base}/{database}'


@pytest.fixture(scope='module')
def tenant():
    """A tenant database of this module's own, built from `alembic_tenant/` alone."""
    admin = create_engine(_url('postgres'), isolation_level='AUTOCOMMIT')
    try:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS {_SCRATCH}'))
            conn.execute(text(f'CREATE DATABASE {_SCRATCH}'))
    except Exception as exc:  # pragma: no cover - environment dependent
        admin.dispose()
        pytest.skip(f'cannot create a scratch database here: {type(exc).__name__}: {exc}')
    cfg = Config()
    cfg.set_main_option('script_location', 'alembic_tenant')
    cfg.set_main_option('sqlalchemy.url', _url(_SCRATCH))
    engine = create_engine(_url(_SCRATCH))
    try:
        yield cfg, engine
    finally:
        engine.dispose()
        with admin.connect() as conn:
            conn.execute(
                text(
                    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity '
                    f"WHERE datname = '{_SCRATCH}' AND pid <> pg_backend_pid()"
                )
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS {_SCRATCH}'))
        admin.dispose()


def _columns(engine: Engine) -> set[str]:
    with engine.connect() as conn:
        found = conn.execute(
            text("SELECT column_name FROM information_schema.columns WHERE table_name = 'vm_profiles'")
        )
        return set(found.scalars())


class TestTheMigration:
    def test_t0060_keeps_the_terminal_for_people_and_files_for_everybody_and_rolls_back(self, tenant):
        cfg, engine = tenant
        command.upgrade(cfg, 't0059_docker')
        with engine.begin() as conn:
            for id_, is_default in (('p-default', True), ('p-group', False), ('p-app', False), ('p-unused', False)):
                conn.execute(
                    text(
                        'INSERT INTO vm_profiles (id, name, is_default, memory_mib, vcpus, packages) '
                        "VALUES (:id, :id, :is_default, 2048, 1, '{}')"
                    ),
                    {'id': id_, 'is_default': is_default},
                )
            conn.execute(
                text(
                    "INSERT INTO org_groups (id, org_id, name, vm_profile_id) VALUES ('g-1', 'o-1', 'Legal', 'p-group')"
                )
            )

        command.upgrade(cfg, 't0060_terminal_files')
        with engine.connect() as conn:
            kept = {
                row.id: (row.terminal, row.files)
                for row in conn.execute(text('SELECT id, terminal, files FROM vm_profiles'))
            }
        command.downgrade(cfg, 't0059_docker')
        rolled_back = _columns(engine)
        command.upgrade(cfg, 'head')

        assert kept == {
            'p-default': (True, True),
            'p-group': (True, True),
            'p-app': (False, True),
            'p-unused': (False, True),
        }
        assert not {'terminal', 'files'} & rolled_back
        assert {'terminal', 'files'} <= _columns(engine)
