"""`PUT /v1/me/secrets/uses`: igni in a cloud VM reports the scheduled tasks and workflows that limit their runs to
named secrets, and the portal shows each beside the secrets it names — for the scopes that VM gets secrets from.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.services.cloud.named_secrets import NamedSecrets
from tests.conftest import auth_header
from tests.test_a_cloud_vm_reads_the_merged_secrets_of_its_scopes import vm_session, World

pytestmark = pytest.mark.anyio

_USES = '/me/secrets/uses'


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def world(client) -> World:
    from tests.cloud_world import CloudOrg

    return World(client, await CloudOrg(client).create())


def _report(*uses: tuple[str, str, list[str]]) -> dict:
    return {'uses': [{'kind': kind, 'name': name, 'secrets': secrets} for kind, name, secrets in uses]}


async def _used_by(client, path: str, headers: dict[str, str]) -> dict[str, list[tuple[str, str, str, str]]]:
    response = await client.get(path, headers=headers)
    assert response.status_code == 200, response.text
    return {
        s['name']: [
            (u['use_kind'], u['use_name'], u['producer_kind'], u['producer_name']) for u in s.get('used_by', [])
        ]
        for s in response.json()['secrets']
    }


class TestAPersonsVm:
    async def test_its_jobs_show_beside_the_persons_secrets(self, client, world):
        ada, _ = await world.acme.person('ada@acme.com')
        await world.set(f'/portal/members/{ada}', {'CRM_TOKEN': 'x', 'UNUSED': 'y'})
        session = vm_session(ada, world.acme.org_id)

        sent = await client.put(
            _USES,
            json=_report(
                ('scheduled_task', 'Nightly sync', ['CRM_TOKEN']), ('workflow', 'weekly-report', ['CRM_TOKEN'])
            ),
            headers=session,
        )

        assert sent.status_code == 200, sent.text
        assert sent.json() == {'stored': 2}
        assert await _used_by(client, f'/portal/members/{ada}/secrets', world.acme.admin) == {
            'CRM_TOKEN': [
                ('scheduled_task', 'Nightly sync', 'person', 'ada@acme.com'),
                ('workflow', 'weekly-report', 'person', 'ada@acme.com'),
            ],
            'UNUSED': [],
        }

    async def test_a_report_replaces_the_last(self, client, world):
        ada, _ = await world.acme.person('ada@acme.com')
        await world.set(f'/portal/members/{ada}', {'CRM_TOKEN': 'x'})
        session = vm_session(ada, world.acme.org_id)
        await client.put(_USES, json=_report(('scheduled_task', 'Old', ['CRM_TOKEN'])), headers=session)

        await client.put(_USES, json=_report(), headers=session)

        assert await _used_by(client, f'/portal/members/{ada}/secrets', world.acme.admin) == {'CRM_TOKEN': []}

    async def test_another_persons_jobs_are_not_shown_on_their_secrets(self, client, world):
        ada, _ = await world.acme.person('ada@acme.com')
        max_id, _ = await world.acme.person('max@acme.com')
        await world.set(f'/portal/members/{ada}', {'CRM_TOKEN': 'x'})
        await client.put(
            _USES, json=_report(('workflow', 'his', ['CRM_TOKEN'])), headers=vm_session(max_id, world.acme.org_id)
        )

        assert await _used_by(client, f'/portal/members/{ada}/secrets', world.acme.admin) == {'CRM_TOKEN': []}

    async def test_a_session_outside_a_cloud_vm_may_not_report(self, client, world):
        _, desktop = await world.acme.person('ada@acme.com')

        response = await client.put(_USES, json=_report(('workflow', 'w', ['X'])), headers=desktop)

        assert response.status_code == 403, response.text

    async def test_a_person_who_leaves_takes_their_jobs_with_them(self, client, world):
        ada, _ = await world.acme.person('ada@acme.com')
        group_id = await world.acme.group('Sales')
        await client.post(f'/portal/groups/{group_id}/members', json={'user_id': ada}, headers=world.acme.admin)
        await world.set(world.group_base(group_id), {'SHARED': 'x'})
        await client.put(_USES, json=_report(('workflow', 'w', ['SHARED'])), headers=vm_session(ada, world.acme.org_id))

        await NamedSecrets().forget_person(world.acme.org_id, ada)

        assert await _used_by(client, f'/portal/groups/{group_id}/secrets', world.acme.admin) == {'SHARED': []}

    @pytest.mark.parametrize(
        'body',
        [
            {'uses': [{'kind': 'workflow', 'name': 'w', 'secrets': ['lower_case']}]},
            {'uses': [{'kind': 'cron', 'name': 'w', 'secrets': ['X']}]},
            {'uses': [{'kind': 'workflow', 'name': '', 'secrets': ['X']}]},
            {'uses': [{'kind': 'workflow', 'name': 'w', 'secrets': ['X'] * 101}]},
        ],
    )
    async def test_a_malformed_report_is_refused(self, client, world, body):
        ada, _ = await world.acme.person('ada@acme.com')

        response = await client.put(_USES, json=body, headers=vm_session(ada, world.acme.org_id))

        assert response.status_code == 422, response.text


class TestAnAppsVm:
    async def test_an_apps_and_its_spaces_jobs_show_on_the_apps_secrets(self, client, world):
        app = await world.acme.app('Tutor')
        app_headers = await world.acme.app_token(app)
        _, space = await world.space(app.client_id, app_headers, 'cust-1')
        await world.set(world.app_base(app.client_id), {'API_KEY': 'x'})

        await client.put(_USES, json=_report(('scheduled_task', 'Digest', ['API_KEY'])), headers=app_headers)
        await client.put(_USES, json=_report(('workflow', 'onboard', ['API_KEY'])), headers=space)

        assert await _used_by(client, world.app_base(app.client_id) + '/secrets', world.acme.admin) == {
            'API_KEY': [
                ('scheduled_task', 'Digest', 'app', 'Tutor'),
                ('workflow', 'onboard', 'space', 'cust-1'),
            ]
        }

    async def test_a_groups_secret_lists_only_the_jobs_of_its_members(self, client, world):
        group_id = await world.acme.group('Bots')
        inside, outside = await world.acme.app('Inside'), await world.acme.app('Outside')
        await world.put_in_group(inside.client_id, group_id)
        await world.set(world.group_base(group_id), {'SHARED': 'x'})
        for app in (inside, outside):
            await client.put(
                _USES, json=_report(('workflow', app.name, ['SHARED'])), headers=await world.acme.app_token(app)
            )

        assert await _used_by(client, world.group_base(group_id) + '/secrets', world.acme.admin) == {
            'SHARED': [('workflow', 'Inside', 'app', 'Inside')]
        }

    async def test_a_profiles_secret_lists_the_jobs_on_that_profile(self, client, world):
        profile_id = await world.profile('Heavy')
        on, off = await world.acme.app('On'), await world.acme.app('Off')
        await world.give_app(on.client_id, profile_id)
        await world.set(world.profile_base(profile_id), {'GPU_TOKEN': 'x'})
        for app in (on, off):
            await client.put(
                _USES, json=_report(('workflow', app.name, ['GPU_TOKEN'])), headers=await world.acme.app_token(app)
            )

        assert await _used_by(client, world.profile_base(profile_id) + '/secrets', world.acme.admin) == {
            'GPU_TOKEN': [('workflow', 'On', 'app', 'On')]
        }

    async def test_a_discarded_app_takes_its_jobs_with_it(self, client, world):
        app = await world.acme.app('Tutor')
        profile_id = await world.default_profile()
        await world.set(world.profile_base(profile_id), {'SHARED': 'x'})
        await client.put(_USES, json=_report(('workflow', 'w', ['SHARED'])), headers=await world.acme.app_token(app))

        await client.delete(world.app_base(app.client_id), headers=world.acme.admin)

        assert await _used_by(client, world.profile_base(profile_id) + '/secrets', world.acme.admin) == {'SHARED': []}


async def test_it_needs_a_producer(client):
    assert (await client.put(_USES, json=_report())).status_code == 401
    assert (await client.put(_USES, json=_report(), headers=auth_header('nonsense'))).status_code == 401
