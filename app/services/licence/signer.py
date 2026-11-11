"""Signing a licence: what Ignite Ember's issuing tool and the tests do.

Holds no key. The caller hands over the private key it loaded, from a
file or the environment on the issuing machine
(`tools/licence/issue_licence.py`), or the test key in the tests.
"""

from __future__ import annotations

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from .format import LicenceEnvelope, LicencePayload
from .verifier import Base64Url


class LicenceSigner:
    """Turns a payload into a licence file, signed with one key."""

    def __init__(self, private_key: Ed25519PrivateKey, *, key_id: str) -> None:
        self._key = private_key
        self._key_id = key_id

    def sign(self, payload: LicencePayload) -> bytes:
        """The licence file's bytes. The payload is validated again on the way out.

        Only the fields the licence names are signed. A module that says
        nothing about a band must not carry one, and the factory must not
        name a band at all — so the bytes say exactly what was asked for.
        """
        payload_bytes = (
            LicencePayload.model_validate(payload.model_dump(exclude_unset=True))
            .model_dump_json(exclude_unset=True)
            .encode('utf-8')
        )
        envelope = LicenceEnvelope(
            igni_licence=1,
            key_id=self._key_id,
            payload=Base64Url.encode(payload_bytes),
            signature=Base64Url.encode(self._key.sign(payload_bytes)),
        )
        return envelope.model_dump_json(indent=2).encode('utf-8') + b'\n'
