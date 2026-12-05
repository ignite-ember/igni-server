"""`GET /v1/me/secrets`: the named secrets igni in a cloud VM puts in its agents' shell environment.

The one answer that carries values. Each caller gets its scopes' secrets
merged, a later scope's value replacing an earlier one's of the same name:
VM profile, then group, then app, then space. A space gets its app's
profile, its app's group, its app and itself; an app its profile, its
group and itself; a person only from their cloud VM's session, their
profile and their group. A person's session on their own computer gets
nothing. Every read is audited: the producer and the names it got, never
a value.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.services.auth.jwt_service import JWTService
from tests.cloud_world import CloudOrg, platform
from tests.conftest import audit_rows, auth_header

pytestmark = pytest.mark.anyio

EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
ACCESS = 'urn:ietf:params:oauth:token-type:access_token'


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


class World:
    """An organisation whose admin sets secrets everywhere."""

    def __init__(self, client, acme: CloudOrg) -> None:
        self.client = client
        self.acme = acme

    async def profile(self, name: str) -> str:
        response = await self.client.post(
            f'/portal/orgs/{self.acme.org_id}/vm-profiles',
            json={'name': name, 'memory_mib': 2048, 'vcpus': 1, 'idle_before_pause_s': 600},
            headers=self.acme.admin,
        )
        assert response.status_code == 201, response.text
        return str(response.json()['id'])

    async def default_profile(self) -> str:
        response = await self.client.get(f'/portal/orgs/{self.acme.org_id}/vm-profiles', headers=self.acme.admin)
        return str(response.json()['default_profile_id'])

    async def give_group(self, group_id: str, profile_id: str) -> None:
        response = await self.client.put(
            f'/portal/orgs/{self.acme.org_id}/groups/{group_id}/vm-profile',
            json={'profile_id': profile_id},
            headers=self.acme.admin,
        )
        assert response.status_code == 204, response.text

    async def give_app(self, app_id: str, profile_id: str) -> None:
        response = await self.client.put(
            f'/portal/orgs/{self.acme.org_id}/apps/{app_id}/vm-profile',
            json={'profile_id': profile_id},
            headers=self.acme.admin,
        )
        assert response.status_code == 204, response.text

    async def put_in_group(self, app_id: str, group_id: str) -> None:
        response = await self.client.patch(
            f'/portal/apps/{app_id}', json={'group_id': group_id}, headers=self.acme.admin
        )
        assert response.status_code == 200, response.text

    async def set(self, base: str, values: dict[str, str], headers: dict[str, str] | None = None) -> None:
        for name, value in values.items():
            response = await self.client.put(
                f'{base}/secrets/{name}', json={'value': value}, headers=headers or self.acme.admin
            )
            assert response.status_code in (200, 201), response.text

    def group_base(self, group_id: str) -> str:
        return f'/portal/groups/{group_id}'

    def app_base(self, app_id: str) -> str:
        return f'/portal/apps/{app_id}'

    def profile_base(self, profile_id: str) -> str:
        return f'/portal/orgs/{self.acme.org_id}/vm-profiles/{profile_id}'

    async def space(self, app_id: str, app: dict[str, str], external_id: str) -> tuple[str, dict[str, str]]:
        declared = await self.client.put(f'/apps/{app_id}/spaces/{external_id}', headers=app)
        assert declared.status_code in (200, 201), declared.text
        space_id = str(declared.json()['space_id'])
        exchanged = await self.client.post(
            '/oauth/token',
            data={
                'grant_type': EXCHANGE,
                'subject_token': app['Authorization'].removeprefix('Bearer '),
                'subject_token_type': ACCESS,
                'space': space_id,
            },
        )
        assert exchanged.status_code == 200, exchanged.text
        return space_id, auth_header(exchanged.json()['access_token'])

    async def secrets(self, headers: dict[str, str]) -> dict[str, str]:
        response = await self.client.get('/me/secrets', headers=headers)
        assert response.status_code == 200, response.text
        listed = response.json()['secrets']
        assert [s['name'] for s in listed] == sorted(s['name'] for s in listed)
        return {s['name']: s['value'] for s in listed}


@pytest.fixture
async def world(client) -> World:
    return World(client, await CloudOrg(client).create())


def vm_session(user_id: str, org_id: str) -> dict[str, str]:
    """The session a person's cloud VM buys with its credential: it carries `inc`."""
    return auth_header(JWTService().create_token(user_id, org_id=org_id, incarnation='membership-1'))


class TestASpace:
    async def test_profile_then_group_then_app_then_space(self, client, world):
        group_id = await world.acme.group('Customers')
        profile_id = await world.profile('Group profile')
        await world.give_group(group_id, profile_id)
        app = await world.acme.app('Tutor')
        await world.put_in_group(app.client_id, group_id)
        app_headers = await world.acme.app_token(app)
        space_id, space = await world.space(app.client_id, app_headers, 'cust-1')

        await world.set(
            world.profile_base(profile_id), {'ONLY_PROFILE': 'p', 'ALL': 'p', 'GROUP_WINS': 'p', 'APP_WINS': 'p'}
        )
        await world.set(world.group_base(group_id), {'ONLY_GROUP': 'g', 'ALL': 'g', 'GROUP_WINS': 'g', 'APP_WINS': 'g'})
        await world.set(world.app_base(app.client_id), {'ONLY_APP': 'a', 'ALL': 'a', 'APP_WINS': 'a'})
        await world.set(f'/apps/{app.client_id}/spaces/cust-1', {'ONLY_SPACE': 's', 'ALL': 's'}, app_headers)

        assert await world.secrets(space) == {
            'ALL': 's',
            'APP_WINS': 'a',
            'GROUP_WINS': 'g',
            'ONLY_APP': 'a',
            'ONLY_GROUP': 'g',
            'ONLY_PROFILE': 'p',
            'ONLY_SPACE': 's',
        }
        assert space_id

    async def test_not_another_spaces_nor_another_apps(self, client, world):
        app = await world.acme.app('Tutor')
        other = await world.acme.app('Other')
        app_headers = await world.acme.app_token(app)
        _, first = await world.space(app.client_id, app_headers, 'cust-1')
        await world.space(app.client_id, app_headers, 'cust-2')

        await world.set(f'/apps/{app.client_id}/spaces/cust-2', {'SECOND': 'x'}, app_headers)
        await world.set(world.app_base(other.client_id), {'OTHER': 'x'})

        assert await world.secrets(first) == {}

    async def test_an_app_in_no_group_gives_its_own_profile_and_itself(self, client, world):
        profile_id = await world.profile('App profile')
        app = await world.acme.app('Tutor')
        await world.give_app(app.client_id, profile_id)
        app_headers = await world.acme.app_token(app)
        _, space = await world.space(app.client_id, app_headers, 'cust-1')

        await world.set(world.profile_base(profile_id), {'FROM_PROFILE': 'p', 'KEY': 'p'})
        await world.set(world.app_base(app.client_id), {'KEY': 'a'})

        assert await world.secrets(space) == {'FROM_PROFILE': 'p', 'KEY': 'a'}


class TestAnApp:
    async def test_its_profile_then_itself(self, client, world):
        profile_id = await world.profile('App profile')
        app = await world.acme.app('Tutor')
        await world.give_app(app.client_id, profile_id)

        await world.set(world.profile_base(profile_id), {'FROM_PROFILE': 'p', 'KEY': 'p'})
        await world.set(world.app_base(app.client_id), {'KEY': 'a', 'FROM_APP': 'a'})

        assert await world.secrets(await world.acme.app_token(app)) == {
            'FROM_APP': 'a',
            'FROM_PROFILE': 'p',
            'KEY': 'a',
        }

    async def test_in_a_group_the_groups_profile_and_the_group_come_first(self, client, world):
        own, groups = await world.profile('Own'), await world.profile('Groups')
        group_id = await world.acme.group('Bots')
        await world.give_group(group_id, groups)
        app = await world.acme.app('Tutor')
        await world.give_app(app.client_id, own)
        await world.put_in_group(app.client_id, group_id)

        await world.set(world.profile_base(own), {'OWN_PROFILE': 'o'})
        await world.set(world.profile_base(groups), {'GROUPS_PROFILE': 'gp', 'KEY': 'gp'})
        await world.set(world.group_base(group_id), {'KEY': 'g'})
        await world.set(world.app_base(app.client_id), {'APP': 'a'})

        assert await world.secrets(await world.acme.app_token(app)) == {'APP': 'a', 'GROUPS_PROFILE': 'gp', 'KEY': 'g'}

    async def test_with_no_profile_the_default_profiles(self, client, world):
        app = await world.acme.app('Tutor')
        default = await world.default_profile()
        named = await world.profile('Not given')

        await world.set(world.profile_base(default), {'DEFAULT': 'd'})
        await world.set(world.profile_base(named), {'NAMED': 'n'})

        assert await world.secrets(await world.acme.app_token(app)) == {'DEFAULT': 'd'}

    async def test_not_another_apps_nor_a_group_it_is_not_in(self, client, world):
        app = await world.acme.app('Tutor')
        other = await world.acme.app('Other')
        group_id = await world.acme.group('Elsewhere')

        await world.set(world.app_base(other.client_id), {'OTHER': 'x'})
        await world.set(world.group_base(group_id), {'GROUP': 'x'})

        assert await world.secrets(await world.acme.app_token(app)) == {}


class TestAPerson:
    async def test_in_their_cloud_vm_their_groups_profile_then_their_group(self, client, world):
        group_id = await world.acme.group('Engineering')
        profile_id = await world.profile('Engineers')
        await world.give_group(group_id, profile_id)
        ada, _ = await world.acme.person('ada@acme.com', group_id=group_id)
        other_group = await world.acme.group('Sales')

        await world.set(world.profile_base(profile_id), {'FROM_PROFILE': 'p', 'KEY': 'p'})
        await world.set(world.group_base(group_id), {'KEY': 'g', 'FROM_GROUP': 'g'})
        await world.set(world.group_base(other_group), {'SALES': 's'})

        assert await world.secrets(vm_session(ada, world.acme.org_id)) == {
            'FROM_GROUP': 'g',
            'FROM_PROFILE': 'p',
            'KEY': 'g',
        }

    async def test_a_group_with_no_profile_gives_the_default_profiles(self, client, world):
        group_id = await world.acme.group('Engineering')
        ada, _ = await world.acme.person('ada@acme.com', group_id=group_id)

        await world.set(world.profile_base(await world.default_profile()), {'DEFAULT': 'd'})
        await world.set(world.group_base(group_id), {'GROUP': 'g'})

        assert await world.secrets(vm_session(ada, world.acme.org_id)) == {'DEFAULT': 'd', 'GROUP': 'g'}

    async def test_on_their_own_computer_nothing(self, client, world):
        group_id = await world.acme.group('Engineering')
        _, laptop = await world.acme.person('ada@acme.com', group_id=group_id)

        await world.set(world.profile_base(await world.default_profile()), {'DEFAULT': 'd'})
        await world.set(world.group_base(group_id), {'GROUP': 'g'})

        response = await client.get('/me/secrets', headers=laptop)
        assert (response.status_code, response.json()) == (200, {'secrets': []})
        assert (await client.get('/me/secrets', headers=world.acme.admin)).json() == {'secrets': []}


class TestTheAnswer:
    async def test_it_is_never_cached(self, client, world):
        app = await world.acme.app('Tutor')
        await world.set(world.app_base(app.client_id), {'KEY': 'v'})

        response = await client.get('/me/secrets', headers=await world.acme.app_token(app))

        assert 'no-store' in response.headers['cache-control']

    async def test_values_up_to_the_limit_come_back_whole(self, client, world):
        app = await world.acme.app('Tutor')
        big = 'é' * (16 * 1024)
        await world.set(world.app_base(app.client_id), {'BIG': big, 'LINES': 'a\nb\n'})

        assert await world.secrets(await world.acme.app_token(app)) == {'BIG': big, 'LINES': 'a\nb\n'}

    async def test_a_removed_secret_is_gone_at_once(self, client, world):
        app = await world.acme.app('Tutor')
        headers = await world.acme.app_token(app)
        await world.set(world.app_base(app.client_id), {'KEY': 'v'})
        await client.delete(f'{world.app_base(app.client_id)}/secrets/KEY', headers=world.acme.admin)

        assert await world.secrets(headers) == {}

    async def test_signed_out_and_the_gateway_are_refused(self, client, world):
        assert (await client.get('/me/secrets')).status_code == 401
        assert (await client.get('/me/secrets', headers=await platform(client))).status_code == 401


def _reads() -> list[dict]:
    """The audit rows of `GET /v1/me/secrets`, oldest first."""
    return [r for r in reversed(audit_rows(method='GET')) if r['route'].endswith('/me/secrets')]


class TestEachReadIsAudited:
    async def test_a_spaces_read_names_the_space_and_the_names_it_got(self, client, world):
        app = await world.acme.app('Tutor')
        app_headers = await world.acme.app_token(app)
        space_id, space = await world.space(app.client_id, app_headers, 'cust-1')
        await world.set(world.app_base(app.client_id), {'APP_KEY': 'app-value-never-audited'})
        await world.set(f'/apps/{app.client_id}/spaces/cust-1', {'SPACE_KEY': 'space-value-never-audited'}, app_headers)

        await world.secrets(space)

        assert [(r['target_type'], r['target_id'], r['detail']) for r in _reads()] == [
            ('space', space_id, {'producer': 'space', 'producer_id': space_id, 'names': ['APP_KEY', 'SPACE_KEY']})
        ]
        assert not any('never-audited' in str(value) for row in audit_rows() for value in row.values())

    async def test_an_apps_read_and_a_persons_from_their_vm(self, client, world):
        group_id = await world.acme.group('Engineering')
        ada, _ = await world.acme.person('ada@acme.com', group_id=group_id)
        app = await world.acme.app('Tutor')
        await world.set(world.group_base(group_id), {'GROUP': 'g'})
        await world.set(world.app_base(app.client_id), {'APP': 'a'})

        await world.secrets(await world.acme.app_token(app))
        await world.secrets(vm_session(ada, world.acme.org_id))

        assert [(r['target_type'], r['target_id'], r['detail']) for r in _reads()] == [
            ('app', app.client_id, {'producer': 'app', 'producer_id': app.client_id, 'names': ['APP']}),
            ('user', ada, {'producer': 'person', 'producer_id': ada, 'names': ['GROUP']}),
        ]

    async def test_every_read_is_its_own_row(self, client, world):
        app = await world.acme.app('Tutor')
        headers = await world.acme.app_token(app)

        await world.secrets(headers)
        await world.secrets(headers)

        assert [r['detail']['names'] for r in _reads()] == [[], []]
