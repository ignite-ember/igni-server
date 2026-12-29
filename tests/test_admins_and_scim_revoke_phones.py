"""SRV-8: an organisation's admins, and its identity provider, revoke phones (docs/devices.md).

A lost phone, or a leaver's, could sign until its owner removed it. Now an
admin lists the organisation's phones and revokes any of them
(`/v1/portal/devices`), and the three ways a person stops being a member
revoke all of theirs: an admin deactivating them, the identity provider
deprovisioning them over SCIM, and an admin removing them. What "can no
longer sign" means is what services read: a revoked phone's keys leave the
key set (SRV-2), so a decision it signs from then on does not verify there.

A decision signed before stays valid: the device row and its keys are kept,
and nothing here touches what a service already recorded.
"""

from __future__ import annotations

from datetime import datetime, timezone
import uuid

import pytest
from sqlalchemy import select

from app.api.base_v1.schema.devices import Jwk
from app.config import settings
from app.db.sql.devices import DevicesDB
from app.db.sql.models.device import Device, DeviceKey
from app.db.sql.tenancy import TenantSessions
from app.security.api_key_sessions import REFUSED as API_KEY_SESSION_REFUSED
from app.security.scim_token import SCIM_ACTOR
from app.services.auth.jwt_service import JWTService
from app.services.devices.binding import DeviceBinding
from tests.conftest import add_member, audit_rows, auth_header, create_org, create_user, make_token
from tests.device_attestations import PhoneKeys
from tests.registered_service import RegisteredService

pytestmark = pytest.mark.anyio

SCIM = 'http://test/scim/v2'
SCIM_TOKEN = 'scim-token-for-tests'
PATCH_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'


@pytest.fixture(autouse=True)
def _scim_configured(monkeypatch):
    monkeypatch.setattr(settings, 'scim_token', SCIM_TOKEN)


@pytest.fixture
async def acme(db):
    await create_user(db, user_id='ada', email='ada@acme.test', full_name='Ada Admin')
    await create_user(db, user_id='max', email='max@acme.test', full_name='Max Member')
    await create_user(db, user_id='sam', email='sam@acme.test', full_name='Sam Second')
    org = await create_org(db, owner_user_id='ada', slug='acme', display_name='Acme', domains=('acme.test',))
    await add_member(db, str(org.id), 'max')
    await add_member(db, str(org.id), 'sam')
    await create_user(db, user_id='gus', email='gus@globex.test', full_name='Gus Globex')
    globex = await create_org(db, owner_user_id='gus', slug='globex', display_name='Globex')
    service = RegisteredService()
    await service.approve(in_orgs=(str(org.id),))
    return {'org': str(org.id), 'globex': str(globex.id), 'service': service}


async def _phone(org_id: str, user_id: str, *, name: str = 'iPhone') -> str:
    """A phone as SRV-1 keeps one: the device and its two keys, each by its thumbprint."""
    jwks = PhoneKeys().jwks()
    device_id = f'dev_{uuid.uuid4().hex[:16]}'
    added = await DevicesDB().add(
        org_id,
        Device(
            id=device_id,
            user_id=user_id,
            platform='ios',
            name=name,
            attestation='apple-app-attest',
            attested=True,
            security_level='app-attest',
            created_at=datetime.now(timezone.utc),
        ),
        [
            DeviceKey(device_id=device_id, role=role, kid=DeviceBinding.thumbprint(Jwk(**jwk)), x=jwk['x'], y=jwk['y'])
            for role, jwk in jwks.items()
        ],
    )
    assert added
    return device_id


def _admin(world) -> dict[str, str]:
    return auth_header(make_token('ada', org_id=world['org']))


async def _devices(client, world, **params) -> list[dict]:
    response = await client.get('/portal/devices', headers=_admin(world), params=params)
    assert response.status_code == 200, response.text
    return response.json()['devices']


async def _key_devices(client, world, user_id: str) -> set[str]:
    """The phones whose keys a service verifies this person's decisions with (SRV-2)."""
    token = await client.post(
        '/oauth/token', data=world['service'].authenticated('client_credentials', organisation=world['org'])
    )
    assert token.status_code == 200, token.text
    response = await client.get(
        f'/directory/people/{user_id}/device-keys', headers=auth_header(token.json()['access_token'])
    )
    assert response.status_code == 200, response.text
    return {key['device_id'] for key in response.json()['keys']}


def _scim() -> dict[str, str]:
    return {'Authorization': f'Bearer {SCIM_TOKEN}'}


def _active(value: bool) -> dict:
    return {'schemas': [PATCH_SCHEMA], 'Operations': [{'op': 'replace', 'path': 'active', 'value': value}]}


class TestAnAdminSeesTheOrganisationsPhones:
    async def test_everybodys_active_phones_oldest_first(self, client, acme):
        first = await _phone(acme['org'], 'max', name='Max’s iPhone')
        second = await _phone(acme['org'], 'sam', name='Sam’s Pixel')

        devices = await _devices(client, acme)

        assert [(d['id'], d['user_id'], d['name']) for d in devices] == [
            (first, 'max', 'Max’s iPhone'),
            (second, 'sam', 'Sam’s Pixel'),
        ]
        assert devices[0]['security_level'] == 'app-attest'
        assert devices[0]['revoked_at'] is None and devices[0]['revoked_by'] is None

    async def test_one_persons_phones(self, client, acme):
        await _phone(acme['org'], 'max')
        sams = await _phone(acme['org'], 'sam')

        assert [d['id'] for d in await _devices(client, acme, user_id='sam')] == [sams]

    async def test_revoked_phones_only_when_asked_with_who_revoked_them(self, client, acme):
        device_id = await _phone(acme['org'], 'max')
        own = auth_header(make_token('max', org_id=acme['org']))
        assert (await client.delete(f'/me/devices/{device_id}', headers=own)).status_code == 204

        assert await _devices(client, acme) == []
        [revoked] = await _devices(client, acme, revoked='true')
        assert (revoked['id'], revoked['revoked_by']) == (device_id, 'max')
        assert revoked['revoked_at'] is not None

    async def test_another_organisations_phones_are_not_listed(self, client, acme):
        await _phone(acme['globex'], 'gus')

        assert await _devices(client, acme) == []

    async def test_a_member_is_refused(self, client, acme):
        await _phone(acme['org'], 'max')

        response = await client.get('/portal/devices', headers=auth_header(make_token('max', org_id=acme['org'])))

        assert response.status_code == 403

    async def test_a_session_an_api_key_bought_is_refused(self, client, acme):
        session = auth_header(JWTService().create_token('ada', org_id=acme['org'], api_key_id='key-1'))

        response = await client.get('/portal/devices', headers=session)

        assert (response.status_code, response.json()['detail']) == (403, API_KEY_SESSION_REFUSED)


class TestAnAdminRevokesAPhone:
    async def test_its_keys_leave_the_key_set_and_its_record_stays(self, client, acme):
        lost = await _phone(acme['org'], 'max', name='Lost iPhone')
        kept = await _phone(acme['org'], 'max', name='iPad')

        response = await client.delete(f'/portal/devices/{lost}', headers=_admin(acme))

        assert response.status_code == 204
        assert await _key_devices(client, acme, 'max') == {kept}
        row = await DevicesDB().get(acme['org'], lost)
        assert row is not None and (row.revoked_by, row.revoked_at is not None) == ('ada', True)
        async with TenantSessions().session_scope(acme['org']) as session:
            kept_keys = (await session.execute(select(DeviceKey).where(DeviceKey.device_id == lost))).scalars().all()
        assert {key.role for key in kept_keys} == {'quick', 'strong'}

    async def test_the_owner_no_longer_lists_it(self, client, acme):
        lost = await _phone(acme['org'], 'max')
        await client.delete(f'/portal/devices/{lost}', headers=_admin(acme))

        response = await client.get('/me/devices', headers=auth_header(make_token('max', org_id=acme['org'])))

        assert response.json() == {'devices': []}

    async def test_it_is_audited_as_whose_phone_it_was(self, client, acme):
        lost = await _phone(acme['org'], 'max', name='Lost iPhone')

        await client.delete(f'/portal/devices/{lost}', headers=_admin(acme))

        [row] = audit_rows(target_type='device', target_id=lost, status_code=204)
        assert (row['method'], row['actor_user_id'], row['detail']) == (
            'DELETE',
            'ada',
            {'platform': 'ios', 'name': 'Lost iPhone', 'user_id': 'max'},
        )

    async def test_a_revoked_or_unknown_phone_is_not_found(self, client, acme):
        lost = await _phone(acme['org'], 'max')
        assert (await client.delete(f'/portal/devices/{lost}', headers=_admin(acme))).status_code == 204

        again = await client.delete(f'/portal/devices/{lost}', headers=_admin(acme))
        unknown = await client.delete('/portal/devices/dev_nothing', headers=_admin(acme))

        assert (again.status_code, unknown.status_code) == (404, 404)

    async def test_another_organisations_phone_is_not_found_and_stays(self, client, acme):
        theirs = await _phone(acme['globex'], 'gus')

        response = await client.delete(f'/portal/devices/{theirs}', headers=_admin(acme))

        assert response.status_code == 404
        row = await DevicesDB().get(acme['globex'], theirs)
        assert row is not None and row.revoked_at is None

    async def test_a_member_cannot_revoke_somebody_elses(self, client, acme):
        sams = await _phone(acme['org'], 'sam')

        response = await client.delete(
            f'/portal/devices/{sams}', headers=auth_header(make_token('max', org_id=acme['org']))
        )

        assert response.status_code == 403
        assert await _key_devices(client, acme, 'sam') == {sams}


class TestLeavingRevokesEveryPhone:
    async def test_an_admin_deactivating_a_member(self, client, acme):
        await _phone(acme['org'], 'max')
        await _phone(acme['org'], 'max', name='iPad')
        sams = await _phone(acme['org'], 'sam')

        response = await client.patch('/portal/team/max/status', json={'status': 'deactivated'}, headers=_admin(acme))

        assert response.status_code == 200, response.text
        assert await _key_devices(client, acme, 'max') == set()
        assert await _key_devices(client, acme, 'sam') == {sams}
        assert {d['revoked_by'] for d in await _devices(client, acme, user_id='max', revoked='true')} == {'ada'}

    async def test_bringing_them_back_brings_no_phone_back(self, client, acme):
        await _phone(acme['org'], 'max')
        await client.patch('/portal/team/max/status', json={'status': 'deactivated'}, headers=_admin(acme))

        response = await client.patch('/portal/team/max/status', json={'status': 'active'}, headers=_admin(acme))

        assert response.status_code == 200, response.text
        assert await _key_devices(client, acme, 'max') == set()

    async def test_the_identity_provider_deprovisioning_them(self, client, acme):
        await _phone(acme['org'], 'max')

        response = await client.patch(f'{SCIM}/Users/max', json=_active(False), headers=_scim())

        assert (response.status_code, response.json()['active']) == (200, False)
        assert await _key_devices(client, acme, 'max') == set()
        [revoked] = await _devices(client, acme, user_id='max', revoked='true')
        assert revoked['revoked_by'] == SCIM_ACTOR

    async def test_the_identity_provider_deleting_them(self, client, acme):
        lost = await _phone(acme['org'], 'max')

        response = await client.delete(f'{SCIM}/Users/max', headers=_scim())

        assert response.status_code == 204
        row = await DevicesDB().get(acme['org'], lost)
        assert row is not None and row.revoked_by == SCIM_ACTOR

    async def test_an_admin_removing_them(self, client, acme):
        lost = await _phone(acme['org'], 'max')

        response = await client.delete('/portal/team/max', headers=_admin(acme))

        assert response.status_code in (200, 204), response.text
        row = await DevicesDB().get(acme['org'], lost)
        assert row is not None and (row.revoked_by, row.revoked_at is not None) == ('ada', True)
