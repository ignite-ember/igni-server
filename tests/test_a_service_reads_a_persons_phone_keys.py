"""A service reads a person's active phone keys: `GET /v1/directory/people/{user_id}/device-keys` (docs/devices.md).

DocChain checks a decision signed on a phone against these, and nothing else: so the answer is a JWK set a service can
verify an ES256 signature with as it stands, each key with the `kid` a signed decision names. Like the rest of the
directory it is the token's organisation's, and a revoked phone's keys, or a former member's, are not in it.
"""

from __future__ import annotations

from datetime import datetime, timezone
import uuid

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
import pytest

from app.api.base_v1.schema.devices import Jwk
from app.db.sql.devices import DevicesDB
from app.db.sql.models.device import Device, DeviceKey
from app.services.devices.binding import DeviceBinding
from tests.conftest import add_member, auth_header, create_org, create_user, make_token
from tests.device_attestations import PhoneKeys
from tests.registered_service import RegisteredService

pytestmark = pytest.mark.anyio


@pytest.fixture
async def acme(db):
    ada = await create_user(db, email='ada@acme.com', full_name='Ada Admin')
    max_ = await create_user(db, email='max@acme.com', full_name='Max Member')
    left = await create_user(db, email='left@acme.com', full_name='Lena Left')
    org = await create_org(db, owner_user_id=str(ada.user_id), slug='acme', display_name='Acme', domains=('acme.com',))
    await add_member(db, str(org.id), str(max_.user_id))
    await add_member(db, str(org.id), str(left.user_id), status='deactivated')
    gus = await create_user(db, email='gus@globex.com', full_name='Gus Globex')
    globex = await create_org(db, owner_user_id=str(gus.user_id), slug='globex', display_name='Globex')
    service = RegisteredService()
    await service.approve(in_orgs=(str(org.id), str(globex.id)))
    return {
        'ada': str(ada.user_id),
        'org': str(org.id),
        'globex': str(globex.id),
        'max': str(max_.user_id),
        'left': str(left.user_id),
        'gus': str(gus.user_id),
        'service': service,
    }


async def _service(client, world, org: str) -> dict[str, str]:
    response = await client.post(
        '/oauth/token', data=world['service'].authenticated('client_credentials', organisation=org)
    )
    assert response.status_code == 200, response.text
    return auth_header(response.json()['access_token'])


async def _phone(org_id: str, user_id: str, *, name: str = 'iPhone') -> tuple[str, PhoneKeys]:
    """A phone registered as SRV-1 keeps it: the device and its two keys, each by its thumbprint."""
    keys = PhoneKeys()
    device_id = f'dev_{uuid.uuid4().hex[:16]}'
    jwks = keys.jwks()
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
    return device_id, keys


def _kid(jwk: dict[str, str]) -> str:
    return DeviceBinding.thumbprint(Jwk(**jwk))


class TestTheKeySet:
    async def test_a_persons_active_keys_as_a_jwk_set(self, client, acme):
        device_id, keys = await _phone(acme['org'], acme['max'])
        headers = await _service(client, acme, acme['org'])

        response = await client.get(f'/directory/people/{acme["max"]}/device-keys', headers=headers)

        assert response.status_code == 200, response.text
        assert response.headers['cache-control'] == 'private, max-age=30'
        quick, strong = keys.jwk(keys.quick), keys.jwk(keys.strong)
        assert response.json() == {
            'keys': [
                {**quick, 'kid': _kid(quick), 'use': 'sig', 'alg': 'ES256', 'role': 'quick', 'device_id': device_id},
                {**strong, 'kid': _kid(strong), 'use': 'sig', 'alg': 'ES256', 'role': 'strong', 'device_id': device_id},
            ]
        }

    async def test_a_signature_verifies_with_the_key_as_listed(self, client, acme):
        """All a service needs to check a phone's signature is this answer."""
        _device_id, keys = await _phone(acme['org'], acme['max'])
        signed = b'{"decision":"approve","kind":"igni.approval.v1"}'
        signature = keys.strong.sign(signed, ec.ECDSA(hashes.SHA256()))
        headers = await _service(client, acme, acme['org'])

        listed = (await client.get(f'/directory/people/{acme["max"]}/device-keys', headers=headers)).json()['keys']
        strong = next(key for key in listed if key['role'] == 'strong')

        DeviceBinding.public_key(Jwk(kty=strong['kty'], crv=strong['crv'], x=strong['x'], y=strong['y'])).verify(
            signature, signed, ec.ECDSA(hashes.SHA256())
        )
        assert strong['kid'] == _kid(keys.jwk(keys.strong))

    async def test_every_active_phone_oldest_first(self, client, acme):
        first, _ = await _phone(acme['org'], acme['max'], name='iPhone')
        second, _ = await _phone(acme['org'], acme['max'], name='iPad')
        headers = await _service(client, acme, acme['org'])

        listed = (await client.get(f'/directory/people/{acme["max"]}/device-keys', headers=headers)).json()['keys']

        assert [(key['device_id'], key['role']) for key in listed] == [
            (first, 'quick'),
            (first, 'strong'),
            (second, 'quick'),
            (second, 'strong'),
        ]

    async def test_somebody_with_no_phone_has_none(self, client, acme):
        headers = await _service(client, acme, acme['org'])

        response = await client.get(f'/directory/people/{acme["max"]}/device-keys', headers=headers)

        assert (response.status_code, response.json()) == (200, {'keys': []})


class TestWhatIsLeftOut:
    async def test_a_revoked_phones_keys(self, client, acme):
        revoked, _ = await _phone(acme['org'], acme['max'], name='Lost iPhone')
        kept, _ = await _phone(acme['org'], acme['max'], name='iPad')
        await DevicesDB().revoke(
            acme['org'], user_id=acme['max'], device_id=revoked, by=acme['max'], at=datetime.now(timezone.utc)
        )
        headers = await _service(client, acme, acme['org'])

        listed = (await client.get(f'/directory/people/{acme["max"]}/device-keys', headers=headers)).json()['keys']

        assert {key['device_id'] for key in listed} == {kept}

    async def test_a_former_members_keys(self, client, acme):
        await _phone(acme['org'], acme['left'])
        headers = await _service(client, acme, acme['org'])

        response = await client.get(f'/directory/people/{acme["left"]}/device-keys', headers=headers)

        assert (response.status_code, response.json()) == (200, {'keys': []})

    async def test_another_organisations_person(self, client, acme):
        await _phone(acme['globex'], acme['gus'])
        headers = await _service(client, acme, acme['org'])

        response = await client.get(f'/directory/people/{acme["gus"]}/device-keys', headers=headers)

        assert (response.status_code, response.json()) == (404, {'detail': 'Not a member of this organisation'})


class TestWhoMayAsk:
    async def test_a_person_only_for_themselves_and_their_approvers(self, client, acme):
        """Max's own igni reads Max's keys, and Ada's only if she approves for Max's group.

        The rest is in `test_a_persons_igni_reads_its_approvers_phone_keys`.
        """
        ada = await client.get(
            f'/directory/people/{acme["ada"]}/device-keys',
            headers=auth_header(make_token(acme['max'], org_id=acme['org'])),
        )
        own = await client.get(
            f'/directory/people/{acme["max"]}/device-keys',
            headers=auth_header(make_token(acme['max'], org_id=acme['org'])),
        )

        assert (ada.status_code, ada.json()) == (404, {'detail': 'Not a member of this organisation'})
        assert (own.status_code, own.json()) == (200, {'keys': []})

    async def test_nobody_without_a_token(self, client, acme):
        response = await client.get(f'/directory/people/{acme["max"]}/device-keys')

        assert response.status_code == 401
