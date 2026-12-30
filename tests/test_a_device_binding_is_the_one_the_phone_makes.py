"""The thumbprints and binding hashes igni server checks are the ones igni mobile makes: a cross-repo contract.

The expected values come from igni mobile's own `src/mobile/device.ts`
(`thumbprint`, `attestationChallengeOf`, `bindingOf`), run on these keys
and this challenge. If either side changes how it hashes, this fails.
"""

from __future__ import annotations

from app.api.base_v1.schema.devices import Jwk
from app.services.devices.binding import b64url_encode, DeviceBinding

QUICK = Jwk(
    kty='EC',
    crv='P-256',
    x='f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU',
    y='x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0',
)
STRONG = Jwk(
    kty='EC',
    crv='P-256',
    x='gI0GAILBdu7T53akrFmMyGcsF3n5dO7MmwNBHKW5SV0',
    y='SLW_xSffzlPWrHEVI30DHM_4egVwt3NQqeUD7nMFpps',
)

BINDING = DeviceBinding('c-123', quick=QUICK, strong=STRONG)


def test_each_key_s_kid_is_its_rfc_7638_thumbprint_as_the_phone_computes_it():
    assert BINDING.kids == (
        'oKIywvGUpTVTyxMQ3bwIIeQUudfr_CkLMjCE19ECD-U',
        '_GK0r6GCoJt9zcssg9lay4obIxgCq05ntiRymRHADSU',
    )


def test_android_s_attestation_challenge_is_the_phone_s():
    assert b64url_encode(BINDING.attestation_challenge()) == '1bVFVtmoz71IVKN-I8ja1saj7rWX4jrCE7qfRym4iRc'


def test_app_attest_s_client_data_hash_is_the_phone_s():
    assert b64url_encode(BINDING.client_data_hash()) == '_KR9XTNT-QwleZ_jnyAIk_7m6Y4rWr9wYIRT5pY3wco'
