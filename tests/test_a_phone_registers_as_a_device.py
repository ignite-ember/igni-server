"""`/v1/me/devices`: igni mobile registers a phone with two attested keys, lists it, and revokes it.

The phone's side is igni mobile's `src/mobile/device.ts`: a challenge,
then the registration that spends it. A device that fails attestation
is refused, and a revoked device's keys stop verifying — they leave the
person's active keys, the only keys a signed decision is checked against.
"""

from __future__ import annotations

import time

import pytest

from app.api.base_v1.endpoints.cloud.my_devices import attestation_roots
from app.api.base_v1.schema.devices import Jwk
from app.config import settings
from app.db.sql.devices import DevicesDB
from app.services.auth.jwt_service import JWTService
from app.services.devices.binding import DeviceBinding
from app.services.devices.trust_roots import AttestationRoots
from tests.conftest import audit_rows, auth_header
from tests.device_attestations import AndroidAttestor, AppAttestor, KeyFacts, PhoneKeys, SIGNER_FINGERPRINT, TEAM_ID

pytestmark = pytest.mark.anyio

ANDROID = AndroidAttestor()
APPLE = AppAttestor()


@pytest.fixture(autouse=True)
def trusted_test_roots(app, monkeypatch):
    monkeypatch.setattr(settings, 'mobile_ios_team_id', TEAM_ID)
    monkeypatch.setattr(settings, 'mobile_android_cert_fingerprints', [SIGNER_FINGERPRINT])
    monkeypatch.setattr(settings, 'mobile_allow_unattested_devices', False)
    app.dependency_overrides[attestation_roots] = lambda: AttestationRoots(
        google=[ANDROID.root.cert], apple=[APPLE.root.cert]
    )
    yield
    app.dependency_overrides.pop(attestation_roots, None)


@pytest.fixture
async def person(client):
    from tests.cloud_world import CloudOrg

    org = await CloudOrg(client).create()
    user_id, session = await org.person('dana@acme.test')
    return org, user_id, session


def _binding(challenge: str, phone: PhoneKeys) -> DeviceBinding:
    jwks = phone.jwks()
    return DeviceBinding(challenge, quick=Jwk(**jwks['quick']), strong=Jwk(**jwks['strong']))


def android(challenge: str, phone: PhoneKeys, **strong_changes) -> dict:
    digest = _binding(challenge, phone).attestation_challenge()
    strong = KeyFacts(challenge=digest, **{'biometric': True, **strong_changes})
    return {
        'platform': 'android',
        'name': 'Pixel 9',
        'challenge': challenge,
        'keys': phone.jwks(),
        'attestation': {
            'format': 'android-key',
            'quick': ANDROID.chain(phone.quick.public_key(), KeyFacts(challenge=digest)),
            'strong': ANDROID.chain(phone.strong.public_key(), strong),
        },
    }


def ios(challenge: str, phone: PhoneKeys) -> dict:
    key_id, attestation = APPLE.attest(_binding(challenge, phone).client_data_hash())
    return {
        'platform': 'ios',
        'name': 'iPhone',
        'challenge': challenge,
        'keys': phone.jwks(),
        'attestation': {'format': 'apple-app-attest', 'key_id': key_id, 'object': attestation},
    }


async def _challenge(client, session) -> str:
    response = await client.post('/me/devices/challenge', json={}, headers=session)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body['expires_in'] == 300
    return body['challenge']


async def test_an_android_phone_registers_with_key_attestation_and_is_listed(client, person):
    org, user_id, session = person
    phone = PhoneKeys()
    challenge = await _challenge(client, session)

    response = await client.post('/me/devices', json=android(challenge, phone), headers=session)

    assert response.status_code == 201, response.text
    registered = response.json()
    quick, strong = _binding(challenge, phone).kids
    assert registered['id'].startswith('dev_')
    assert (registered['platform'], registered['name'], registered['attested'], registered['kids']) == (
        'android',
        'Pixel 9',
        True,
        {'quick': quick, 'strong': strong},
    )
    listed = (await client.get('/me/devices', headers=session)).json()
    assert [(d['id'], d['platform'], d['name'], d['attested']) for d in listed['devices']] == [
        (registered['id'], 'android', 'Pixel 9', True)
    ]
    row = audit_rows(target_type='device', target_id=registered['id'])[0]
    assert row['detail'] == {
        'platform': 'android',
        'attestation': 'android-key',
        'attested': True,
        'security_level': 'tee',
        'quick_kid': quick,
        'strong_kid': strong,
    }


async def test_an_iphone_registers_with_app_attest(client, person):
    _, _, session = person
    challenge = await _challenge(client, session)

    response = await client.post('/me/devices', json=ios(challenge, PhoneKeys()), headers=session)

    assert response.status_code == 201, response.text
    device = await DevicesDB().get(person[0].org_id, response.json()['id'])
    assert (
        device.attestation,
        device.security_level,
        bool(device.app_attest_key_id),
        bool(device.app_attest_public_key),
    ) == (
        'apple-app-attest',
        'app-attest',
        True,
        True,
    )


async def test_a_phone_that_fails_attestation_is_refused_and_the_refusal_audited(client, person):
    _, _, session = person
    challenge = await _challenge(client, session)

    response = await client.post('/me/devices', json=android(challenge, PhoneKeys(), locked=False), headers=session)

    assert response.status_code == 422
    assert response.json() == {
        'error': 'attestation_refused',
        'detail': (
            "the strong key's attestation shows a phone whose bootloader is unlocked, "
            'or that did not boot a verified system'
        ),
    }
    assert (await client.get('/me/devices', headers=session)).json() == {'devices': []}
    [refused] = audit_rows(route='/v1/me/devices', status_code=422)
    assert (refused['outcome'], refused['detail']['error'], refused['detail']['platform']) == (
        'error',
        'attestation_refused',
        'android',
    )


async def test_a_phone_that_cannot_attest_is_refused_unless_the_deployment_is_a_lab(client, person, monkeypatch):
    _, _, session = person
    phone = PhoneKeys()
    unattested = {
        'platform': 'ios',
        'name': 'Simulator',
        'keys': phone.jwks(),
        'attestation': {'format': 'none', 'why': 'unsupported'},
    }

    refused = await client.post(
        '/me/devices', json={**unattested, 'challenge': await _challenge(client, session)}, headers=session
    )
    monkeypatch.setattr(settings, 'mobile_allow_unattested_devices', True)
    allowed = await client.post(
        '/me/devices', json={**unattested, 'challenge': await _challenge(client, session)}, headers=session
    )

    assert (refused.status_code, refused.json()) == (
        422,
        {
            'error': 'attestation_refused',
            'detail': 'this phone cannot attest its keys (unsupported), and this server registers only phones that do',
        },
    )
    assert (allowed.status_code, allowed.json()['attested']) == (201, False)


async def test_a_challenge_is_spent_by_one_registration(client, person):
    _, _, session = person
    challenge = await _challenge(client, session)
    first = await client.post('/me/devices', json=android(challenge, PhoneKeys()), headers=session)

    again = await client.post('/me/devices', json=android(challenge, PhoneKeys()), headers=session)

    assert first.status_code == 201
    assert (again.status_code, again.json()['error']) == (409, 'challenge_unknown')


async def test_a_challenge_from_another_session_is_refused(client, person):
    org, user_id, session = person
    challenge = await _challenge(client, session)
    time.sleep(1.1)  # A session issued in another second: another `iat`.
    other_session = auth_header(JWTService().create_token(user_id, org_id=org.org_id))

    response = await client.post('/me/devices', json=android(challenge, PhoneKeys()), headers=other_session)

    assert (response.status_code, response.json()['error']) == (409, 'challenge_unknown')


async def test_a_key_registered_already_is_refused(client, person):
    _, _, session = person
    phone = PhoneKeys()
    await client.post('/me/devices', json=android(await _challenge(client, session), phone), headers=session)

    again = await client.post('/me/devices', json=android(await _challenge(client, session), phone), headers=session)

    assert (again.status_code, again.json()['error']) == (409, 'key_registered')


async def test_a_revoked_phone_is_gone_from_the_list_and_its_keys_stop_verifying(client, person):
    org, user_id, session = person
    kept = await client.post(
        '/me/devices', json=android(await _challenge(client, session), PhoneKeys()), headers=session
    )
    lost = await client.post('/me/devices', json=ios(await _challenge(client, session), PhoneKeys()), headers=session)
    lost_id = lost.json()['id']

    revoked = await client.delete(f'/me/devices/{lost_id}', headers=session)
    again = await client.delete(f'/me/devices/{lost_id}', headers=session)

    assert (revoked.status_code, again.status_code) == (204, 404)
    listed = (await client.get('/me/devices', headers=session)).json()['devices']
    assert [d['id'] for d in listed] == [kept.json()['id']]
    active = {key.kid for key in await DevicesDB().active_keys(org.org_id, user_id)}
    assert active == set(kept.json()['kids'].values())
    assert not active & set(lost.json()['kids'].values())
    device = await DevicesDB().get(org.org_id, lost_id)
    assert (device.revoked_by, device.revoked_at is not None) == (user_id, True)
    [row] = audit_rows(target_type='device', target_id=lost_id, status_code=204)
    assert (row['method'], row['actor_user_id'], row['detail']) == (
        'DELETE',
        user_id,
        {'platform': 'ios', 'name': 'iPhone'},
    )


async def test_another_person_s_phone_cannot_be_revoked(client, person):
    org, _, session = person
    mine = await client.post(
        '/me/devices', json=android(await _challenge(client, session), PhoneKeys()), headers=session
    )
    _, someone_else = await org.person('sam@acme.test')

    response = await client.delete(f"/me/devices/{mine.json()['id']}", headers=someone_else)

    assert response.status_code == 404
    assert len((await client.get('/me/devices', headers=session)).json()['devices']) == 1


async def test_only_a_person_s_own_signed_in_session_registers(client, person):
    org, user_id, _ = person
    vm = auth_header(JWTService().create_token(user_id, org_id=org.org_id, incarnation='membership-1'))
    api_key = auth_header(JWTService().create_token(user_id, org_id=org.org_id, api_key_id='key-1'))

    for session in (vm, api_key):
        response = await client.post('/me/devices/challenge', json={}, headers=session)
        assert response.status_code in (401, 403), response.text
