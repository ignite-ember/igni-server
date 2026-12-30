"""Admins see and erase the spaces people make, and a removed person's go with them (`docs/service-identity.md` §17.8).

An org admin lists every further space of their organisation's people and
may erase one, as its person could. Removing somebody removes their spaces
in the producers feed with them, kept as long as their own VM is and under
the same legal hold; an account deleted, or a person erased on request,
takes them at once.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from cryptography.fernet import Fernet
import pytest
from sqlalchemy import select, text

from app.config import settings
from app.db.sql.models.app_space import AppSpace
from app.db.sql.models.vm_credential import SPACE_REMOVED, VmCredential
from app.db.sql.tenancy import TenantSessions
from app.services.cloud.producer_feed import ProducerFeed
from tests.cloud_world import CloudOrg, make_super_admin, platform, shared_plane
from tests.conftest import add_member, audit_rows, auth_header, create_user, make_token
from tests.test_person_spaces_reach_fleet import _allow, _feed, _make, _profile, _sign_in

pytestmark = pytest.mark.anyio

SCIM = 'http://test/scim/v2'
SCIM_TOKEN = 'scim-token-for-tests'


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())
    monkeypatch.setattr(settings, 'scim_token', SCIM_TOKEN)


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def gateway(client) -> dict[str, str]:
    return await platform(client)


@pytest.fixture
async def legal(client, acme) -> dict:
    """Legal lists Docker box; Ada, in it, keeps "Research" on it. Listed in the feed already."""
    group = await acme.group('Legal')
    docker = await _profile(client, acme, 'Docker box', docker=True)
    await _allow(client, acme, group, [docker])
    ada, session = await acme.person('ada@acme.com', group, full_name='Ada Lovelace')
    space = (await _make(client, session, 'Research', docker))['id']
    await ProducerFeed().drain()
    return {
        'group': group,
        'docker': docker,
        'ada': ada,
        'session': session,
        'token': make_token(ada, org_id=acme.org_id),
        'space': space,
    }


async def _listed(client, org: CloudOrg, headers: dict[str, str] | None = None) -> list[dict]:
    response = await client.get(f'/portal/orgs/{org.org_id}/spaces', headers=headers or org.admin)
    assert response.status_code == 200, response.text
    assert response.json()['org_id'] == org.org_id
    return list(response.json()['spaces'])


async def _erase(client, org: CloudOrg, space_id: str, headers: dict[str, str] | None = None):
    return await client.delete(f'/portal/orgs/{org.org_id}/spaces/{space_id}', headers=headers or org.admin)


async def _remove(client, org: CloudOrg, user_id: str) -> None:
    response = await client.delete(f'/portal/team/{user_id}', headers=org.admin)
    assert response.status_code < 300, response.text


async def _hold(client, org: CloudOrg, user_id: str) -> None:
    response = await client.put(
        f'/portal/orgs/{org.org_id}/legal-holds/{user_id}', json={'reason': 'Case 7'}, headers=org.admin
    )
    assert response.status_code == 200, response.text


async def _row(client, gateway, space_id: str) -> dict:
    return (await _feed(client, gateway, 'space', space_id))[-1]


async def _rows_of(org: CloudOrg, user_id: str) -> list[str]:
    """The person's spaces igni server itself still keeps."""
    async with TenantSessions().session_scope(org.org_id) as session:
        found = await session.execute(select(AppSpace.id).where(AppSpace.owner_user_id == user_id))
        return [str(space_id) for space_id in found.scalars().all()]


def _days_from_now(at: str) -> int:
    return round((datetime.fromisoformat(at) - datetime.now(timezone.utc)) / timedelta(days=1))


class TestTheList:
    async def test_every_persons_further_space_with_its_owner_profile_and_last_use(self, client, acme, legal):
        max_id, session = await acme.person('max@acme.com', legal['group'], full_name='Max')
        await _make(client, session, 'Builds', legal['docker'])
        assert (await _sign_in(client, legal['token'], space=legal['space'])).status_code == 200

        research, builds = await _listed(client, acme)

        assert (research['id'], research['name']) == (legal['space'], 'Research')
        assert research['owner'] == {'id': legal['ada'], 'email': 'ada@acme.com', 'full_name': 'Ada Lovelace'}
        assert research['profile'] == {'id': legal['docker'], 'name': 'Docker box'}
        assert (research['active'], research['legal_hold']) == (True, False)
        assert research['last_used_at'] is not None
        assert (builds['name'], builds['owner']['id'], builds['last_used_at']) == ('Builds', max_id, None)

    async def test_neither_default_spaces_nor_an_apps(self, client, acme, legal):
        app = await acme.app()
        await client.put(f'/apps/{app.client_id}/spaces/cust-1', headers=await acme.app_token(app))
        # Reading them makes Ada's default space.
        assert len((await client.get('/me/cloud', headers=legal['session'])).json()['spaces']) == 2

        assert [space['id'] for space in await _listed(client, acme)] == [legal['space']]

    async def test_it_says_which_are_held_which_cannot_run_and_what_they_run_on(self, client, acme, legal):
        await _hold(client, acme, legal['ada'])
        await _allow(client, acme, legal['group'], [])
        await client.patch(f'/portal/groups/{legal["group"]}', json={'mode': 'local'}, headers=acme.admin)

        [space] = await _listed(client, acme)

        assert (space['active'], space['legal_hold']) == (False, True)
        assert space['profile']['name'] == 'Standard'

    async def test_nobody_made_one(self, client, acme):
        assert await _listed(client, acme) == []

    async def test_only_its_admins_and_a_super_admin(self, client, acme, legal):
        globex = await CloudOrg(client, 'globex').create()
        async with shared_plane() as db:
            operator = str((await create_user(db, email='operator@example.com')).user_id)
        await make_super_admin(operator)

        for headers in (legal['session'], globex.admin):
            assert (await client.get(f'/portal/orgs/{acme.org_id}/spaces', headers=headers)).status_code == 403
            assert (await _erase(client, acme, legal['space'], headers)).status_code == 403
        assert len(await _listed(client, acme, auth_header(make_token(operator)))) == 1
        # Their own organisation's path does not reach another's space.
        assert (await _erase(client, globex, legal['space'])).status_code == 404
        assert await _rows_of(acme, legal['ada'])


class TestErasingOne:
    async def test_it_goes_as_if_its_person_had_deleted_it(self, client, acme, gateway, legal):
        signed_in = await _sign_in(client, legal['token'], space=legal['space'])
        vm = auth_header(signed_in.json()['access_token'])

        assert (await _erase(client, acme, legal['space'])).status_code == 204

        assert await _listed(client, acme) == []
        row = await _row(client, gateway, legal['space'])
        assert (row['removed'], row['active'], row['owner']['id']) == (True, False, legal['ada'])
        assert _days_from_now(row['erase_at']) == 0
        assert [
            s['is_default'] for s in (await client.get('/me/cloud', headers=legal['session'])).json()['spaces']
        ] == [True]
        assert (await client.get('/portal/me/group/pack', headers=vm)).status_code == 401
        async with TenantSessions().session_scope(acme.org_id) as session:
            reasons = (await session.execute(select(VmCredential.revoked_reason))).scalars().all()
        assert reasons == [SPACE_REMOVED]

    async def test_it_is_audited_with_whose_it_was_and_so_is_the_erasure(self, client, acme, legal):
        await _erase(client, acme, legal['space'])

        [asked] = [r for r in audit_rows(target_id=legal['space']) if r['method'] == 'DELETE']
        assert (asked['actor_user_id'], asked['target_type'], asked['status_code']) == (acme.admin_id, 'space', 204)
        assert asked['detail'] == {'person': legal['ada'], 'space_name': 'Research', 'profile_id': legal['docker']}
        [scheduled] = audit_rows(target_id=legal['space'], target_type='space_vm')
        assert scheduled['detail']['why'] == 'removed'

    async def test_under_a_legal_hold_it_is_gone_and_its_data_waits(self, client, acme, gateway, legal):
        await _hold(client, acme, legal['ada'])

        assert (await _erase(client, acme, legal['space'])).status_code == 204

        held = await _row(client, gateway, legal['space'])
        assert (held['removed'], held['erase_at'], held['legal_hold']) == (True, None, True)
        await client.delete(f'/portal/orgs/{acme.org_id}/legal-holds/{legal["ada"]}', headers=acme.admin)
        # Deleted while she is a member: no retention is owed it.
        assert _days_from_now((await _row(client, gateway, legal['space']))['erase_at']) == 0

    async def test_a_default_space_is_kept(self, client, acme, legal):
        [default] = [
            s for s in (await client.get('/me/cloud', headers=legal['session'])).json()['spaces'] if s['is_default']
        ]

        refused = await _erase(client, acme, default['id'])

        assert (refused.status_code, refused.json()['error']) == (409, 'default_space_kept')

    async def test_an_apps_space_or_none_is_not_found(self, client, acme, legal):
        app = await acme.app()
        space = (await client.put(f'/apps/{app.client_id}/spaces/cust-1', headers=await acme.app_token(app))).json()

        for space_id in (space['space_id'], 'nothing'):
            refused = await _erase(client, acme, space_id)
            assert (refused.status_code, refused.json()['error']) == (404, 'space_not_found')
        assert (
            await client.get(f'/apps/{app.client_id}/spaces/cust-1', headers=await acme.app_token(app))
        ).status_code == 200


class TestAPersonRemoved:
    async def test_their_spaces_leave_the_feed_kept_as_long_as_their_own_vm(self, client, acme, gateway, legal):
        """The ticket's "Done when": removed, never usable again, erased with their VM."""
        await _remove(client, acme, legal['ada'])

        row = await _row(client, gateway, legal['space'])
        person = (await _feed(client, gateway, 'person', legal['ada']))[-1]
        assert (row['removed'], row['active'], row['owner']['id']) == (True, False, legal['ada'])
        assert _days_from_now(row['erase_at']) == _days_from_now(person['erase_at']) == 30
        assert await _rows_of(acme, legal['ada']) == []
        assert await _listed(client, acme) == []

    async def test_with_no_retention_they_go_at_once(self, client, acme, gateway, legal):
        await client.put(
            f'/portal/orgs/{acme.org_id}/retention', json={'removed_member_retention_days': 0}, headers=acme.admin
        )
        await _remove(client, acme, legal['ada'])

        assert _days_from_now((await _row(client, gateway, legal['space']))['erase_at']) == 0

    async def test_a_legal_hold_keeps_them_and_released_the_retention_runs(self, client, acme, gateway, legal):
        await _hold(client, acme, legal['ada'])
        await _remove(client, acme, legal['ada'])
        held = await _row(client, gateway, legal['space'])

        await client.delete(f'/portal/orgs/{acme.org_id}/legal-holds/{legal["ada"]}', headers=acme.admin)

        assert (held['removed'], held['erase_at']) == (True, None)
        assert _days_from_now((await _row(client, gateway, legal['space']))['erase_at']) == 30

    async def test_a_hold_placed_after_the_removal_stops_their_erasure(self, client, acme, gateway, legal):
        await _remove(client, acme, legal['ada'])
        await _hold(client, acme, legal['ada'])

        assert (await _row(client, gateway, legal['space']))['erase_at'] is None

    async def test_their_credentials_stop(self, client, acme, legal):
        assert (await _sign_in(client, legal['token'], space=legal['space'])).status_code == 200

        await _remove(client, acme, legal['ada'])

        async with TenantSessions().session_scope(acme.org_id) as session:
            working = await session.execute(select(VmCredential.id).where(VmCredential.revoked_at.is_(None)))
            assert working.scalars().all() == []

    async def test_added_again_they_start_with_none(self, client, acme, gateway, legal):
        await _remove(client, acme, legal['ada'])
        async with shared_plane() as db:
            await add_member(db, acme.org_id, legal['ada'])
        # Her old sessions ended with the removal: she signs in again.
        response = await client.get('/me/cloud', headers=auth_header(make_token(legal['ada'], org_id=acme.org_id)))

        assert response.status_code == 200, response.text
        spaces = response.json()['spaces']

        assert [s['is_default'] for s in spaces] == [True]
        assert (await _row(client, gateway, legal['space']))['removed'] is True

    async def test_gone_by_another_road_the_feed_still_removes_them(self, client, acme, gateway, legal):
        """A membership ended where nothing forgot their spaces: the feed works it out from the membership."""
        async with shared_plane() as db:
            await db.execute(
                text('DELETE FROM org_memberships WHERE user_id = :u AND org_id = :o'),
                {'u': legal['ada'], 'o': acme.org_id},
            )
            await db.commit()

        row = await _row(client, gateway, legal['space'])

        assert (row['removed'], _days_from_now(row['erase_at'])) == (True, 30)
        assert await _listed(client, acme) == []

    async def test_an_admin_sees_them_waiting_and_deletes_them_now(self, client, acme, gateway, legal):
        await _remove(client, acme, legal['ada'])
        waiting = (await client.get(f'/portal/orgs/{acme.org_id}/erasures', headers=acme.admin)).json()['erasures']
        [space] = [e for e in waiting if e['producer'] == {'kind': 'space', 'id': legal['space']}]
        assert (space['name'], space['state']) == ('ada@acme.com', 'scheduled')
        assert space['owner'] == {'kind': 'person', 'id': legal['ada']}

        discarded = await client.post(
            f'/portal/orgs/{acme.org_id}/members/{legal["ada"]}/discard', json={}, headers=acme.admin
        )

        assert discarded.status_code == 200, discarded.text
        assert {(e['producer']['kind'], e['state']) for e in discarded.json()['erasures']} == {
            ('person', 'erasing'),
            ('space', 'erasing'),
        }
        assert _days_from_now((await _row(client, gateway, legal['space']))['erase_at']) == 0

    async def test_one_space_may_be_deleted_now_and_the_rest_wait(self, client, acme, gateway, legal):
        await _remove(client, acme, legal['ada'])

        await client.post(
            f'/portal/orgs/{acme.org_id}/members/{legal["ada"]}/discard',
            json={'incarnation': legal['space']},
            headers=acme.admin,
        )

        assert _days_from_now((await _row(client, gateway, legal['space']))['erase_at']) == 0
        assert _days_from_now((await _feed(client, gateway, 'person', legal['ada']))[-1]['erase_at']) == 30

    async def test_a_member_who_deleted_a_space_is_still_a_current_member(self, client, acme, legal):
        await client.delete(f'/me/spaces/{legal["space"]}', headers=legal['session'])

        refused = await client.post(
            f'/portal/orgs/{acme.org_id}/members/{legal["ada"]}/discard', json={}, headers=acme.admin
        )

        assert refused.status_code == 409


class TestTheOtherRoads:
    async def test_an_account_deleted_takes_them_at_once(self, client, acme, gateway, legal):
        response = await client.delete('/portal/me', headers=legal['session'])
        assert response.status_code < 300, response.text

        row = await _row(client, gateway, legal['space'])

        assert (row['removed'], _days_from_now(row['erase_at'])) == (True, 0)
        assert await _rows_of(acme, legal['ada']) == []

    async def test_erased_on_request_after_their_removal_the_retention_is_over(self, client, acme, gateway, legal):
        await _remove(client, acme, legal['ada'])
        response = await client.post('/portal/erasure', json={'email': 'ada@acme.com'}, headers=acme.admin)
        assert response.status_code == 200, response.text

        assert _days_from_now((await _row(client, gateway, legal['space']))['erase_at']) == 0

    @pytest.mark.parametrize('verb', ['patch', 'delete'])
    async def test_the_directory_suspends_them_and_an_admins_removal_erases_them(
        self, client, acme, gateway, legal, verb
    ):
        """SCIM deprovisions by deactivating, whichever verb it sends: a person's VMs wait for the admin."""
        scim = {'Authorization': f'Bearer {SCIM_TOKEN}'}
        path = f'{SCIM}/Users/{legal["ada"]}'
        if verb == 'delete':
            response = await client.delete(path, headers=scim)
        else:
            body = {
                'schemas': ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
                'Operations': [{'op': 'replace', 'path': 'active', 'value': False}],
            }
            response = await client.patch(path, json=body, headers=scim)
        assert response.status_code < 300, response.text
        suspended = await _row(client, gateway, legal['space'])
        assert (suspended['active'], suspended['removed']) == (False, False)
        [listed] = await _listed(client, acme)
        assert (listed['id'], listed['active']) == (legal['space'], False)

        await _remove(client, acme, legal['ada'])

        assert (await _row(client, gateway, legal['space']))['removed'] is True
