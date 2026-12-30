"""App Attest is checked as Apple's "Validating apps that connect to your server" says, each step refused in turn.

igni mobile sends the attested key's id as Apple gives it and the
attestation object, base64url (`IgniKeysPlugin.swift`); the client data
hash binds the registration's challenge and both signing keys.
"""

from __future__ import annotations

import hashlib

import pytest

from app.services.devices.app_attest import AppAttestVerifier
from app.services.devices.errors import AttestationRefused
from tests.device_attestations import AppAttestor, TEAM_ID, TestCa

CLIENT_DATA_HASH = hashlib.sha256(b'igni-device-v1.challenge.quick.strong').digest()


@pytest.fixture
def apple() -> AppAttestor:
    return AppAttestor()


def _verifier(apple: AppAttestor, *, team_id: str = TEAM_ID, environment: str = 'production') -> AppAttestVerifier:
    return AppAttestVerifier([apple.root.cert], team_id=team_id, bundle_id='sh.igni.mobile', environment=environment)


def _refusal(
    verifier: AppAttestVerifier, key_id: str, attestation: str, client_data_hash: bytes = CLIENT_DATA_HASH
) -> str:
    with pytest.raises(AttestationRefused) as refused:
        verifier.verify(key_id=key_id, attestation_object=attestation, client_data_hash=client_data_hash)
    return refused.value.reason


def test_an_attestation_of_igni_mobile_for_this_binding_verifies_and_keeps_the_key(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH)

    key = _verifier(apple).verify(key_id=key_id, attestation_object=attestation, client_data_hash=CLIENT_DATA_HASH)

    assert key.key_id == key_id
    assert key.public_key


def test_an_attestation_made_over_another_binding_is_refused(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH)

    assert _refusal(_verifier(apple), key_id, attestation, hashlib.sha256(b'other').digest()) == (
        'the App Attest attestation is not for this request: its nonce differs'
    )


def test_a_certificate_whose_nonce_is_another_s_is_refused(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH, nonce=b'\x00' * 32)

    assert _refusal(_verifier(apple), key_id, attestation) == (
        'the App Attest attestation is not for this request: its nonce differs'
    )


def test_another_key_id_is_refused(apple):
    _, attestation = apple.attest(CLIENT_DATA_HASH)
    other_key_id, _ = apple.attest(CLIENT_DATA_HASH)

    assert _refusal(_verifier(apple), other_key_id, attestation) == 'the App Attest attestation is for another key'


def test_another_app_is_refused(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH, app_id=f'{TEAM_ID}.com.example.other')

    assert _refusal(_verifier(apple), key_id, attestation) == (
        f'the App Attest attestation is for another app than {TEAM_ID}.sh.igni.mobile'
    )


def test_igni_mobile_signed_by_another_team_is_refused(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH, app_id='ZZZZZ99999.sh.igni.mobile')

    assert _refusal(_verifier(apple), key_id, attestation) == (
        f'the App Attest attestation is for another app than {TEAM_ID}.sh.igni.mobile'
    )


def test_a_development_build_is_refused_where_production_is_required(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH, environment='development')

    assert _refusal(_verifier(apple), key_id, attestation) == (
        'the App Attest attestation comes from another App Attest environment than production'
    )


def test_a_development_build_verifies_where_development_is_named(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH, environment='development')

    key = _verifier(apple, environment='development').verify(
        key_id=key_id, attestation_object=attestation, client_data_hash=CLIENT_DATA_HASH
    )

    assert key.key_id == key_id


def test_a_key_used_before_is_refused(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH, counter=1)

    assert _refusal(_verifier(apple), key_id, attestation) == (
        'the App Attest attestation is for a key that has been used before'
    )


def test_an_attestation_under_another_root_is_refused(apple):
    stranger = AppAttestor(root=TestCa('Not Apple'))
    key_id, attestation = stranger.attest(CLIENT_DATA_HASH)

    assert _refusal(_verifier(apple), key_id, attestation) == (
        'the App Attest attestation was not issued by a root this server trusts'
    )


def test_a_server_with_no_team_id_refuses(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH)

    assert _refusal(_verifier(apple, team_id=''), key_id, attestation) == (
        'this server names no Apple Team ID for igni mobile (MOBILE_IOS_TEAM_ID)'
    )


def test_a_server_with_no_apple_root_refuses(apple):
    key_id, attestation = apple.attest(CLIENT_DATA_HASH)
    verifier = AppAttestVerifier([], team_id=TEAM_ID, bundle_id='sh.igni.mobile', environment='production')

    assert _refusal(verifier, key_id, attestation) == 'this server trusts no root for the App Attest attestation'


@pytest.mark.parametrize('garbage', ['', 'AAAA', 'oWNmbXRkbm9uZQ'])
def test_an_object_that_is_not_an_app_attest_attestation_is_refused(apple, garbage):
    key_id, _ = apple.attest(CLIENT_DATA_HASH)

    assert _refusal(_verifier(apple), key_id, garbage) in {
        'the App Attest attestation does not parse',
        'the App Attest attestation is not in the apple-appattest format',
    }
