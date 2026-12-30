"""A person's further spaces reach Fleet, and their VMs work as the person (`docs/service-identity.md` §17.7).

The producers feed lists each further space as `space:<id>` owned by
`person:<id>`, on the profile it runs on, under its person's standing and
legal hold. The space's VM signs in with the person's session naming
`space`; its credential buys their session carrying the space, so igni in
it gets their group pack, approvals and secrets, and what it does is
recorded with the space beside the person. Its waiting scheduled runs reach
the person's notifications naming the space.
"""

from __future__ import annotations

from cryptography.fernet import Fernet
import pytest
from sqlalchemy import select, text

from app.config import settings
from app.db.sql.models.vm_credential import SIGNED_OUT, VmCredential
from app.db.sql.subject_access_created import CreatedThingsDB
from app.db.sql.tenancy import TenantSessions
from app.security.producer import ProducerRef
from app.services.auth.jwt_service import JWTService, TokenUse
from app.services.cloud.producer_feed import ProducerFeed
from app.services.cloud.vm_credential_grants import VM_CREDENTIAL, VM_SIGN_IN
from app.services.cloud.volume_sizes import VolumeSizes
from tests.cloud_world import CloudOrg, platform, shared_plane
from tests.conftest import audit_rows, auth_header, make_token

pytestmark = pytest.mark.anyio


@pytest.fixture(autouse=True)
def secret_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def gateway(client) -> dict[str, str]:
    return await platform(client)


async def _profile(client, org: CloudOrg, name: str, **fields: object) -> str:
    body = {'name': name, 'memory_mib': 4096, 'vcpus': 1, 'idle_before_pause_s': 60, **fields}
    response = await client.post(f'/portal/orgs/{org.org_id}/vm-profiles', json=body, headers=org.admin)
    assert response.status_code == 201, response.text
    return str(response.json()['id'])


async def _allow(client, org: CloudOrg, group_id: str, profile_ids: list[str], max_spaces: int = 3) -> None:
    response = await client.put(
        f'/portal/orgs/{org.org_id}/groups/{group_id}/space-profiles',
        json={'profile_ids': profile_ids, 'max_spaces': max_spaces},
        headers=org.admin,
    )
    assert response.status_code == 200, response.text


async def _make(client, session: dict[str, str], name: str, profile_id: str) -> dict:
    response = await client.post('/me/spaces', json={'name': name, 'profile_id': profile_id}, headers=session)
    assert response.status_code == 201, response.text
    return dict(response.json())


async def _feed(client, gateway, kind: str, producer_id: str) -> list[dict]:
    response = await client.get('/platform/producers', params={'limit': 1000}, headers=gateway)
    assert response.status_code == 200, response.text
    return [row for row in response.json()['producers'] if row['producer'] == {'kind': kind, 'id': producer_id}]


async def _sign_in(client, session: str, **extra):
    return await client.post('/oauth/token', data={'grant_type': VM_SIGN_IN, 'subject_token': session, **extra})


async def _exchange(client, credential: str):
    return await client.post('/oauth/token', data={'grant_type': VM_CREDENTIAL, 'vm_credential': credential})


def _claims(token: str):
    tokens = JWTService()
    claims = tokens.verify(token, audience=tokens.issuer, use=TokenUse.SESSION)
    assert claims is not None
    return claims


@pytest.fixture
async def legal(client, acme) -> dict:
    """Legal lists Large and Docker box, three spaces each; Ada, in it, keeps "Research" on Docker box."""
    group = await acme.group('Legal')
    large = await _profile(client, acme, 'Large', memory_mib=8192, vcpus=4)
    docker = await _profile(client, acme, 'Docker box', docker=True, terminal=True)
    await _allow(client, acme, group, [large, docker])
    ada, session = await acme.person('ada@acme.com', group)
    research = await _make(client, session, 'Research', docker)
    return {
        'group': group,
        'large': large,
        'docker': docker,
        'ada': ada,
        'session': session,
        'token': make_token(ada, org_id=acme.org_id),
        'space': research['id'],
    }


@pytest.fixture
async def signed_in(client, legal) -> dict:
    """Research's VM signed in with Ada's session: its credential and the session it bought."""
    response = await _sign_in(client, legal['token'], space=legal['space'])
    assert response.status_code == 200, response.text
    body = response.json()
    return {**legal, 'credential': body['vm_credential'], 'vm': auth_header(body['access_token'])}


class TestTheFeed:
    async def test_a_second_space_is_listed_with_its_person_and_its_profile(self, client, gateway, legal):
        [row] = await _feed(client, gateway, 'space', legal['space'])

        assert row['owner'] == {'kind': 'person', 'id': legal['ada']}
        assert (row['incarnation'], row['active'], row['inactive_reason'], row['removed']) == (
            legal['space'],
            True,
            None,
            False,
        )
        assert (row['profile']['profile_name'], row['profile']['docker']) == ('Docker box', True)

    async def test_the_default_space_is_the_persons_own_row_alone(self, client, gateway, legal):
        rows = (await client.get('/platform/producers', params={'limit': 1000}, headers=gateway)).json()['producers']
        hers = [
            r
            for r in rows
            if r['producer']['id'] == legal['ada'] or r['owner'] == {'kind': 'person', 'id': legal['ada']}
        ]

        assert sorted((r['producer']['kind'], r['producer']['id']) for r in hers) == sorted(
            [('person', legal['ada']), ('space', legal['space'])]
        )

    async def test_a_profile_no_longer_offered_moves_it_to_the_groups_own(self, client, acme, gateway, legal):
        await _allow(client, acme, legal['group'], [legal['large']])

        assert await ProducerFeed().drain() > 0
        row = (await _feed(client, gateway, 'space', legal['space']))[-1]
        assert row['profile']['profile_name'] != 'Docker box'
        assert row['profile']['docker'] is False

    async def test_a_local_only_group_lists_it_inactive_and_says_why(self, client, acme, gateway, legal):
        response = await client.patch(f'/portal/groups/{legal["group"]}', json={'mode': 'local'}, headers=acme.admin)
        assert response.status_code == 200, response.text

        row = (await _feed(client, gateway, 'space', legal['space']))[-1]
        assert (row['active'], row['inactive_reason']) == (False, 'group_local_only')

    async def test_a_deactivated_person_has_it_inactive(self, client, acme, gateway, legal):
        response = await client.patch(
            f'/portal/team/{legal["ada"]}/status', json={'status': 'deactivated'}, headers=acme.admin
        )
        assert response.status_code == 200, response.text

        row = (await _feed(client, gateway, 'space', legal['space']))[-1]
        assert (row['active'], row['removed']) == (False, False)

    async def test_a_legal_hold_on_the_person_holds_it(self, client, acme, gateway, legal):
        await client.put(
            f'/portal/orgs/{acme.org_id}/legal-holds/{legal["ada"]}', json={'reason': 'R'}, headers=acme.admin
        )

        assert (await _feed(client, gateway, 'space', legal['space']))[-1]['legal_hold'] is True

    async def test_a_deleted_space_is_removed_and_erased_at_once(self, client, gateway, legal):
        assert await _feed(client, gateway, 'space', legal['space'])
        deleted = await client.delete(f'/me/spaces/{legal["space"]}', headers=legal['session'])
        assert deleted.status_code == 204, deleted.text

        row = (await _feed(client, gateway, 'space', legal['space']))[-1]
        assert (row['removed'], row['owner']) == (True, {'kind': 'person', 'id': legal['ada']})
        assert row['erase_at'] is not None

    async def test_a_person_removed_has_them_removed_too(self, client, acme, gateway, legal):
        """With their own VM, and as long kept (§17.8, `test_admins_see_and_erase_peoples_spaces.py`)."""
        assert await _feed(client, gateway, 'space', legal['space'])
        response = await client.delete(f'/portal/team/{legal["ada"]}', headers=acme.admin)
        assert response.status_code < 300, response.text

        row = (await _feed(client, gateway, 'space', legal['space']))[-1]
        assert (row['removed'], row['active'], row['owner']) == (True, False, {'kind': 'person', 'id': legal['ada']})

    async def test_the_platform_may_ask_after_it(self, client, acme, gateway, legal):
        """A producer route the node agent calls knows the space, as it knows an app's."""
        response = await client.post(
            f'/platform/orgs/{acme.org_id}/producers/space/{legal["space"]}/commands/pull', headers=gateway
        )

        assert response.status_code == 200, response.text

    async def test_it_is_never_erased_for_inactivity(self, client, acme, gateway, legal):
        response = await client.post(
            f'/platform/orgs/{acme.org_id}/producers/space/{legal["space"]}/vm-resets/check',
            json={'incarnation': legal['space']},
            headers=gateway,
        )

        assert response.status_code == 409
        assert 'never erased for inactivity' in response.json()['detail']


class TestNoChangeEscapesTheFeed:
    """Each change, numbered by the marks it made: a reconcile afterwards finds nothing left."""

    @staticmethod
    async def _escaped() -> int:
        assert await ProducerFeed().drain() > 0, 'the change changed no producer: the test proves nothing'
        return await ProducerFeed().reconcile()

    async def test_making_one(self, client, acme, legal):
        await ProducerFeed().drain()
        await _make(client, legal['session'], 'Second', legal['large'])
        assert await self._escaped() == 0

    async def test_picking_another_profile(self, client, legal):
        await ProducerFeed().drain()
        changed = await client.patch(
            f'/me/spaces/{legal["space"]}', json={'profile_id': legal['large']}, headers=legal['session']
        )
        assert changed.status_code == 200, changed.text
        assert await self._escaped() == 0

    async def test_the_group_no_longer_offering_its_profile(self, client, acme, legal):
        await ProducerFeed().drain()
        await _allow(client, acme, legal['group'], [legal['large']])
        assert await self._escaped() == 0

    async def test_the_person_moving_group(self, client, acme, legal):
        sales = await acme.group('Sales')
        await ProducerFeed().drain()
        moved = await client.post(f'/portal/groups/{sales}/members', json={'user_id': legal['ada']}, headers=acme.admin)
        assert moved.status_code == 200, moved.text
        assert await self._escaped() == 0

    async def test_the_person_deactivated(self, client, acme, legal):
        await ProducerFeed().drain()
        await client.patch(f'/portal/team/{legal["ada"]}/status', json={'status': 'deactivated'}, headers=acme.admin)
        assert await self._escaped() == 0

    async def test_deleting_it(self, client, legal):
        await ProducerFeed().drain()
        await client.delete(f'/me/spaces/{legal["space"]}', headers=legal['session'])
        assert await self._escaped() == 0


class TestTheVmCredential:
    async def test_it_buys_the_persons_session_carrying_the_space(self, client, acme, signed_in):
        claims = _claims(signed_in['vm']['Authorization'].removeprefix('Bearer '))

        assert (claims.sub, claims.kind, claims.org) == (signed_in['ada'], 'person', acme.org_id)
        assert (claims.space, claims.space_name, claims.inc) == (signed_in['space'], 'Research', signed_in['space'])
        assert claims.group == signed_in['group']

    async def test_renewing_buys_the_same(self, client, signed_in):
        renewed = await _exchange(client, signed_in['credential'])

        assert renewed.status_code == 200, renewed.text
        claims = _claims(renewed.json()['access_token'])
        assert (claims.sub, claims.space, claims.inc) == (signed_in['ada'], signed_in['space'], signed_in['space'])

    async def test_its_sign_in_is_recorded_with_the_space(self, client, signed_in):
        [row] = [
            r
            for r in audit_rows()
            if r['route'].endswith('/oauth/token') and (r['detail'] or {}).get('space_id') == signed_in['space']
        ]
        assert row['actor_user_id'] == signed_in['ada']
        assert row['detail'] == {'grant': 'vm_sign_in', 'occasion': None, 'space_id': signed_in['space']}

    async def test_the_persons_own_vm_signs_in_without_a_space_as_before(self, client, legal):
        response = await _sign_in(client, legal['token'])

        assert response.status_code == 200, response.text
        claims = _claims(response.json()['access_token'])
        assert (claims.space, claims.space_name) == (None, None)
        assert claims.inc not in (None, legal['space'])

    async def test_another_persons_space_is_refused(self, client, acme, legal):
        max_id, _ = await acme.person('max@acme.com', legal['group'])

        response = await _sign_in(client, make_token(max_id, org_id=acme.org_id), space=legal['space'])

        assert response.status_code == 400
        assert response.json()['error'] == 'invalid_grant'

    async def test_the_default_space_is_refused(self, client, legal):
        spaces = (await client.get('/me/cloud', headers=legal['session'])).json()['spaces']
        default = next(s['id'] for s in spaces if s['is_default'])

        response = await _sign_in(client, legal['token'], space=default)

        assert (response.status_code, response.json()['error']) == (400, 'invalid_grant')

    async def test_a_local_only_group_refuses_its_sign_in_and_its_renewal(self, client, acme, signed_in):
        await client.patch(f'/portal/groups/{signed_in["group"]}', json={'mode': 'local'}, headers=acme.admin)

        signing = await _sign_in(client, signed_in['token'], space=signed_in['space'])
        renewing = await _exchange(client, signed_in['credential'])

        for refused in (signing, renewing):
            assert refused.status_code == 400
            assert refused.json()['reason'] == 'group_local_only'

    async def test_a_deactivated_person_cannot_renew_it(self, client, acme, signed_in):
        await client.patch(
            f'/portal/team/{signed_in["ada"]}/status', json={'status': 'deactivated'}, headers=acme.admin
        )

        refused = await _exchange(client, signed_in['credential'])

        assert (refused.status_code, refused.json()['error']) == (400, 'invalid_grant')

    async def test_a_person_gone_by_another_road_cannot_renew_it_and_its_family_says_why(self, client, acme, signed_in):
        """Their membership ended where nothing revoked the family first: the renewal itself refuses, and revokes."""
        async with shared_plane() as db:
            await db.execute(
                text("UPDATE org_memberships SET status = 'removed' WHERE user_id = :u AND org_id = :o"),
                {'u': signed_in['ada'], 'o': acme.org_id},
            )
            await db.commit()

        refused = await _exchange(client, signed_in['credential'])

        assert (refused.status_code, refused.json()['error']) == (400, 'invalid_grant')
        async with TenantSessions().session_scope(acme.org_id) as session:
            reasons = (
                (
                    await session.execute(
                        select(VmCredential.revoked_reason).where(VmCredential.producer_id == signed_in['space'])
                    )
                )
                .scalars()
                .all()
            )
        assert reasons == [SIGNED_OUT]

    async def test_a_deleted_space_cannot_renew_it_nor_use_its_session(self, client, signed_in):
        await client.delete(f'/me/spaces/{signed_in["space"]}', headers=signed_in['session'])

        refused = await _exchange(client, signed_in['credential'])
        used = await client.get('/me/mcp-approvals', headers=signed_in['vm'])

        assert (refused.status_code, refused.json()['error']) == (400, 'invalid_grant')
        assert used.status_code == 401

    async def test_the_person_sees_and_revokes_it_among_their_own(self, client, signed_in):
        listed = (await client.get('/portal/vm-credentials', headers=signed_in['session'])).json()['credentials']
        [mine] = [c for c in listed if c['producer'] == {'kind': 'space', 'id': signed_in['space']}]

        revoked = await client.delete(f'/portal/vm-credentials/{mine["credential_id"]}', headers=signed_in['session'])

        assert revoked.status_code == 204, revoked.text
        assert (await _exchange(client, signed_in['credential'])).status_code == 400

    async def test_signing_out_everywhere_stops_it(self, client, signed_in):
        response = await client.post('/portal/me/revoke-sessions', headers=signed_in['session'])
        assert response.status_code < 300, response.text

        assert (await _exchange(client, signed_in['credential'])).status_code == 400


class TestTheVmActsAsThePerson:
    async def test_it_gets_the_persons_pack_with_the_spaces_workspace(self, client, acme, signed_in):
        locked = await _profile(client, acme, 'Locked', terminal=False, files=False)
        await _allow(client, acme, signed_in['group'], [signed_in['large'], locked])
        moved = await client.patch(
            f'/me/spaces/{signed_in["space"]}', json={'profile_id': locked}, headers=signed_in['session']
        )
        assert moved.status_code == 200, moved.text

        theirs = (await client.get('/portal/me/group/pack', headers=signed_in['session'])).json()
        in_space = (await client.get('/portal/me/group/pack', headers=signed_in['vm'])).json()

        assert (in_space['group_id'], in_space['entries']) == (theirs['group_id'], theirs['entries'])
        assert theirs['workspace'] == {'terminal': True, 'files': True}
        assert in_space['workspace'] == {'terminal': False, 'files': False}

    async def test_an_approval_made_there_is_the_persons_and_names_the_space(self, client, signed_in):
        approved = await client.post(
            '/me/mcp-approvals', json={'server': 'github', 'source': '/workspace/.mcp.json'}, headers=signed_in['vm']
        )
        theirs = (await client.get('/me/mcp-approvals', headers=signed_in['session'])).json()['approvals']

        assert approved.status_code == 200, approved.text
        assert [a['server'] for a in theirs] == ['github']
        [row] = [r for r in audit_rows(method='POST') if r['route'] == '/v1/me/mcp-approvals']
        assert (row['actor_user_id'], row['detail']) == (signed_in['ada'], {'space_id': signed_in['space']})

    async def test_its_session_is_no_desktop_session(self, client, signed_in):
        response = await client.get('/me/vm-profiles', headers=signed_in['vm'])

        assert response.status_code == 403

    async def test_it_cannot_pull_the_persons_events(self, client, signed_in):
        """Her events are her desktop's or her own VM's; the space's reach it through the gateway."""
        from app.security.producer import OWN_SESSION_ONLY

        from_the_space = await client.post('/me/events/pull', headers=signed_in['vm'])
        from_her_desktop = await client.post('/me/events/pull', headers=signed_in['session'])

        assert (from_the_space.status_code, from_the_space.json()['detail']) == (403, OWN_SESSION_ONLY)
        assert from_her_desktop.status_code == 200, from_her_desktop.text


class TestAnEventReachesThePerson:
    @staticmethod
    async def _wanted(client, acme: CloudOrg, space_id: str, gateway, *, incarnation: str | None = None):
        return await client.post(
            f'/platform/orgs/{acme.org_id}/producers/space/{space_id}/sign-in-wanted',
            json={'incarnation': incarnation or space_id, 'waiting': 2},
            headers=gateway,
        )

    @staticmethod
    async def _notes(client, session: dict[str, str]) -> list[dict]:
        listed = (await client.get('/notifications', headers=session)).json()['notifications']
        return [n for n in listed if n['kind'] == 'cloud_sign_in']

    async def test_runs_waiting_in_a_space_tell_its_person_naming_it(self, client, acme, gateway, legal):
        response = await self._wanted(client, acme, legal['space'], gateway)

        assert response.json() == {'notified': True}
        [note] = await self._notes(client, legal['session'])
        assert note['title'] == 'Your scheduled tasks in Research are waiting for you to sign in'
        assert note['body'] == '2 scheduled tasks in your space Research run once you sign in again.'
        assert note['target'] == {
            'page': 'cloud_sign_in',
            'params': {'org_id': acme.org_id, 'space_id': legal['space']},
        }

    async def test_signing_in_the_space_reads_its_note_and_not_her_own_vms(self, client, acme, gateway, legal):
        await self._wanted(client, acme, legal['space'], gateway)
        own = await client.post(
            f'/platform/orgs/{acme.org_id}/producers/person/{legal["ada"]}/sign-in-wanted',
            json={
                'incarnation': await VolumeSizes.incarnation(acme.org_id, ProducerRef(kind='person', id=legal['ada']))
            },
            headers=gateway,
        )
        assert own.json() == {'notified': True}, own.text

        await _sign_in(client, legal['token'], space=legal['space'])

        unread = [n for n in await self._notes(client, legal['session']) if n['read_at'] is None]
        assert [n['target']['params'].get('space_id') for n in unread] == [None]

    async def test_a_signed_in_space_tells_nobody(self, client, acme, gateway, signed_in):
        response = await self._wanted(client, acme, signed_in['space'], gateway)

        assert response.json() == {'notified': False}

    async def test_an_apps_space_or_another_life_is_not_found(self, client, acme, gateway, legal):
        app = await acme.app()
        declared = await client.put(f'/apps/{app.client_id}/spaces/customer-1', headers=await acme.app_token(app))
        assert declared.status_code == 201, declared.text

        apps = await self._wanted(client, acme, declared.json()['space_id'], gateway)
        old_life = await self._wanted(client, acme, legal['space'], gateway, incarnation='an-old-life')

        assert (apps.status_code, old_life.status_code) == (404, 404)

    async def test_a_local_only_group_is_a_conflict(self, client, acme, gateway, legal):
        await client.patch(f'/portal/groups/{legal["group"]}', json={'mode': 'local'}, headers=acme.admin)

        assert (await self._wanted(client, acme, legal['space'], gateway)).status_code == 409

    async def test_the_gateway_may_bind_it_for_a_scheduled_task_until_she_revokes_it(
        self, client, acme, gateway, signed_in
    ):
        check = f'/platform/orgs/{acme.org_id}/producers/space/{signed_in["space"]}/scheduled-sign-in/check'
        before = await client.post(check, headers=gateway)
        listed = (await client.get('/portal/vm-credentials', headers=signed_in['session'])).json()['credentials']
        mine = next(c for c in listed if c['producer']['kind'] == 'space')
        await client.delete(f'/portal/vm-credentials/{mine["credential_id"]}', headers=signed_in['session'])
        after = await client.post(check, headers=gateway)

        assert (before.status_code, after.status_code) == (204, 409)


class TestTheirData:
    async def test_the_export_holds_their_spaces_feed_row_and_credential(self, client, acme, signed_in):
        await ProducerFeed().drain()

        created = await CreatedThingsDB().things_they_created(org_id=acme.org_id, user_id=signed_in['ada'])

        feed = [(r.producer_kind, r.producer_id, r.owner_user_id) for r in created.producer_feed]
        assert ('space', signed_in['space'], signed_in['ada']) in feed
        assert ('space', signed_in['space']) in [(r.producer_kind, r.producer_id) for r in created.vm_credentials]
