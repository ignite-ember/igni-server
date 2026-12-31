"""A service keeps function packages in an organisation; its admin decides about them; Fleet hears of each change.

`docs/service-identity.md` §23. Only a service whose extension asks for
`functions` may upload, and only for the organisation its token names. The
feed says at once when functions may no longer run: deleted, stopped by an
admin, or the approval of their service taken back.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib

import pytest
from sqlalchemy import text

from app.db.sql.tenancy import TenantSessions
from app.services.functions import service_functions
from app.services.functions.function_feed import FunctionFeed
from tests.cloud_world import CloudOrg, make_super_admin, platform, shared_plane, shipped, token_for, upload
from tests.conftest import audit_rows
from tests.function_packages import ADDRESS, described, package

pytestmark = pytest.mark.anyio

EXTENSION = 'acme.finance'
ASKS = {'service': ['functions']}
PACKAGE = package()


def digest(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


class World:
    """Two organisations with the same service, and Fleet."""

    def __init__(self, client) -> None:
        self.client = client

    async def open(self, permissions=ASKS) -> World:
        self.acme = await CloudOrg(self.client).create()
        self.beta = await CloudOrg(self.client, 'beta').create()
        self.registered = await shipped(self.client, EXTENSION, permissions=permissions)
        self.client_id = self.registered.client_id
        self.service = await token_for(self.client, self.registered, organisation=self.acme.org_id)
        self.service_in_beta = await token_for(self.client, self.registered, organisation=self.beta.org_id)
        self.fleet = await platform(self.client)
        self.cursor = '0'
        return self

    def path(self, content: bytes = PACKAGE, client_id: str | None = None) -> str:
        return f'/clients/{client_id or self.client_id}/functions/{digest(content)}'

    async def put(self, content: bytes = PACKAGE, headers=None):
        return await self.client.put(self.path(content), content=content, headers=headers or self.service)

    def admin_path(self, org: CloudOrg, rest: str = '') -> str:
        return f'/portal/orgs/{org.org_id}/extensions/{self.client_id}/functions{rest}'

    async def listed(self, org: CloudOrg) -> dict:
        response = await self.client.get(self.admin_path(org), headers=org.admin)
        assert response.status_code == 200, response.text
        return response.json()

    async def feed(self) -> list[tuple[str, str, bool, bool]]:
        """What Fleet hears since it last asked: organisation, hash, active, removed."""
        response = await self.client.get('/platform/functions', params={'since': self.cursor}, headers=self.fleet)
        assert response.status_code == 200, response.text
        self.cursor = response.json()['cursor']
        orgs = {self.acme.org_id: 'acme', self.beta.org_id: 'beta'}
        return [(orgs[f['org_id']], f['sha256'], f['active'], f['removed']) for f in response.json()['functions']]

    async def report(self, state: str, reason: str | None = None, content: bytes = PACKAGE):
        path = f'/platform/orgs/{self.acme.org_id}/functions/{self.client_id}/{digest(content)}/state'
        body = {'state': state, **({'reason': reason} if reason else {})}
        return await self.client.put(path, json=body, headers=self.fleet)


@pytest.fixture
async def world(client) -> World:
    return await World(client).open()


HASH = digest(PACKAGE)


class TestTheService:
    async def test_a_package_uploaded_twice_is_one(self, world):
        first = await world.put()
        assert first.status_code == 200, first.text
        kept = first.json()
        assert kept == {
            'sha256': HASH,
            'name': 'finance',
            'state': 'uploaded',
            'reason': None,
            'uploaded_at': kept['uploaded_at'],
            'stopped': False,
        }
        assert (await world.report('ready')).status_code == 204
        again = await world.put()
        assert again.json() == {**kept, 'state': 'ready'}
        assert (await world.client.get(world.path(), headers=world.service)).json() == again.json()
        assert len((await world.listed(world.acme))['functions']) == 1

    async def test_the_hash_is_the_packages(self, world):
        response = await world.client.put(world.path(b'other'), content=PACKAGE, headers=world.service)
        assert response.status_code == 422
        assert HASH in response.json()['detail']
        malformed = await world.client.put(
            f'/clients/{world.client_id}/functions/latest', content=PACKAGE, headers=world.service
        )
        assert malformed.status_code == 422

    async def test_a_broken_package_is_refused_and_not_kept(self, world):
        response = await world.put(package(main='x = 1'))
        assert (response.status_code, response.json()['detail']) == (422, 'main.py has no function client_balance')
        assert (await world.put(b'x' * (1024 * 1024 + 1))).status_code == 413
        assert (await world.listed(world.acme))['functions'] == []

    async def test_only_with_the_grant(self, client):
        world = await World(client).open(permissions={'service': ['messages']})
        response = await world.put()
        assert response.status_code == 403
        assert 'does not declare service.functions' in response.json()['detail']

    async def test_another_service_neither_sees_nor_changes_them(self, client, world):
        await world.put()
        other = await shipped(client, 'acme.other', permissions=ASKS)
        theirs = await token_for(client, other, organisation=world.acme.org_id)
        for method in ('GET', 'PUT', 'DELETE'):
            response = await client.request(method, world.path(), headers=theirs)
            assert response.status_code == 404, method
        own = await client.get(world.path(client_id=other.client_id), headers=theirs)
        assert own.status_code == 404

    async def test_the_same_service_in_two_organisations_shares_nothing(self, client, world):
        await world.put()
        assert (await client.get(world.path(), headers=world.service_in_beta)).status_code == 404
        assert (await world.listed(world.beta))['functions'] == []
        await world.put(headers=world.service_in_beta)
        assert (await client.delete(world.path(), headers=world.service)).status_code == 204
        assert (await client.get(world.path(), headers=world.service_in_beta)).status_code == 200
        assert (await client.get(world.path(), headers=world.service)).status_code == 404
        assert (await client.delete(world.path(), headers=world.service)).status_code == 404

    async def test_it_keeps_so_many_and_no_more(self, client, world, monkeypatch):
        monkeypatch.setattr(service_functions, 'MAX_FUNCTIONS', 1)
        await world.put()
        assert (await world.put(described(timeout_s=20))).status_code == 409
        assert (await world.put()).status_code == 200
        await client.delete(world.path(), headers=world.service)
        assert (await world.put(described(timeout_s=20))).status_code == 200

    async def test_a_person_or_no_token_is_refused(self, client, world):
        for headers in ({}, world.acme.admin, world.fleet):
            assert (await client.put(world.path(), content=PACKAGE, headers=headers)).status_code == 401


class TestTheAdmin:
    async def test_it_sees_what_each_function_reaches(self, world):
        await world.put()
        listed = await world.listed(world.acme)
        [shown] = listed['functions']
        assert (listed['stopped'], listed['addresses']) == (False, [])
        assert shown == {
            'sha256': HASH,
            'name': 'finance',
            'state': 'uploaded',
            'reason': None,
            'uploaded_at': shown['uploaded_at'],
            'size': len(PACKAGE),
            'handlers': ['client_balance'],
            'addresses': [ADDRESS],
            'secrets': ['FINANCE_DB_URL'],
            'apt': [],
            'memory_mb': 256,
            'timeout_s': 10,
        }

    async def test_it_gives_the_service_further_addresses(self, client, world):
        path = world.admin_path(world.acme, '/addresses')
        given = {'addresses': [ADDRESS, {'host': 'FILES.acme.com', 'port': 443}, ADDRESS]}
        assert (await client.put(path, json=given, headers=world.acme.admin)).status_code == 204
        wanted = [ADDRESS, {'host': 'files.acme.com', 'port': 443}]
        assert (await world.listed(world.acme))['addresses'] == wanted
        assert (await world.listed(world.beta))['addresses'] == []
        wild = {'addresses': [{'host': '*.acme.com', 'port': 443}]}
        assert (await client.put(path, json=wild, headers=world.acme.admin)).status_code == 422
        assert (await client.put(path, json={'addresses': []}, headers=world.acme.admin)).status_code == 204
        assert (await world.listed(world.acme))['addresses'] == []

    async def test_only_an_admin_of_the_organisation_or_a_super_admin(self, client, world):
        await world.put()
        _, member = await world.acme.person('bob@acme.com')
        calls = [
            ('GET', '', None),
            ('PUT', '/stopped', {'stopped': True}),
            ('PUT', '/addresses', {'addresses': []}),
            ('DELETE', f'/{HASH}', None),
        ]
        for method, rest, body in calls:
            for headers in (member, world.beta.admin):
                response = await client.request(
                    method, world.admin_path(world.acme, rest), json=body, headers=headers
                )
                assert response.status_code == 403, (method, rest)
        await make_super_admin(world.beta.admin_id)
        assert (await client.get(world.admin_path(world.acme), headers=world.beta.admin)).status_code == 200

    async def test_an_unknown_service_is_not_found(self, client, world):
        path = f'/portal/orgs/{world.acme.org_id}/extensions/nobody/functions'
        assert (await client.get(path, headers=world.acme.admin)).status_code == 404

    async def test_what_was_decided_is_recorded(self, client, world):
        await world.put()
        await client.get(world.path(), headers=world.service)
        await client.put(world.admin_path(world.acme, '/stopped'), json={'stopped': True}, headers=world.acme.admin)
        given = {'addresses': [ADDRESS]}
        await client.put(world.admin_path(world.acme, '/addresses'), json=given, headers=world.acme.admin)
        await client.delete(world.admin_path(world.acme, f'/{HASH}'), headers=world.acme.admin)
        uploaded = audit_rows(target_type='service_function')
        assert [row['detail'] for row in uploaded] == [{'name': 'finance', 'action': 'uploaded', 'sha256': None}]
        decided = [
            row['detail']
            for row in audit_rows(target_type='registered_client', target_id=world.client_id)
            if '/functions' in row['route']
        ]
        assert decided == [
            {'name': 'finance', 'action': 'deleted', 'sha256': HASH},
            {'stopped': None, 'addresses': ['finance-db.acme.internal:5432']},
            {'stopped': True, 'addresses': None},
        ]


class TestFleet:
    async def test_it_hears_of_a_package_fetches_it_and_says_how_it_went(self, client, world):
        await world.put()
        assert await world.feed() == [('acme', HASH, True, False)]
        assert await world.feed() == []
        path = f'/platform/orgs/{world.acme.org_id}/functions/{world.client_id}/{HASH}'
        fetched = await client.get(f'{path}/package', headers=world.fleet)
        assert (fetched.status_code, fetched.content) == (200, PACKAGE)

        assert (await world.report('preparing')).status_code == 204
        assert (await world.report('failed', 'psycopg opens a connection when imported')).status_code == 204
        state = (await client.get(world.path(), headers=world.service)).json()
        assert (state['state'], state['reason']) == ('failed', 'psycopg opens a connection when imported')
        # What Fleet reports is not news to Fleet.
        assert await world.feed() == []

    async def test_one_that_failed_is_prepared_again_when_sent_again(self, world):
        await world.put()
        await world.feed()
        await world.report('failed', 'the index was away')
        sent = (await world.put()).json()
        assert (sent['state'], sent['reason']) == ('uploaded', None)
        assert await world.feed() == [('acme', HASH, True, False)]

    async def test_a_report_says_why_it_failed_and_only_then(self, world):
        await world.put()
        assert (await world.report('failed')).status_code == 422
        assert (await world.report('ready', 'fine')).status_code == 422
        assert (await world.report('uploaded')).status_code == 422
        assert (await world.report('ready', content=b'unknown')).status_code == 404

    async def test_a_deleted_one_is_removed_at_once(self, client, world):
        await world.put()
        await world.feed()
        await client.delete(world.path(), headers=world.service)
        assert await world.feed() == [('acme', HASH, False, True)]
        path = f'/platform/orgs/{world.acme.org_id}/functions/{world.client_id}/{HASH}/package'
        assert (await client.get(path, headers=world.fleet)).status_code == 404
        assert (await world.report('ready')).status_code == 404
        await world.put()
        assert await world.feed() == [('acme', HASH, True, False)]

    async def test_an_admins_stop_reaches_only_that_organisation(self, client, world):
        await world.put()
        await world.put(headers=world.service_in_beta)
        assert sorted(await world.feed()) == [('acme', HASH, True, False), ('beta', HASH, True, False)]
        stop = world.admin_path(world.acme, '/stopped')
        await client.put(stop, json={'stopped': True}, headers=world.acme.admin)
        assert await world.feed() == [('acme', HASH, False, False)]
        assert (await client.get(world.path(), headers=world.service)).json()['stopped'] is True
        await client.put(stop, json={'stopped': False}, headers=world.acme.admin)
        assert await world.feed() == [('acme', HASH, True, False)]

    async def test_an_approval_taken_back_stops_them_and_given_again_starts_them(self, client, world):
        await world.put()
        await world.feed()
        decide = f'/portal/orgs/{world.acme.org_id}/extensions/{world.client_id}'
        await client.post(f'{decide}/revoke', headers=world.acme.admin)
        assert await world.feed() == [('acme', HASH, False, False)]
        assert (await world.put()).status_code == 401
        await client.post(f'{decide}/approve', headers=world.acme.admin)
        assert await world.feed() == [('acme', HASH, True, False)]

    async def test_a_service_the_server_withdraws_runs_none_anywhere(self, world):
        await world.put()
        await world.put(headers=world.service_in_beta)
        await world.feed()
        async with shared_plane() as session:
            await session.execute(
                text("UPDATE registered_clients SET state = 'revoked' WHERE client_id = :c"), {'c': world.client_id}
            )
            await session.commit()
        assert sorted(await world.feed()) == [('acme', HASH, False, False), ('beta', HASH, False, False)]

    async def test_an_extension_that_no_longer_asks_for_them_runs_none(self, client, world):
        await world.put()
        await world.feed()
        published = await upload(client, world.registered, EXTENSION, '1.1.0', permissions={'service': []})
        assert published.status_code == 200, published.text
        assert await world.feed() == [('acme', HASH, False, False)]

    async def test_a_deleted_organisations_are_removed(self, world):
        await world.put()
        await world.feed()
        await FunctionFeed()._tenants.detach(world.acme.org_id)
        assert await world.feed() == [('acme', HASH, False, True)]
        assert await world.feed() == []

    async def test_the_package_goes_once_running_calls_have_ended(self, client, world):
        await world.put()
        await world.feed()
        await client.delete(world.path(), headers=world.service)
        assert await FunctionFeed().close_out() == 0
        async with TenantSessions().session_scope(world.acme.org_id) as session:
            await session.execute(
                text('UPDATE service_functions SET removed_at = :at'),
                {'at': datetime.now(timezone.utc) - timedelta(hours=2)},
            )
        assert await FunctionFeed().close_out() == 1
        assert await world.feed() == [('acme', HASH, False, True)]

    async def test_only_a_platform_token_reads_it(self, client, world):
        await world.put()
        base = f'/platform/orgs/{world.acme.org_id}/functions/{world.client_id}/{HASH}'
        for headers in ({}, world.service, world.acme.admin):
            assert (await client.get('/platform/functions', headers=headers)).status_code == 401
            assert (await client.get(f'{base}/package', headers=headers)).status_code == 401
            assert (await client.put(f'{base}/state', json={'state': 'ready'}, headers=headers)).status_code == 401
