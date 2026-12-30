"""Android key attestation is checked with no call to Google: each fact the chain must show, and each refused.

What igni mobile sends for each key is its certificate chain, leaf first
(`IgniKeysPlugin.java`); the leaf describes the key in Android's
`KeyDescription`. These chains are built under a test root the verifier
is told to trust.
"""

from __future__ import annotations

import pytest

from app.api.base_v1.schema.devices import Jwk
from app.services.devices.android_key_attestation import AndroidKeyVerifier
from app.services.devices.binding import DeviceBinding
from app.services.devices.errors import AttestationRefused
from tests.device_attestations import AndroidAttestor, KeyFacts, PhoneKeys, SIGNER_FINGERPRINT, TestCa

CHALLENGE = 'a-challenge-from-igni-server'


@pytest.fixture
def phone() -> PhoneKeys:
    return PhoneKeys()


@pytest.fixture
def attestor() -> AndroidAttestor:
    return AndroidAttestor()


def _binding(phone: PhoneKeys) -> DeviceBinding:
    jwks = phone.jwks()
    return DeviceBinding(CHALLENGE, quick=Jwk(**jwks['quick']), strong=Jwk(**jwks['strong']))


def _verifier(attestor: AndroidAttestor, *, signers: tuple[str, ...] = (SIGNER_FINGERPRINT,)) -> AndroidKeyVerifier:
    return AndroidKeyVerifier([attestor.root.cert], package='sh.igni.mobile', signer_fingerprints=list(signers))


def _strong(phone: PhoneKeys, attestor: AndroidAttestor, **changes) -> tuple[list[str], Jwk, DeviceBinding]:
    binding = _binding(phone)
    facts = KeyFacts(challenge=binding.attestation_challenge(), **{'biometric': True, **changes})
    return attestor.chain(phone.strong.public_key(), facts), Jwk(**phone.jwks()['strong']), binding


def _refusal(attestor: AndroidAttestor, chain, jwk, binding, *, role: str = 'strong', **verifier) -> str:
    with pytest.raises(AttestationRefused) as refused:
        _verifier(attestor, **verifier).verify(chain, jwk=jwk, binding=binding, role=role)
    return refused.value.reason


def test_a_key_made_in_the_tee_for_this_challenge_by_igni_mobile_verifies(phone, attestor):
    chain, jwk, binding = _strong(phone, attestor)

    assert _verifier(attestor).verify(chain, jwk=jwk, binding=binding, role='strong') == 'tee'


def test_a_key_in_strongbox_says_so(phone, attestor):
    chain, jwk, binding = _strong(phone, attestor, level=2)

    assert _verifier(attestor).verify(chain, jwk=jwk, binding=binding, role='strong') == 'strongbox'


def test_the_quick_key_needs_no_biometric(phone, attestor):
    binding = _binding(phone)
    chain = attestor.chain(phone.quick.public_key(), KeyFacts(challenge=binding.attestation_challenge()))

    level = _verifier(attestor).verify(chain, jwk=Jwk(**phone.jwks()['quick']), binding=binding, role='quick')

    assert level == 'tee'


def test_a_chain_to_another_root_is_refused_as_an_emulator_s_would_be(phone, attestor):
    """An emulator's chain ends at Google's software root, which is not among the roots trusted."""
    chain, jwk, binding = _strong(phone, AndroidAttestor(root=TestCa('Software Attestation Root')))

    assert (
        _refusal(attestor, chain, jwk, binding)
        == "the strong key's attestation does not end at a root this server trusts"
    )


def test_a_chain_with_a_certificate_not_signed_by_the_next_is_refused(phone, attestor):
    chain, jwk, binding = _strong(phone, attestor)
    other, _, _ = _strong(PhoneKeys(), attestor)
    broken = [chain[0], other[1], chain[2]]

    assert _refusal(attestor, broken, jwk, binding) == (
        "the strong key's attestation is broken: a certificate is not signed by the next"
    )


def test_an_attestation_of_another_key_is_refused(phone, attestor):
    chain, _, binding = _strong(phone, attestor)

    assert (
        _refusal(attestor, chain, Jwk(**phone.jwks()['quick']), binding)
        == "the strong key's attestation is for another key"
    )


def test_another_registration_s_challenge_is_refused(phone, attestor):
    chain, jwk, _ = _strong(phone, attestor)
    jwks = phone.jwks()
    later = DeviceBinding('another-challenge', quick=Jwk(**jwks['quick']), strong=Jwk(**jwks['strong']))

    assert _refusal(attestor, chain, jwk, later) == (
        "the strong key's attestation is not for this request: its challenge differs"
    )


@pytest.mark.parametrize(
    ('changes', 'reason'),
    [
        ({'level': 0}, "shows a key kept in software, not in the phone's secure hardware"),
        ({'level': 1, 'keymint_level': 0}, "shows a key kept in software, not in the phone's secure hardware"),
        ({'curve': 2}, 'is not for an EC P-256 signing key'),
        ({'purposes': (3,)}, 'is not for an EC P-256 signing key'),
        ({'origin': 2}, 'shows a key brought into the phone, not made there'),
        ({'locked': False}, 'shows a phone whose bootloader is unlocked, or that did not boot a verified system'),
        ({'boot_state': 2}, 'shows a phone whose bootloader is unlocked, or that did not boot a verified system'),
        ({'package': 'com.example.other'}, 'is for a key another app made, not igni mobile'),
        ({'signer': b'\x00' * 32}, 'is from a copy of igni mobile signed by someone else'),
        ({'biometric': False}, 'shows a key that signs without a strong biometric each time'),
        ({'auth_timeout': 30}, 'shows a key that signs without a strong biometric each time'),
    ],
)
def test_each_fact_the_strong_key_must_show_is_checked(phone, attestor, changes, reason):
    chain, jwk, binding = _strong(phone, attestor, **changes)

    assert _refusal(attestor, chain, jwk, binding) == f"the strong key's attestation {reason}"


def test_a_server_that_names_no_signing_certificate_refuses(phone, attestor):
    chain, jwk, binding = _strong(phone, attestor)

    assert _refusal(attestor, chain, jwk, binding, signers=()) == (
        'this server names no signing certificate for igni mobile on Android (MOBILE_ANDROID_CERT_FINGERPRINTS)'
    )


def test_a_server_with_no_google_root_refuses(phone, attestor):
    chain, jwk, binding = _strong(phone, attestor)

    with pytest.raises(AttestationRefused) as refused:
        AndroidKeyVerifier([], package='sh.igni.mobile', signer_fingerprints=[SIGNER_FINGERPRINT]).verify(
            chain, jwk=jwk, binding=binding, role='strong'
        )

    assert refused.value.reason == "this server trusts no root for the strong key's attestation"


def test_a_chain_that_does_not_parse_is_refused(phone, attestor):
    chain, jwk, binding = _strong(phone, attestor)

    assert _refusal(attestor, ['AAAA', *chain[1:]], jwk, binding) == (
        "a certificate in the strong key's attestation does not parse"
    )


def test_an_organisation_s_own_build_is_trusted_under_its_own_package(phone):
    """`MOBILE_APP_ID` names the package; igni's own is then another app."""
    attestor = AndroidAttestor()
    theirs = AndroidKeyVerifier(
        [attestor.root.cert], package='com.example.igni', signer_fingerprints=[SIGNER_FINGERPRINT]
    )

    chain, jwk, binding = _strong(phone, attestor, package='com.example.igni')
    assert theirs.verify(chain, jwk=jwk, binding=binding, role='strong') in ('tee', 'strongbox')

    chain, jwk, binding = _strong(phone, attestor)
    with pytest.raises(AttestationRefused, match='another app made'):
        theirs.verify(chain, jwk=jwk, binding=binding, role='strong')
