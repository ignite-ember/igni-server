"""Where a deployment says which app is igni's, only that app trades a sign-in's code for a session.

PKCE says the caller started this sign-in, not which app it is, so
another app could start one as igni mobile and hope the person taps
Continue. The token request therefore carries an attestation by the
phone, made over this sign-in's code and challenge (docs/devices.md,
"Sign-in"; the app's half is `signInDigestOf` in igni mobile's
`src/mobile/signIn.ts`).

Pinned: igni's own app gets its session on both platforms; no
attestation, another app's, an unlocked phone's, or one made for another
sign-in gets none and spends the code; a deployment that names no app,
or a lab, asks for none.
"""

from __future__ import annotations

import hashlib
import json
from urllib.parse import parse_qs, urlsplit

from cryptography.hazmat.primitives.asymmetric import ec
import pytest

from app.config import settings
from app.services.auth.native_attestation import NativeAppAttestation
from app.services.auth.native_sign_in import NativeSignIn
from app.services.devices.trust_roots import attestation_roots, AttestationRoots
from tests.device_attestations import AndroidAttestor, AppAttestor, KeyFacts, SIGNER_FINGERPRINT, TEAM_ID
from tests.igni_mobile_app import AppPkce, deploy, token_form

pytestmark = pytest.mark.anyio

ANDROID = AndroidAttestor()
APPLE = AppAttestor()
SESSION = 'the-session-the-callback-issued'


@pytest.fixture(autouse=True)
def deployment(app, monkeypatch):
    deploy(monkeypatch)
    monkeypatch.setattr(settings, 'mobile_ios_team_id', TEAM_ID)
    monkeypatch.setattr(settings, 'mobile_android_cert_fingerprints', [SIGNER_FINGERPRINT])
    monkeypatch.setattr(settings, 'mobile_allow_unattested_devices', False)
    app.dependency_overrides[attestation_roots] = lambda: AttestationRoots(
        google=[ANDROID.root.cert], apple=[APPLE.root.cert]
    )
    yield
    app.dependency_overrides.pop(attestation_roots, None)


async def _code(pkce: AppPkce) -> str:
    redirect = await NativeSignIn().redirect_with_code(pkce.authorization(), SESSION)
    return parse_qs(urlsplit(redirect).query)['code'][0]


def android(digest: bytes, **changes) -> str:
    key = ec.generate_private_key(ec.SECP256R1()).public_key()
    return json.dumps({'format': 'android-key', 'chain': ANDROID.chain(key, KeyFacts(challenge=digest, **changes))})


def ios(digest: bytes, **changes) -> str:
    key_id, attestation = APPLE.attest(digest, **changes)
    return json.dumps({'format': 'apple-app-attest', 'key_id': key_id, 'object': attestation})


async def _refused(client, code: str, pkce: AppPkce, attestation: str | None) -> str:
    resp = await client.post('/auth/oidc/token', data=token_form(code, pkce, attestation=attestation))
    assert resp.status_code == 401, resp.text
    assert resp.json()['error'] == 'invalid_client'
    again = await client.post('/auth/oidc/token', data=token_form(code, pkce))
    assert again.json()['error'] == 'invalid_grant', 'a refused attestation spends the code'
    return resp.json()['error_description']


def test_the_digest_is_the_one_igni_mobile_makes():
    """The same vector is in igni mobile's `signIn.test.ts`."""
    assert NativeAppAttestation.digest('abc', 'xyz') == hashlib.sha256(b'igni-sign-in-v1.abc.xyz').digest()


@pytest.mark.parametrize('attest', [ios, android])
async def test_igni_mobile_gets_its_session(client, attest):
    pkce = AppPkce()
    code = await _code(pkce)
    attestation = attest(NativeAppAttestation.digest(code, pkce.challenge))
    resp = await client.post('/auth/oidc/token', data=token_form(code, pkce, attestation=attestation))
    assert resp.status_code == 200, resp.text
    assert resp.json()['access_token'] == SESSION


@pytest.mark.parametrize(
    ('attestation', 'why'),
    [
        (None, 'this server signs in only a copy of igni mobile that attests itself: update igni'),
        ('not json', "the app's attestation does not parse"),
        ('{"format": "android-key", "chain": []}', "the app's attestation does not parse"),
        (
            '{"format": "none", "why": "unsupported"}',
            'this phone cannot attest igni mobile (unsupported), and this server asks it to',
        ),
    ],
)
async def test_without_an_attestation_there_is_no_session(client, attestation, why):
    pkce = AppPkce()
    assert await _refused(client, await _code(pkce), pkce, attestation) == why


@pytest.mark.parametrize(
    ('attest', 'changes', 'why'),
    [
        (android, {'package': 'com.evil.app'}, 'is for a key another app made, not igni mobile'),
        (android, {'signer': b'\x07' * 32}, 'is from a copy of igni mobile signed by someone else'),
        (android, {'locked': False}, 'bootloader is unlocked'),
        (android, {'level': 0}, 'kept in software'),
        (ios, {'app_id': f'{TEAM_ID}.com.evil.app'}, 'is for another app than'),
        (ios, {'environment': 'development'}, 'another App Attest environment'),
    ],
)
async def test_another_app_or_an_untrusted_phone_is_refused(client, attest, changes, why):
    pkce = AppPkce()
    code = await _code(pkce)
    attestation = attest(NativeAppAttestation.digest(code, pkce.challenge), **changes)
    assert why in await _refused(client, code, pkce, attestation)


@pytest.mark.parametrize('attest', [ios, android])
async def test_an_attestation_is_good_for_its_own_sign_in_only(client, attest):
    """Not for another code, nor for another app's challenge over the same code."""
    pkce = AppPkce()
    for digest in (
        lambda code: NativeAppAttestation.digest('another-code', pkce.challenge),
        lambda code: NativeAppAttestation.digest(code, AppPkce().challenge),
        lambda code: hashlib.sha256(f'igni-device-v1.{code}'.encode()).digest(),
    ):
        code = await _code(pkce)
        assert 'is not for this request' in await _refused(client, code, pkce, attest(digest(code)))


async def test_a_platform_the_deployment_does_not_name_cannot_sign_in(client, monkeypatch):
    monkeypatch.setattr(settings, 'mobile_ios_team_id', '')
    pkce = AppPkce()
    code = await _code(pkce)
    why = await _refused(client, code, pkce, ios(NativeAppAttestation.digest(code, pkce.challenge)))
    assert 'MOBILE_IOS_TEAM_ID' in why


@pytest.mark.parametrize('lab', [True, False])
async def test_a_lab_or_a_deployment_that_names_no_app_asks_for_none(client, monkeypatch, lab):
    if lab:
        monkeypatch.setattr(settings, 'mobile_allow_unattested_devices', True)
    else:
        monkeypatch.setattr(settings, 'mobile_ios_team_id', '')
        monkeypatch.setattr(settings, 'mobile_android_cert_fingerprints', [])
    pkce = AppPkce()
    resp = await client.post('/auth/oidc/token', data=token_form(await _code(pkce), pkce))
    assert resp.status_code == 200, resp.text
