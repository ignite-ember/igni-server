"""A person's scheduled runs in their cloud VM: bound by a live sign-in, held and announced after a revocation.

A scheduled task needs the VM's credential to call the model. The
gateway binds it with the person's own live session when a task needs it
(`occasion=scheduled_task`), which never undoes a revocation somebody
chose. A VM whose credential was revoked holds its runs; the node agent
reports that, and the person — never somebody removed — is told once,
until they sign in. A successful scheduled run keeps the credential from
expiring after 90 idle days; a bare renewal does not
(`docs/service-identity.md` §16).
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from cryptography.fernet import Fernet
import pytest
from sqlalchemy import select

from app.config import settings
from app.db.sql.models.vm_credential import VmCredential
from app.db.sql.notifications import NotificationsDB
from app.db.sql.schemas.notification import NotificationDraft
from app.db.sql.tenancy import TenantSessions
from app.security.producer import ProducerRef
from app.services.cloud.vm_credential_grants import VM_CREDENTIAL, VM_SIGN_IN
from app.services.cloud.volume_sizes import VolumeSizes
from tests.cloud_world import CloudOrg, platform
from tests.conftest import audit_rows, auth_header, make_token

pytestmark = pytest.mark.anyio

SCHEDULED = {'occasion': 'scheduled_task'}


@pytest.fixture(autouse=True)
def _encryption_key(monkeypatch):
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


async def _sign_in(client, session: str, **extra):
    return await client.post('/oauth/token', data={'grant_type': VM_SIGN_IN, 'subject_token': session, **extra})


async def _exchange(client, credential: str, **extra):
    return await client.post(
        '/oauth/token', data={'grant_type': VM_CREDENTIAL, 'vm_credential': credential, **extra}
    )


async def _person(client, acme: CloudOrg, email: str = 'ada@acme.com') -> tuple[str, str, str]:
    """A person whose VM is signed in: their id, session and VM credential."""
    user_id, _ = await acme.person(email)
    session = make_token(user_id, org_id=acme.org_id)
    response = await _sign_in(client, session)
    assert response.status_code == 200, response.text
    return user_id, session, response.json()['vm_credential']


async def _family(org_id: str, user_id: str) -> VmCredential:
    """The person's newest family."""
    async with TenantSessions().session_scope(org_id) as session:
        rows = await session.execute(
            select(VmCredential).where(VmCredential.producer_id == user_id).order_by(VmCredential.created_at.desc())
        )
        return rows.scalars().first()


async def _incarnation(acme: CloudOrg, user_id: str) -> str:
    found = await VolumeSizes.incarnation(acme.org_id, ProducerRef(kind='person', id=user_id))
    assert found
    return found


async def _wanted(client, acme: CloudOrg, user_id: str, *, incarnation: str, waiting: int = 2, headers=None):
    return await client.post(
        f'/platform/orgs/{acme.org_id}/producers/person/{user_id}/sign-in-wanted',
        json={'incarnation': incarnation, 'waiting': waiting},
        headers=headers if headers is not None else await platform(client),
    )


async def _sign_in_notes(client, session: str) -> list[dict]:
    listed = (await client.get('/notifications', headers=auth_header(session))).json()['notifications']
    return [n for n in listed if n['kind'] == 'cloud_sign_in']


async def _fresh_session(user_id: str, org_id: str) -> str:
    """A session made after the last withdrawal, whose watermark is the next whole second."""
    await asyncio.sleep(2.1)
    return make_token(user_id, org_id=org_id)


def _at(module: str, moment: datetime, monkeypatch) -> None:
    monkeypatch.setattr(f'{module}.datetime', type('At', (), {'now': staticmethod(lambda tz=None: moment)}))


class TestBindingForAScheduledTask:
    async def test_a_live_session_binds_the_vm_and_the_audit_says_why(self, client, acme):
        user_id, _ = await acme.person('ada@acme.com')

        response = await _sign_in(client, make_token(user_id, org_id=acme.org_id), **SCHEDULED)

        assert response.status_code == 200, response.text
        assert response.json()['vm_credential'].startswith(f'igvm1.{acme.org_id}.')
        family = await _family(acme.org_id, user_id)
        [row] = [r for r in audit_rows() if r['route'].endswith('/oauth/token') and r['target_id'] == family.id]
        assert row['detail'] == {'grant': 'vm_sign_in', 'occasion': 'scheduled_task'}
        assert row['actor_user_id'] == user_id

    async def test_the_persons_own_sign_in_is_audited_without_an_occasion(self, client, acme):
        user_id, _, _ = await _person(client, acme)

        family = await _family(acme.org_id, user_id)

        [row] = [r for r in audit_rows() if r['route'].endswith('/oauth/token') and r['target_id'] == family.id]
        assert row['detail'] == {'grant': 'vm_sign_in', 'occasion': None}

    async def test_nobody_signed_in_binds_nothing(self, client, acme):
        gateway = await platform(client)

        refusals = [
            await _sign_in(client, '', **SCHEDULED),
            await _sign_in(client, 'not-a-token', **SCHEDULED),
            await _sign_in(client, gateway['Authorization'].split()[1], organisation=acme.org_id, **SCHEDULED),
        ]

        assert [r.json()['error'] for r in refusals] == ['invalid_grant'] * 3

    async def test_a_session_from_an_api_key_binds_nothing(self, client, acme):
        _, headers = await acme.person('ada@acme.com')
        made = (await client.post('/portal/api-keys', json={'name': 'ci'}, headers=headers)).json()
        exchanged = await client.post(
            '/oauth/token',
            data={'grant_type': 'urn:igni:params:oauth:grant-type:api-key', 'api_key': made['api_key']},
        )

        response = await _sign_in(client, exchanged.json()['access_token'], **SCHEDULED)

        assert response.json()['error_description'] == 'a session from an API key cannot sign a VM in'

    async def test_a_removed_member_binds_nothing(self, client, acme):
        user_id, session, _ = await _person(client, acme)
        assert (await client.delete(f'/portal/team/{user_id}', headers=acme.admin)).status_code in (200, 204)

        response = await _sign_in(client, session, **SCHEDULED)

        assert response.json()['error'] == 'invalid_grant'

    async def test_an_unknown_occasion_is_a_bad_request(self, client, acme):
        user_id, _ = await acme.person('ada@acme.com')

        response = await _sign_in(client, make_token(user_id, org_id=acme.org_id), occasion='whenever')

        assert response.json()['error'] == 'invalid_request'


class TestRevocationStillRevokes:
    """A bind for a scheduled task never undoes a revocation somebody chose; the person's own sign-in does."""

    async def test_after_an_admin_revokes_only_the_person_signs_it_in_again(self, client, acme):
        user_id, session, credential = await _person(client, acme)
        family = await _family(acme.org_id, user_id)
        assert (await client.delete(f'/portal/vm-credentials/{family.id}', headers=acme.admin)).status_code == 204

        automatic = await _sign_in(client, session, **SCHEDULED)
        explicit = await _sign_in(client, session)

        assert (await _exchange(client, credential)).json()['error'] == 'invalid_grant'
        assert automatic.json()['error'] == 'invalid_grant'
        assert automatic.json()['reason'] == 'sign_in_required'
        assert explicit.status_code == 200, explicit.text

    async def test_after_the_person_revokes_it_themselves_too(self, client, acme):
        user_id, session, _ = await _person(client, acme)
        family = await _family(acme.org_id, user_id)
        await client.delete(f'/portal/vm-credentials/{family.id}', headers=auth_header(session))

        automatic = await _sign_in(client, session, **SCHEDULED)

        assert automatic.json()['reason'] == 'sign_in_required'

    async def test_after_reuse_too(self, client, acme):
        _, session, credential = await _person(client, acme)
        newer = (await _exchange(client, credential)).json()['vm_credential']
        await _exchange(client, newer)
        assert (await _exchange(client, credential)).json()['error'] == 'invalid_grant'

        automatic = await _sign_in(client, session, **SCHEDULED)

        assert automatic.json()['reason'] == 'sign_in_required'

    async def test_signing_out_revokes_and_a_new_sign_in_binds_again(self, client, acme):
        user_id, session, credential = await _person(client, acme)

        await client.post('/portal/me/revoke-sessions', headers=auth_header(session))
        stale = await _sign_in(client, session, **SCHEDULED)
        fresh = await _sign_in(client, await _fresh_session(user_id, acme.org_id), **SCHEDULED)

        assert (await _exchange(client, credential)).json()['error'] == 'invalid_grant'
        assert stale.json()['error'] == 'invalid_grant'
        assert fresh.status_code == 200, fresh.text

    async def test_a_working_family_is_replaced(self, client, acme):
        _, session, old = await _person(client, acme)

        again = await _sign_in(client, session, **SCHEDULED)

        assert again.status_code == 200
        assert (await _exchange(client, old)).json()['error'] == 'invalid_grant'


class TestTheGatewayAsksFirst:
    """Before handing the person's session to their VM for a scheduled task, the gateway asks igni server."""

    async def _check(self, client, acme: CloudOrg, user_id: str, headers=None):
        return await client.post(
            f'/platform/orgs/{acme.org_id}/producers/person/{user_id}/scheduled-sign-in/check',
            headers=headers if headers is not None else await platform(client),
        )

    async def test_a_signed_in_or_never_signed_in_person_may_be_bound(self, client, acme):
        fresh, _ = await acme.person('max@acme.com')
        signed_in, _, _ = await _person(client, acme)

        assert (await self._check(client, acme, fresh)).status_code == 204
        assert (await self._check(client, acme, signed_in)).status_code == 204

    async def test_after_signing_out_they_may(self, client, acme):
        user_id, session, _ = await _person(client, acme)
        await client.post('/portal/me/revoke-sessions', headers=auth_header(session))

        assert (await self._check(client, acme, user_id)).status_code == 204

    async def test_after_an_admin_revokes_they_may_not(self, client, acme):
        user_id, _, _ = await _person(client, acme)
        await client.delete(f'/portal/vm-credentials/{(await _family(acme.org_id, user_id)).id}', headers=acme.admin)

        response = await self._check(client, acme, user_id)

        assert response.status_code == 409
        assert response.json()['detail'].startswith('sign_in_required')

    async def test_a_removed_member_may_not(self, client, acme):
        user_id, _, _ = await _person(client, acme)
        await client.delete(f'/portal/team/{user_id}', headers=acme.admin)

        assert (await self._check(client, acme, user_id)).status_code == 404

    async def test_a_deactivated_member_may_not(self, client, acme):
        user_id, _, _ = await _person(client, acme)
        await client.patch(f'/portal/team/{user_id}/status', json={'status': 'deactivated'}, headers=acme.admin)

        assert (await self._check(client, acme, user_id)).status_code == 404

    async def test_only_a_platform_client_asks(self, client, acme):
        user_id, session, _ = await _person(client, acme)

        assert (await self._check(client, acme, user_id, headers=auth_header(session))).status_code == 401


class TestTheRunsWaitAndThePersonIsTold:
    async def test_a_revoked_vm_tells_its_person_once_with_the_sign_in_as_its_target(self, client, acme):
        user_id, session, _ = await _person(client, acme)
        await client.delete(f'/portal/vm-credentials/{(await _family(acme.org_id, user_id)).id}', headers=acme.admin)
        incarnation = await _incarnation(acme, user_id)

        first = await _wanted(client, acme, user_id, incarnation=incarnation, waiting=2)
        again = await _wanted(client, acme, user_id, incarnation=incarnation, waiting=3)

        assert first.json() == {'notified': True}
        assert again.json() == {'notified': False}
        [note] = await _sign_in_notes(client, session)
        assert note['source'] == 'igni'
        assert note['target'] == {'page': 'cloud_sign_in', 'params': {'org_id': acme.org_id}}
        assert note['title'] == 'Your scheduled tasks are waiting for you to sign in'
        assert note['body'] == '2 scheduled tasks in your cloud igni run once you sign in again.'
        assert note['read_at'] is None

    async def test_signing_in_again_withdraws_it_and_a_later_revocation_tells_again(self, client, acme):
        user_id, session, _ = await _person(client, acme)
        await client.delete(f'/portal/vm-credentials/{(await _family(acme.org_id, user_id)).id}', headers=acme.admin)
        incarnation = await _incarnation(acme, user_id)
        await _wanted(client, acme, user_id, incarnation=incarnation, waiting=1)

        assert (await _sign_in(client, session)).status_code == 200
        [withdrawn] = await _sign_in_notes(client, session)
        await client.delete(f'/portal/vm-credentials/{(await _family(acme.org_id, user_id)).id}', headers=acme.admin)
        told = await _wanted(client, acme, user_id, incarnation=incarnation, waiting=1)

        assert withdrawn['read_at'] is not None
        assert told.json() == {'notified': True}
        notes = await _sign_in_notes(client, session)
        assert [n['read_at'] is None for n in notes] == [True, False]
        assert notes[0]['body'] == 'One scheduled task in your cloud igni runs once you sign in again.'

    async def test_their_machines_are_woken_for_it(self, client, acme, monkeypatch):
        woken: list[set[str]] = []

        async def wake(_self, user_ids, *, cursor=''):
            woken.append(set(user_ids))

        monkeypatch.setattr('app.services.notifications.nudge.Nudger.wake', wake)
        user_id, _, _ = await _person(client, acme)
        await client.delete(f'/portal/vm-credentials/{(await _family(acme.org_id, user_id)).id}', headers=acme.admin)

        await _wanted(client, acme, user_id, incarnation=await _incarnation(acme, user_id))

        assert woken == [{user_id}]

    async def test_signing_in_withdraws_nothing_else(self, client, acme):
        user_id, session, _ = await _person(client, acme)
        for source, kind in (('igni', 'something_else'), ('igni.artifacts', 'cloud_sign_in')):
            draft = NotificationDraft(source=source, source_client_id='x', kind=kind, title='t', event_key=kind)
            await NotificationsDB().tell(org_id=acme.org_id, user_ids=[user_id], draft=draft)

        await _sign_in(client, session)

        listed = (await client.get('/notifications', headers=auth_header(session))).json()['notifications']
        assert sorted((n['source'], n['read_at'] is None) for n in listed) == [
            ('igni', True),
            ('igni.artifacts', True),
        ]

    async def test_a_signed_in_person_is_not_told(self, client, acme):
        user_id, session, _ = await _person(client, acme)

        response = await _wanted(client, acme, user_id, incarnation=await _incarnation(acme, user_id))

        assert response.json() == {'notified': False}
        assert await _sign_in_notes(client, session) == []

    async def test_a_removed_member_is_told_nothing(self, client, acme):
        user_id, _, _ = await _person(client, acme)
        incarnation = await _incarnation(acme, user_id)
        assert (await client.delete(f'/portal/team/{user_id}', headers=acme.admin)).status_code in (200, 204)

        response = await _wanted(client, acme, user_id, incarnation=incarnation)

        assert response.status_code == 404
        async with TenantSessions().session_scope(acme.org_id) as db:
            rows = (await db.execute(select(VmCredential.revoked_reason))).scalars().all()
        assert rows == ['signed_out_or_removed']

    async def test_a_deactivated_member_is_told_nothing(self, client, acme):
        user_id, _, _ = await _person(client, acme)
        incarnation = await _incarnation(acme, user_id)
        await client.patch(f'/portal/team/{user_id}/status', json={'status': 'deactivated'}, headers=acme.admin)

        assert (await _wanted(client, acme, user_id, incarnation=incarnation)).status_code == 404

    async def test_another_life_of_the_vm_is_told_nothing(self, client, acme):
        user_id, session, _ = await _person(client, acme)
        await client.post('/portal/me/revoke-sessions', headers=auth_header(session))

        response = await _wanted(client, acme, user_id, incarnation='an-earlier-membership')

        assert response.status_code == 404

    async def test_a_person_whose_group_is_local_only_is_told_nothing(self, client, acme):
        group = await acme.group('Legal')
        user_id, _ = await acme.person('ada@acme.com', group_id=group)
        patched = await client.patch(f'/portal/groups/{group}', json={'mode': 'local'}, headers=acme.admin)
        assert patched.status_code == 200, patched.text

        response = await _wanted(client, acme, user_id, incarnation=await _incarnation(acme, user_id))

        assert response.status_code == 409
        assert response.json()['detail'].startswith('group_local_only')

    async def test_only_a_platform_client_reports_it(self, client, acme):
        user_id, session, _ = await _person(client, acme)

        response = await _wanted(
            client, acme, user_id, incarnation=await _incarnation(acme, user_id), headers=auth_header(session)
        )

        assert response.status_code == 401


class TestIdleExpiryCountsScheduledUse:
    """A person's family moves its idle clock on a client or a successful scheduled run, not a bare renewal."""

    async def _renewed_on_day(self, client, credential: str, day: int, monkeypatch, **extra) -> str:
        _at('app.db.sql.vm_credentials', datetime.now(timezone.utc) + timedelta(days=day), monkeypatch)
        _at('app.services.cloud.vm_credential_grants', datetime.now(timezone.utc) + timedelta(days=day), monkeypatch)
        response = await _exchange(client, credential, **extra)
        assert response.status_code == 200, response.text
        return response.json()['vm_credential']

    async def test_a_successful_scheduled_run_keeps_it_working(self, client, acme, monkeypatch):
        _, _, credential = await _person(client, acme)
        credential = await self._renewed_on_day(client, credential, 60, monkeypatch, use='scheduled_run')

        _at('app.services.cloud.vm_credential_grants', datetime.now(timezone.utc) + timedelta(days=120), monkeypatch)
        response = await _exchange(client, credential, use='none')

        assert response.status_code == 200, response.text

    async def test_a_client_keeps_it_working(self, client, acme, monkeypatch):
        _, _, credential = await _person(client, acme)
        credential = await self._renewed_on_day(client, credential, 60, monkeypatch, use='client')

        _at('app.services.cloud.vm_credential_grants', datetime.now(timezone.utc) + timedelta(days=120), monkeypatch)

        assert (await _exchange(client, credential, use='none')).status_code == 200

    async def test_renewals_around_a_failed_run_do_not(self, client, acme, monkeypatch):
        user_id, _, credential = await _person(client, acme)
        credential = await self._renewed_on_day(client, credential, 60, monkeypatch, use='none')

        _at('app.services.cloud.vm_credential_grants', datetime.now(timezone.utc) + timedelta(days=91), monkeypatch)
        response = await _exchange(client, credential, use='none')

        assert '90 days' in response.json()['error_description']
        assert (await _family(acme.org_id, user_id)).revoked_reason == 'idle'

    async def test_an_exchange_that_names_no_use_counts_as_before(self, client, acme, monkeypatch):
        _, _, credential = await _person(client, acme)
        credential = await self._renewed_on_day(client, credential, 60, monkeypatch)

        _at('app.services.cloud.vm_credential_grants', datetime.now(timezone.utc) + timedelta(days=120), monkeypatch)

        assert (await _exchange(client, credential)).status_code == 200

    async def test_a_bare_renewal_does_not_move_last_used(self, client, acme):
        user_id, _, credential = await _person(client, acme)

        assert (await _exchange(client, credential, use='none')).status_code == 200

        assert (await _family(acme.org_id, user_id)).last_used_at is None

    async def test_a_lost_reply_retried_counts_only_with_a_use(self, client, acme):
        user_id, _, credential = await _person(client, acme)
        await _exchange(client, credential, use='none')

        retry = await _exchange(client, credential, use='none')

        assert retry.status_code == 200
        assert (await _family(acme.org_id, user_id)).last_used_at is None

    async def test_an_apps_bare_renewal_still_counts(self, client, acme):
        app = await acme.app()
        gateway = await platform(client)
        await client.post(f'/portal/apps/{app.client_id}/vm-credential', headers=acme.admin)
        picked = await client.post(
            f'/platform/orgs/{acme.org_id}/producers/app/{app.client_id}/vm-credential/pickup', headers=gateway
        )

        assert (await _exchange(client, picked.json()['vm_credential'], use='none')).status_code == 200

        assert (await _family(acme.org_id, app.client_id)).last_used_at is not None

    async def test_an_unknown_use_is_a_bad_request(self, client, acme):
        _, _, credential = await _person(client, acme)

        assert (await _exchange(client, credential, use='often')).json()['error'] == 'invalid_request'
