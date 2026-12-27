"""Google's revocation list of Android attestation keys: read only where a deployment asks (docs/devices.md).

Off by default, so nothing is fetched and an air-gapped deployment
registers phones as before. With `MOBILE_ANDROID_REVOCATION_LIST_URL` set,
a registration whose chain holds a listed certificate is refused, and one
that cannot be checked is refused too, without spending its challenge.

Nothing here reaches Google: the list is served by a mock transport, in
the shape Google publishes it.
"""

from __future__ import annotations

import base64

from cryptography import x509
import httpx
import pytest

from app.api.base_v1.endpoints.cloud import my_devices
from app.api.base_v1.endpoints.cloud.my_devices import attestation_roots
from app.api.base_v1.schema.devices import Jwk
from app.config import Settings, settings
from app.services.devices.android_key_attestation import AndroidKeyVerifier
from app.services.devices.binding import DeviceBinding
from app.services.devices.errors import AttestationRefused
from app.services.devices.revocation_list import AndroidRevocationList, RevocationListUnavailable, STALE_SECONDS
from app.services.devices.trust_roots import AttestationRoots
from tests.device_attestations import AndroidAttestor, AppAttestor, KeyFacts, PhoneKeys, SIGNER_FINGERPRINT, TEAM_ID

pytestmark = pytest.mark.anyio

LIST_URL = 'https://revocations.example.test/attestation/status'
ANDROID = AndroidAttestor()
APPLE = AppAttestor()


class Google:
    """The list's server: what it answers, and how often it was asked."""

    def __init__(self, entries: dict | None = None) -> None:
        self.entries: dict = entries or {}
        self.down = False
        self.asked = 0

    def transport(self) -> httpx.MockTransport:
        def answer(request: httpx.Request) -> httpx.Response:
            self.asked += 1
            assert str(request.url) == LIST_URL
            if self.down:
                return httpx.Response(503)
            return httpx.Response(200, json={'entries': self.entries})

        return httpx.MockTransport(answer)

    def revoke(self, serial: int, *, status: str = 'REVOKED', reason: str = 'KEY_COMPROMISE') -> None:
        self.entries[f'{serial:x}'] = {'status': status, 'reason': reason, 'comment': 'Key stored on unsecure system'}


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture(autouse=True)
def _no_list_kept():
    AndroidRevocationList.forget()
    yield
    AndroidRevocationList.forget()


def _batch_serial(chain: list[str]) -> int:
    """The serial of the attestation batch certificate: the one Google would list after a leak."""
    padded = chain[1] + '=' * (-len(chain[1]) % 4)
    return x509.load_der_x509_certificate(base64.urlsafe_b64decode(padded)).serial_number


class TestTheList:
    def test_googles_shape_parses_to_serials_and_reasons(self):
        listed = AndroidRevocationList.parse(
            {
                'entries': {
                    '2c8cdddfd5e03bfc': {'status': 'REVOKED', 'expires': '2020-11-13', 'reason': 'KEY_COMPROMISE'},
                    'C8966FCB2FBB0D7A': {'status': 'SUSPENDED', 'reason': 'SOFTWARE_FLAW'},
                    '00ff': {'status': 'REVOKED'},
                }
            }
        )

        assert listed == {
            0x2C8CDDDFD5E03BFC: 'revoked, key compromise',
            0xC8966FCB2FBB0D7A: 'suspended, software flaw',
            0xFF: 'revoked',
        }

    @pytest.mark.parametrize('document', [{}, {'entries': []}, [], {'entries': {'not-hex': {}}}])
    def test_anything_else_is_not_a_list(self, document):
        with pytest.raises(ValueError):
            AndroidRevocationList.parse(document)

    async def test_it_is_read_once_an_hour(self):
        google, clock = Google(), Clock()
        google.revoke(0xABC)
        listing = AndroidRevocationList(LIST_URL, transport=google.transport(), clock=clock)

        assert await listing.revoked() == {0xABC: 'revoked, key compromise'}
        clock.now += 3599
        await listing.revoked()
        assert google.asked == 1
        clock.now += 2
        await listing.revoked()
        assert google.asked == 2

    async def test_a_failed_read_falls_back_to_the_last_list_for_a_day(self):
        google, clock = Google(), Clock()
        google.revoke(0xABC)
        listing = AndroidRevocationList(LIST_URL, transport=google.transport(), clock=clock)
        await listing.revoked()
        google.down = True

        clock.now += 3601
        assert await listing.revoked() == {0xABC: 'revoked, key compromise'}
        clock.now += STALE_SECONDS
        with pytest.raises(RevocationListUnavailable):
            await listing.revoked()

    async def test_no_list_ever_read_is_unavailable(self):
        google = Google()
        google.down = True

        with pytest.raises(RevocationListUnavailable):
            await AndroidRevocationList(LIST_URL, transport=google.transport()).revoked()


class TestTheVerifier:
    def _strong(self, phone: PhoneKeys) -> tuple[list[str], Jwk, DeviceBinding]:
        jwks = phone.jwks()
        binding = DeviceBinding('a-challenge', quick=Jwk(**jwks['quick']), strong=Jwk(**jwks['strong']))
        facts = KeyFacts(challenge=binding.attestation_challenge(), biometric=True)
        return ANDROID.chain(phone.strong.public_key(), facts), Jwk(**jwks['strong']), binding

    def _verifier(self) -> AndroidKeyVerifier:
        return AndroidKeyVerifier([ANDROID.root.cert], signer_fingerprints=[SIGNER_FINGERPRINT])

    def test_a_listed_batch_certificate_is_refused_with_googles_reason(self):
        chain, jwk, binding = self._strong(PhoneKeys())
        revoked = {_batch_serial(chain): 'suspended, software flaw'}

        with pytest.raises(AttestationRefused) as refused:
            self._verifier().verify(chain, jwk=jwk, binding=binding, role='strong', revoked=revoked)

        assert refused.value.reason == (
            "a certificate in the strong key's attestation is on Google's revocation list (suspended, software flaw)"
        )

    def test_a_chain_with_nothing_listed_verifies(self):
        chain, jwk, binding = self._strong(PhoneKeys())

        assert self._verifier().verify(chain, jwk=jwk, binding=binding, role='strong', revoked={1: 'revoked'}) == 'tee'


@pytest.fixture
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
def google(monkeypatch, trusted_test_roots) -> Google:
    """The deployment reads the list, from a server of these tests' own."""
    server = Google()
    monkeypatch.setattr(settings, 'mobile_android_revocation_list_url', LIST_URL)
    real = my_devices.AndroidRevocationList
    monkeypatch.setattr(my_devices, 'AndroidRevocationList', lambda url: real(url, transport=server.transport()))
    return server


@pytest.fixture
async def person(client):
    from tests.cloud_world import CloudOrg

    org = await CloudOrg(client).create()
    _user_id, session = await org.person('dana@acme.test')
    return session


async def _challenge(client, session) -> str:
    response = await client.post('/me/devices/challenge', json={}, headers=session)
    assert response.status_code == 200, response.text
    return response.json()['challenge']


def _android(challenge: str, phone: PhoneKeys) -> dict:
    jwks = phone.jwks()
    digest = DeviceBinding(challenge, quick=Jwk(**jwks['quick']), strong=Jwk(**jwks['strong'])).attestation_challenge()
    return {
        'platform': 'android',
        'name': 'Pixel 9',
        'challenge': challenge,
        'keys': jwks,
        'attestation': {
            'format': 'android-key',
            'quick': ANDROID.chain(phone.quick.public_key(), KeyFacts(challenge=digest)),
            'strong': ANDROID.chain(phone.strong.public_key(), KeyFacts(challenge=digest, biometric=True)),
        },
    }


def _ios(challenge: str, phone: PhoneKeys) -> dict:
    jwks = phone.jwks()
    binding = DeviceBinding(challenge, quick=Jwk(**jwks['quick']), strong=Jwk(**jwks['strong']))
    key_id, attestation = APPLE.attest(binding.client_data_hash())
    return {
        'platform': 'ios',
        'name': 'iPhone',
        'challenge': challenge,
        'keys': jwks,
        'attestation': {'format': 'apple-app-attest', 'key_id': key_id, 'object': attestation},
    }


class TestARegistration:
    async def test_off_by_default_nothing_is_read(self, client, person, trusted_test_roots, monkeypatch):
        def no_list(url: str) -> AndroidRevocationList:
            raise AssertionError('the list was read with the setting off')

        monkeypatch.setattr(my_devices, 'AndroidRevocationList', no_list)
        assert Settings.model_fields['mobile_android_revocation_list_url'].default == ''

        response = await client.post(
            '/me/devices', json=_android(await _challenge(client, person), PhoneKeys()), headers=person
        )

        assert response.status_code == 201, response.text

    async def test_a_phone_with_nothing_listed_registers(self, client, person, google):
        google.revoke(0x2C8CDDDFD5E03BFC)

        response = await client.post(
            '/me/devices', json=_android(await _challenge(client, person), PhoneKeys()), headers=person
        )

        assert response.status_code == 201, response.text
        assert google.asked == 1

    async def test_a_phone_whose_batch_key_is_listed_is_refused(self, client, person, google):
        registration = _android(await _challenge(client, person), PhoneKeys())
        google.revoke(_batch_serial(registration['attestation']['quick']), status='SUSPENDED', reason='SOFTWARE_FLAW')

        response = await client.post('/me/devices', json=registration, headers=person)

        assert response.status_code == 422
        assert response.json() == {
            'error': 'attestation_refused',
            'detail': "a certificate in the quick key's attestation is on Google's revocation list "
            '(suspended, software flaw)',
        }

    async def test_no_list_to_check_against_refuses_and_keeps_the_challenge(self, client, person, google):
        google.down = True
        challenge = await _challenge(client, person)

        refused = await client.post('/me/devices', json=_android(challenge, PhoneKeys()), headers=person)

        assert refused.status_code == 503
        assert refused.json()['error'] == 'revocation_list_unavailable'
        google.down = False
        again = await client.post('/me/devices', json=_android(challenge, PhoneKeys()), headers=person)
        assert again.status_code == 201, again.text

    async def test_an_iphone_does_not_read_googles_list(self, client, person, google):
        google.down = True

        response = await client.post(
            '/me/devices', json=_ios(await _challenge(client, person), PhoneKeys()), headers=person
        )

        assert response.status_code == 201, response.text
        assert google.asked == 0


class TestTheSetting:
    def test_an_address_that_is_not_http_is_refused(self):
        with pytest.raises(ValueError, match='MOBILE_ANDROID_REVOCATION_LIST_URL'):
            Settings(mobile_android_revocation_list_url='android.googleapis.com/attestation/status')

    def test_googles_address_is_accepted(self):
        url = 'https://android.googleapis.com/attestation/status'

        assert Settings(mobile_android_revocation_list_url=url).mobile_android_revocation_list_url == url
