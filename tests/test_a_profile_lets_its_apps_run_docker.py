"""Docker is root inside a VM, so an app's and a space's VM run it only when their profile says `docker`.

A person's VM runs it whatever the profile says. The producers feed carries the decision, resolved for the
producer, to Fleet, which keeps the daemon down where it is off (Fleet 0.2.1, capability `docker_flag`). Adding
the field moves no profile's version, and t0059 keeps it on for a profile whose setup script already sets Docker up.
"""

from __future__ import annotations

from alembic.config import Config
import pytest
from sqlalchemy import create_engine, Engine, text

from alembic import command

from app.api.base_v1.schema.vm_profiles import VmProfileSettings
from app.services.cloud.vm_profile_versions import ProfileVersion
from app.services.cloud.vm_profiles import VmProfiles
from tests.cloud_world import CloudOrg, platform
from tests.conftest import audit_rows, TEST_DB_URL_SYNC
from tests.test_vm_profiles import _served

pytestmark = pytest.mark.anyio

_SCRATCH = 'igni_test_t0059_docker'


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


async def _create(client, acme: CloudOrg, body: dict) -> dict:
    response = await client.post(f'/portal/orgs/{acme.org_id}/vm-profiles', json=body, headers=acme.admin)
    assert response.status_code == 201, response.text
    return response.json()


async def _assign_app(client, acme: CloudOrg, app_id: str, profile_id: str) -> None:
    response = await client.put(
        f'/portal/orgs/{acme.org_id}/apps/{app_id}/vm-profile', json={'profile_id': profile_id}, headers=acme.admin
    )
    assert response.status_code == 204, response.text


class TestTheRule:
    @pytest.mark.parametrize(
        ('kind', 'docker', 'runs'),
        [
            ('person', False, True),
            ('person', True, True),
            ('app', False, False),
            ('app', True, True),
            ('space', False, False),
            ('space', True, True),
        ],
    )
    def test_a_person_always_and_an_app_or_space_only_when_the_profile_says(self, kind, docker, runs):
        assert VmProfiles.docker_for(kind, VmProfileSettings(name='P', docker=docker)) is runs

    def test_a_profile_starts_off(self):
        assert VmProfileSettings(name='Standard').docker is False

    def test_off_leaves_every_existing_version_as_it_was_and_on_is_a_new_one(self):
        off = VmProfileSettings(name='Standard')
        values = off.model_dump(mode='json')
        for field in ('docker', *ProfileVersion.ENFORCED_IN_THE_VM):
            values.pop(field)
        for field, then in ProfileVersion.LATER_FIELDS.items():
            if field in values and values[field] in then:
                values.pop(field)
        assert ProfileVersion.of('id', off) == ProfileVersion.digest({'id': 'id', **values})
        assert ProfileVersion.of('id', off.model_copy(update={'docker': True})) != ProfileVersion.of('id', off)


class TestTheFeed:
    async def test_an_app_gets_no_docker_by_default_and_a_person_does(self, client, acme):
        app = await acme.app()
        person, _ = await acme.person('ada@acme.com')
        gateway = await platform(client)

        its = (await _served(client, gateway, 'app', app.client_id))['profile']
        hers = (await _served(client, gateway, 'person', person))['profile']

        assert its['docker'] is False
        assert hers['docker'] is True

    async def test_an_admin_turns_it_on_for_an_apps_profile_and_off_again(self, client, acme):
        app = await acme.app()
        gateway = await platform(client)
        made = await _create(client, acme, {'name': 'Builds', 'memory_mib': 2048, 'vcpus': 1, 'docker': True})
        await _assign_app(client, acme, app.client_id, made['id'])

        on = await _served(client, gateway, 'app', app.client_id)
        replaced = await client.put(
            f'/portal/orgs/{acme.org_id}/vm-profiles/{made["id"]}',
            json={'name': 'Builds', 'memory_mib': 2048, 'vcpus': 1, 'docker': False},
            headers=acme.admin,
        )
        assert replaced.status_code == 200, replaced.text
        off = await _served(client, gateway, 'app', app.client_id)

        assert made['docker'] is True
        assert on['profile']['docker'] is True
        assert off['profile']['docker'] is False
        assert on['profile_version'] != off['profile_version']

    async def test_a_person_on_a_profile_with_it_off_still_gets_it(self, client, acme):
        made = await _create(client, acme, {'name': 'Plain', 'memory_mib': 2048, 'vcpus': 1})
        legal = await acme.group('Legal')
        ada, _ = await acme.person('ada@acme.com', legal)
        response = await client.put(
            f'/portal/orgs/{acme.org_id}/groups/{legal}/vm-profile',
            json={'profile_id': made['id']},
            headers=acme.admin,
        )
        assert response.status_code == 204, response.text

        hers = (await _served(client, await platform(client), 'person', ada))['profile']

        assert hers['profile_name'] == 'Plain' and hers['docker'] is True

    async def test_the_save_is_audited_with_the_grant(self, client, acme):
        made = await _create(client, acme, {'name': 'Builds', 'memory_mib': 2048, 'vcpus': 1, 'docker': True})

        rows = [row for row in audit_rows(target_id=made['id']) if row['method'] == 'POST']
        assert rows and rows[0]['detail']['docker'] is True

    async def test_an_app_asking_again_keeps_the_docker_an_admin_gave_its_profile(self, client, acme):
        app = await acme.app('Web researcher')
        token = await acme.app_token(app)
        requests = f'/portal/orgs/{acme.org_id}/vm-profile-requests'

        async def ask_and_approve(body: dict) -> str:
            asked = await client.put(f'/apps/{app.client_id}/vm-profile-request', json=body, headers=token)
            assert asked.status_code == 201, asked.text
            listed = [
                r
                for r in (await client.get(requests, headers=acme.admin)).json()['requests']
                if r['state'] == 'pending'
            ]
            approved = await client.post(
                f'{requests}/{listed[0]["id"]}/approve', json={'version': listed[0]['version']}, headers=acme.admin
            )
            assert approved.status_code == 200, approved.text
            return str(approved.json()['profile_id'])

        profile_id = await ask_and_approve({'memory_mib': 2048, 'vcpus': 1})
        profile = (await client.get(f'/portal/orgs/{acme.org_id}/vm-profiles/{profile_id}', headers=acme.admin)).json()
        kept = {k: profile[k] for k in ('name', 'memory_mib', 'vcpus', 'normal_memory_mib')}
        turned_on = await client.put(
            f'/portal/orgs/{acme.org_id}/vm-profiles/{profile_id}', json={**kept, 'docker': True}, headers=acme.admin
        )
        assert turned_on.status_code == 200, turned_on.text
        again = await ask_and_approve({'memory_mib': 4096, 'vcpus': 2})

        its = (await _served(client, await platform(client), 'app', app.client_id))['profile']
        assert again == profile_id
        assert its['memory_mib'] == 4096
        assert its['docker'] is True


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


def _docker(engine: Engine) -> dict[str, bool]:
    with engine.connect() as conn:
        return {row.id: row.docker for row in conn.execute(text('SELECT id, docker FROM vm_profiles'))}


class TestTheMigration:
    def test_t0059_keeps_docker_on_only_where_a_setup_script_sets_it_up_and_rolls_back(self, tenant):
        cfg, engine = tenant
        command.upgrade(cfg, 't0058_user_modes')
        with engine.begin() as conn:
            for id_, script in (
                ('p-plain', None),
                ('p-shell', 'apt-get install -y jq'),
                ('p-stack', 'docker compose pull'),
            ):
                conn.execute(
                    text(
                        'INSERT INTO vm_profiles (id, name, is_default, memory_mib, vcpus, packages, setup_script) '
                        "VALUES (:id, :id, false, 2048, 1, '{}', :script)"
                    ),
                    {'id': id_, 'script': script},
                )

        command.upgrade(cfg, 't0059_docker')
        kept = _docker(engine)
        command.downgrade(cfg, 't0058_user_modes')
        with engine.connect() as conn:
            rolled_back = set(
                conn.execute(
                    text("SELECT column_name FROM information_schema.columns WHERE table_name = 'vm_profiles'")
                ).scalars()
            )
        command.upgrade(cfg, 'head')

        assert kept == {'p-plain': False, 'p-shell': False, 'p-stack': True}
        assert 'docker' not in rolled_back
