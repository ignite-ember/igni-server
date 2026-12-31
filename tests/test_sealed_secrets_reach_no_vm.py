"""Sealed secrets: a service may use one in a function; no VM gets it and nobody can read it back.

Each level may hold them beside normal ones, a name one kind per level. The
nearest level's secret of a name counts, whichever kind it is, so a VM never
falls back to a normal one that a sealed one replaces. An admin may lock a
name against the levels below, and let a group or VM profile take sealed
secrets only (`docs/service-identity.md` §17.5).
"""

from __future__ import annotations

import json
import logging

from cryptography.fernet import Fernet
import pytest
from sqlalchemy import func, select, text

from app.config import settings
from app.db.sql.models.named_secret import NamedSecret
from app.db.sql.models.sealed_secret import SealedOnlyLevel, SealedSecret, SecretLock
from app.db.sql.tenancy import TenantSessions
from app.services.secrets import decrypt_secret
from tests.cloud_world import CloudOrg, make_super_admin, platform, shipped
from tests.conftest import audit_rows
from tests.test_a_cloud_vm_reads_the_merged_secrets_of_its_scopes import vm_session, World

pytestmark = pytest.mark.anyio

VALUE = 'sealed-value-that-must-never-come-back'
CRM = {'host': 'crm.acme.internal', 'port': 443}


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def world(client) -> World:
    return World(client, await CloudOrg(client).create())


@pytest.fixture
async def service(client, world) -> str:
    """A service the organisation approves; its client id."""
    registered = await shipped(client, 'acme.crm')
    await world.acme.approve(registered)
    return registered.client_id


def org_base(world: World) -> str:
    return f'/portal/orgs/{world.acme.org_id}'


async def put(client, world: World, base: str, name: str, **body):
    return await client.put(f'{base}/secrets/{name}', json={'value': VALUE, **body}, headers=world.acme.admin)


async def listed(client, world: World, base: str) -> dict[str, dict]:
    response = await client.get(f'{base}/secrets', headers=world.acme.admin)
    assert response.status_code == 200, response.text
    return {row['name']: row for row in response.json()['secrets']}


async def rows(org_id: str, table) -> list:
    async with TenantSessions().session_scope(org_id) as session:
        return list((await session.execute(select(table))).scalars().all())


class Levels:
    """An app in a group on a profile of its own, its space, and a person of the group, each with a VM's token."""

    def __init__(self, world: World) -> None:
        self.world = world

    async def open(self) -> Levels:
        world = self.world
        self.group_id = await world.acme.group('Customers')
        self.profile_id = await world.profile('Group profile')
        await world.give_group(self.group_id, self.profile_id)
        app = await world.acme.app('Tutor')
        self.app_id = app.client_id
        await world.put_in_group(self.app_id, self.group_id)
        self.app = await world.acme.app_token(app)
        _, self.space = await world.space(self.app_id, self.app, 'cust-1')
        self.user_id, _ = await world.acme.person('ada@acme.com', group_id=self.group_id)
        self.person = vm_session(self.user_id, world.acme.org_id)
        self.bases = {
            'organisation': org_base(world),
            'profile': world.profile_base(self.profile_id),
            'group': world.group_base(self.group_id),
            'app': world.app_base(self.app_id),
            'person': f'/portal/members/{self.user_id}',
            'space': f'/apps/{self.app_id}/spaces/cust-1',
        }
        return self

    async def set(self, level: str, name: str, value: str, **body):
        headers = self.app if level == 'space' else self.world.acme.admin
        return await self.world.client.put(
            f'{self.bases[level]}/secrets/{name}', json={'value': value, **body}, headers=headers
        )


@pytest.fixture
async def levels(world) -> Levels:
    return await Levels(world).open()


class TestStoring:
    async def test_a_sealed_secret_is_listed_with_its_settings_and_never_its_value(self, client, world, service):
        base = org_base(world)
        created = await put(client, world, base, 'CRM_KEY', sealed=True, services=[service], addresses=[CRM])
        assert created.status_code == 201, created.text
        record = created.json()
        assert record == {
            'name': 'CRM_KEY',
            'updated_at': record['updated_at'],
            'updated_by': 'admin@acme.com',
            'sealed': True,
            'services': [service],
            'addresses': [CRM],
        }
        assert await listed(client, world, base) == {'CRM_KEY': record}

        [row] = await rows(world.acme.org_id, SealedSecret)
        assert VALUE not in row.value
        assert decrypt_secret(row.value) == VALUE
        assert await rows(world.acme.org_id, NamedSecret) == []

    async def test_replacing_the_value_keeps_it_sealed_with_its_settings(self, client, world, service):
        base = org_base(world)
        await put(client, world, base, 'CRM_KEY', sealed=True, services=[service], addresses=[CRM])
        replaced = await client.put(f'{base}/secrets/CRM_KEY', json={'value': 'second'}, headers=world.acme.admin)
        assert replaced.status_code == 200, replaced.text
        assert (replaced.json()['sealed'], replaced.json()['services'], replaced.json()['addresses']) == (
            True,
            [service],
            [CRM],
        )
        [row] = await rows(world.acme.org_id, SealedSecret)
        assert decrypt_secret(row.value) == 'second'

    async def test_a_name_is_one_kind_per_level_and_sealed_never_becomes_normal(self, client, world):
        base = org_base(world)
        assert (await put(client, world, base, 'CRM_KEY', sealed=True)).status_code == 201
        assert (await put(client, world, base, 'NPM_TOKEN')).status_code == 201

        back = await put(client, world, base, 'CRM_KEY', sealed=False)
        assert (back.status_code, back.json()['detail']) == (
            409,
            'CRM_KEY is sealed and stays sealed: remove it and enter the value again to change that',
        )
        over = await put(client, world, base, 'NPM_TOKEN', sealed=True)
        assert (over.status_code, over.json()['detail']) == (
            409,
            'NPM_TOKEN is a normal secret here: remove it before adding a sealed one',
        )
        # Another level may have the other kind.
        group = world.group_base(await world.acme.group('Engineering'))
        assert (await put(client, world, group, 'CRM_KEY')).status_code == 201

        removed = await client.delete(f'{base}/secrets/CRM_KEY', headers=world.acme.admin)
        assert removed.status_code == 204
        assert (await put(client, world, base, 'CRM_KEY')).status_code == 201

    async def test_only_an_approved_service_and_exact_addresses_are_taken(self, client, world, service):
        base = org_base(world)
        unknown = await put(client, world, base, 'CRM_KEY', sealed=True, services=['nobody'])
        assert (unknown.status_code, unknown.json()['detail']) == (
            422,
            'nobody is not a service this organisation approves',
        )
        for host in (
            '*.acme.com',
            '10.0.0.0/8',
            'https://crm.acme.com',
            'localhost',
            '127.0.0.1',
            '169.254.169.254',
            '',
        ):
            refused = await put(client, world, base, 'CRM_KEY', sealed=True, addresses=[{'host': host, 'port': 443}])
            assert refused.status_code == 422, host
            assert VALUE not in refused.text
        for port in (0, 65536):
            refused = await put(client, world, base, 'CRM_KEY', sealed=True, addresses=[{**CRM, 'port': port}])
            assert refused.status_code == 422, port
        normal = await put(client, world, base, 'CRM_KEY', services=[service])
        assert (normal.status_code, normal.json()['detail']) == (
            422,
            'Only a sealed secret names the services and addresses it may be used with',
        )
        assert await listed(client, world, base) == {}

    async def test_the_services_offered_are_those_the_organisation_approves(self, client, world, service):
        other = await shipped(client, 'acme.other')
        revoke = f'{org_base(world)}/extensions/{other.client_id}/revoke'
        assert (await client.post(revoke, headers=world.acme.admin)).status_code == 200
        _, member = await world.acme.person('bob@acme.com')
        for path in ('/portal/secret-services', f'{org_base(world)}/secret-services'):
            offered = await client.get(path, headers=world.acme.admin)
            assert [row['client_id'] for row in offered.json()['services']] == [service], path
        assert (await client.get('/portal/secret-services', headers=member)).status_code == 200
        assert (await client.get(f'{org_base(world)}/secret-services', headers=member)).status_code == 403


class TestWhatAVmGets:
    async def test_every_level_in_order(self, client, world, levels):
        order = ('organisation', 'profile', 'group', 'app', 'space')
        for depth, level in enumerate(order):
            assert (await levels.set(level, 'WHO', level)).status_code == 201
            expected = {'WHO': level}
            assert await world.secrets(levels.space) == expected, level
            assert await world.secrets(levels.app) == {'WHO': order[min(depth, 3)]}
            assert await world.secrets(levels.person) == {'WHO': order[min(depth, 2)]}
        assert (await levels.set('person', 'WHO', 'person')).status_code == 201
        assert await world.secrets(levels.person) == {'WHO': 'person'}

    @pytest.mark.parametrize('level', ['organisation', 'profile', 'group', 'app', 'space', 'person'])
    async def test_a_sealed_one_is_never_among_them(self, client, world, levels, level):
        assert (await levels.set(level, 'CRM_KEY', VALUE, sealed=True)).status_code == 201
        assert (await levels.set(level, 'NPM_TOKEN', 'plain')).status_code == 201
        reader = levels.person if level == 'person' else levels.space
        assert await world.secrets(reader) == {'NPM_TOKEN': 'plain'}

    async def test_a_nearer_sealed_one_hides_a_normal_one_and_never_falls_back(self, client, world, levels):
        assert (await levels.set('group', 'CRM_KEY', 'the-groups')).status_code == 201
        assert (await levels.set('person', 'CRM_KEY', VALUE, sealed=True)).status_code == 201
        assert await world.secrets(levels.person) == {}
        # Others of the group still get the group's.
        assert await world.secrets(levels.space) == {'CRM_KEY': 'the-groups'}

    async def test_a_nearer_normal_one_wins_over_a_sealed_one(self, client, world, levels):
        assert (await levels.set('organisation', 'CRM_KEY', VALUE, sealed=True)).status_code == 201
        assert (await levels.set('app', 'CRM_KEY', 'the-apps')).status_code == 201
        assert await world.secrets(levels.space) == {'CRM_KEY': 'the-apps'}

    async def test_a_server_rolled_back_to_0_21_hands_out_no_sealed_value(self, client, world, levels):
        """0.21.0 reads `named_secrets` alone, by its five scopes: nothing sealed is there to find."""
        for level in ('organisation', 'profile', 'group', 'app', 'space', 'person'):
            assert (await levels.set(level, 'CRM_KEY', VALUE, sealed=True)).status_code == 201
        async with TenantSessions().session_scope(world.acme.org_id) as session:
            found = await session.execute(text('SELECT count(*) FROM named_secrets'))
            assert found.scalar_one() == 0


class TestLocks:
    @pytest.mark.parametrize(
        ('level', 'below'),
        [
            ('organisation', ['profile', 'group', 'app', 'space', 'person']),
            ('profile', ['group', 'app', 'space', 'person']),
            ('group', ['app', 'space', 'person']),
        ],
    )
    async def test_a_locked_name_cannot_be_set_below_and_an_older_one_there_is_ignored(
        self, client, world, levels, level, below
    ):
        assert (await levels.set('app', 'NPM_TOKEN', 'the-apps')).status_code == 201
        assert (await levels.set(level, 'NPM_TOKEN', 'decided-above')).status_code == 201
        assert await world.secrets(levels.app) == {'NPM_TOKEN': 'the-apps'}

        lock = f'{levels.bases[level]}/secrets/NPM_TOKEN/lock'
        assert (await client.put(lock, json={'locked': True}, headers=world.acme.admin)).status_code == 204
        assert (await listed(client, world, levels.bases[level]))['NPM_TOKEN']['locked'] is True
        assert await world.secrets(levels.app) == {'NPM_TOKEN': 'decided-above'}
        where = {'organisation': 'the organisation', 'profile': 'the VM profile', 'group': 'the group'}[level]
        for lower in below:
            for body in ({}, {'sealed': True}):
                refused = await levels.set(lower, 'NPM_TOKEN', 'x', **body)
                assert (refused.status_code, refused.json()['detail']) == (
                    409,
                    f'NPM_TOKEN is locked by {where} and cannot be set here',
                ), lower
        # The level itself may still replace its own.
        assert (await levels.set(level, 'NPM_TOKEN', 'again')).status_code == 200

        assert (await client.put(lock, json={'locked': False}, headers=world.acme.admin)).status_code == 204
        assert await world.secrets(levels.app) == {'NPM_TOKEN': 'the-apps'}

    async def test_a_lock_goes_with_its_secret_and_needs_one(self, client, world, levels):
        base = levels.bases['group']
        lock = f'{base}/secrets/NPM_TOKEN/lock'
        assert (await client.put(lock, json={'locked': True}, headers=world.acme.admin)).status_code == 404
        await levels.set('group', 'NPM_TOKEN', 'v')
        assert (await client.put(lock, json={'locked': True}, headers=world.acme.admin)).status_code == 204
        assert (await client.delete(f'{base}/secrets/NPM_TOKEN', headers=world.acme.admin)).status_code == 204
        assert await rows(world.acme.org_id, SecretLock) == []
        assert (await levels.set('app', 'NPM_TOKEN', 'v')).status_code == 201


class TestSealedOnly:
    @pytest.mark.parametrize('level', ['profile', 'group'])
    async def test_no_new_normal_secret_there_or_below(self, client, world, levels, level):
        await levels.set('app', 'OLD', 'kept')
        path = f'{levels.bases[level]}/sealed-only'
        assert (await client.put(path, json={'sealed_only': True}, headers=world.acme.admin)).status_code == 204

        where = {'profile': 'the VM profile', 'group': 'the group'}[level]
        for lower in ('group', 'app', 'space', 'person'):
            refused = await levels.set(lower, 'NEW', 'v')
            assert (refused.status_code, refused.json()['detail']) == (
                409,
                f'New secrets must be sealed: {where} takes no others',
            ), lower
            assert (await levels.set(lower, 'NEW', 'v', sealed=True)).status_code == 201
        # What was there stays, may be replaced, and still reaches its VMs.
        assert (await levels.set('app', 'OLD', 'newer')).status_code == 200
        assert await world.secrets(levels.space) == {'OLD': 'newer'}
        answer = await client.get(f"{levels.bases['app']}/secrets", headers=world.acme.admin)
        assert answer.json()['sealed_only'] == [level]
        assert (await levels.set('organisation', 'ABOVE', 'v')).status_code == 201

        assert (await client.put(path, json={'sealed_only': False}, headers=world.acme.admin)).status_code == 204
        assert (await levels.set('app', 'LATER', 'v')).status_code == 201


class TestWhoMay:
    async def test_only_an_admin_decides_for_a_level(self, client, world, levels):
        _, member = await world.acme.person('bob@acme.com')
        await levels.set('organisation', 'CRM_KEY', VALUE, sealed=True)
        base = levels.bases['organisation']
        for method, path, body in [
            ('GET', f'{base}/secrets', None),
            ('PUT', f'{base}/secrets/CRM_KEY', {'value': 'x'}),
            ('DELETE', f'{base}/secrets/CRM_KEY', None),
            ('PUT', f'{base}/secrets/CRM_KEY/lock', {'locked': True}),
            ('PUT', f"{levels.bases['group']}/secrets/CRM_KEY/lock", {'locked': True}),
            ('PUT', f"{levels.bases['group']}/sealed-only", {'sealed_only': True}),
            ('PUT', f"{levels.bases['profile']}/sealed-only", {'sealed_only': True}),
        ]:
            answer = await client.request(method, path, json=body, headers=member)
            assert answer.status_code == 403, (method, path)
        other = await CloudOrg(client, slug='globex').create()
        assert (await client.get(f'{base}/secrets', headers=other.admin)).status_code == 403


class TestWhenTheLevelGoes:
    async def test_a_deleted_level_takes_everything_of_it_along(self, client, world, levels):
        for level in ('group', 'profile', 'app', 'space', 'person'):
            assert (await levels.set(level, 'CRM_KEY', VALUE, sealed=True)).status_code == 201
        for level in ('group', 'profile'):
            await client.put(f'{levels.bases[level]}/sealed-only', json={'sealed_only': True}, headers=world.acme.admin)
        await client.put(
            f"{levels.bases['group']}/secrets/CRM_KEY/lock", json={'locked': True}, headers=world.acme.admin
        )
        org = world.acme.org_id
        admin = world.acme.admin
        for path, left in [
            (f'/apps/{levels.app_id}/spaces/cust-1', {'group', 'profile', 'app', 'person'}),
            (f'/portal/apps/{levels.app_id}', {'group', 'profile', 'person'}),
            (f'/portal/team/{levels.user_id}', {'group', 'profile'}),
            (f'/portal/groups/{levels.group_id}', {'profile'}),
            (f'/portal/orgs/{org}/vm-profiles/{levels.profile_id}', set()),
        ]:
            headers = levels.app if '/spaces/' in path else admin
            response = await client.delete(path, headers=headers)
            assert response.status_code in (200, 204), (path, response.text)
            assert {row.scope for row in await rows(org, SealedSecret)} == left, path
        assert await rows(org, SecretLock) == []
        assert await rows(org, SealedOnlyLevel) == []

    async def test_a_copied_group_has_the_same_sealed_secrets_without_decrypting_them(
        self, client, world, levels, service, monkeypatch
    ):
        await levels.set('group', 'CRM_KEY', VALUE, sealed=True, services=[service], addresses=[CRM])
        await levels.set('group', 'NPM_TOKEN', 'plain')
        for name in ('CRM_KEY', 'NPM_TOKEN'):
            lock = f"{levels.bases['group']}/secrets/{name}/lock"
            await client.put(lock, json={'locked': True}, headers=world.acme.admin)
        before = {row.scope_id: row.value for row in await rows(world.acme.org_id, SealedSecret)}
        # No key at all: nothing may be decrypted on the way.
        monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())

        copied = await client.post(
            f'/portal/groups/{levels.group_id}/copy', json={'name': 'Copy'}, headers=world.acme.admin
        )
        assert copied.status_code == 201, copied.text
        copy = world.group_base(copied.json()['id'])
        found = await listed(client, world, copy)
        # A normal secret is not carried, as before.
        assert list(found) == ['CRM_KEY']
        assert (found['CRM_KEY']['services'], found['CRM_KEY']['addresses'], found['CRM_KEY']['locked']) == (
            [service],
            [CRM],
            True,
        )
        after = {row.scope_id: row.value for row in await rows(world.acme.org_id, SealedSecret)}
        assert after == {**before, copied.json()['id']: before[levels.group_id]}

    async def test_an_app_started_fresh_keeps_its_sealed_secrets(self, client, world, levels):
        await levels.set('app', 'CRM_KEY', VALUE, sealed=True, addresses=[CRM])
        fresh = await client.post(
            f'/portal/apps/{levels.app_id}/discard', json={'start_fresh': True}, headers=world.acme.admin
        )
        assert fresh.status_code == 200, fresh.text
        [row] = await rows(world.acme.org_id, SealedSecret)
        assert (row.scope, row.scope_id == levels.app_id, row.addresses) == ('app', False, [CRM])
        assert decrypt_secret(row.value) == VALUE


class TestNothingSaysTheValue:
    async def test_no_answer_log_line_or_audit_row_of_a_full_run_holds_it(self, client, world, levels, service, caplog):
        """Every route that touches a sealed secret, then everything any of them said."""
        await make_super_admin(world.acme.admin_id)
        said: list[str] = []

        async def ask(method: str, path: str, headers: dict[str, str], **kwargs) -> None:
            response = await client.request(method, path, headers=headers, **kwargs)
            assert response.status_code < 500, (method, path, response.text)
            said.append(response.text + json.dumps(dict(response.headers)))

        admin = world.acme.admin
        with caplog.at_level(logging.DEBUG):
            for level, base in levels.bases.items():
                headers = levels.app if level == 'space' else admin
                secret = f'{base}/secrets/CRM_KEY'
                body = {'value': VALUE, 'sealed': True, 'services': [service], 'addresses': [CRM]}
                await ask('PUT', secret, headers, json=body)
                await ask('PUT', secret, headers, json={'value': VALUE})
                await ask('PUT', secret, headers, json={'value': VALUE, 'sealed': False})
                await ask('PUT', secret, headers, json={'value': VALUE, 'sealed': True, 'services': ['nobody']})
                await ask('PUT', secret, headers, json={'value': VALUE, 'addresses': [{'host': '*', 'port': 1}]})
                await ask('PUT', f'{base}/secrets/bad-name', headers, json=body)
                await ask('PUT', secret, headers, json={'vaule': VALUE, 'sealed': True})
                await ask('PUT', secret, headers, json=[VALUE])
                await ask('PUT', f'{secret}/lock', headers, json={'locked': False})
                await ask('GET', f'{base}/secrets', headers)
            for reader in (levels.person, levels.app, levels.space):
                await ask('GET', '/me/secrets', reader)
            await ask('POST', f'/portal/groups/{levels.group_id}/copy', admin, json={'name': 'Copy'})
            await ask('GET', '/portal/secret-services', admin)
            await ask('GET', '/platform/producers', await platform(client))
            for level, base in levels.bases.items():
                await ask('DELETE', f'{base}/secrets/CRM_KEY', levels.app if level == 'space' else admin)

        sealed_in_the_clear = [answer for answer in said if VALUE in answer]
        assert sealed_in_the_clear == []
        assert VALUE not in caplog.text
        audited = json.dumps([row['detail'] for row in audit_rows()], default=str)
        assert 'CRM_KEY' in audited and 'crm.acme.internal:443' in audited
        assert VALUE not in audited

    async def test_the_audit_row_says_what_was_decided(self, client, world, levels, service):
        base = levels.bases['group']
        await levels.set('group', 'CRM_KEY', VALUE, sealed=True, services=[service], addresses=[CRM])
        await client.put(f'{base}/secrets/CRM_KEY/lock', json={'locked': True}, headers=world.acme.admin)
        await client.put(f'{base}/sealed-only', json={'sealed_only': True}, headers=world.acme.admin)
        where = {'scope': 'group', 'scope_id': levels.group_id}
        details = [row['detail'] for row in audit_rows(target_type='group')]
        assert {
            **where,
            'name': 'CRM_KEY',
            'created': True,
            'sealed': True,
            'services': [service],
            'addresses': ['crm.acme.internal:443'],
        } in details
        assert {**where, 'name': 'CRM_KEY', 'locked': True} in details
        assert {**where, 'sealed_only': True} in details


    async def test_a_malformed_request_is_refused_without_repeating_it(self, client, world, levels):
        for body in ({'vaule': VALUE}, [VALUE], {'value': {'nested': VALUE}}):
            for level, base in levels.bases.items():
                headers = levels.app if level == 'space' else world.acme.admin
                refused = await client.put(f'{base}/secrets/CRM_KEY', json=body, headers=headers)
                assert refused.status_code == 422, (level, body)
                assert VALUE not in refused.text, level
                assert {'type', 'loc', 'msg'} <= set(refused.json()['detail'][0]), level


class TestKeyRotation:
    async def test_every_sealed_value_is_counted_among_the_encrypted(self, client, world, levels):
        """`tools/rotate_secret_key.py` names the column; `tests/test_encryption_key_rotation.py` rotates it."""
        await levels.set('group', 'CRM_KEY', VALUE, sealed=True)
        async with TenantSessions().session_scope(world.acme.org_id) as session:
            assert await session.scalar(select(func.count()).select_from(SealedSecret)) == 1
        assert SealedSecret.__table__.c.value.info == {'encrypted': True}
