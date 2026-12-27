"""What a registration's attestation must carry, computed as the phone computes it (igni mobile's `device.ts`).

- Each key's `kid` is its RFC 7638 thumbprint.
- Android's key attestation carries `SHA-256("igni-device-v1." + challenge)`
  as each key's attestation challenge.
- App Attest's client data hash is `SHA-256("igni-device-v1." + challenge +
  "." + kid(quick) + "." + kid(strong))`, binding both keys to the attested
  app instance.
"""

from __future__ import annotations

import base64
import hashlib

from cryptography.hazmat.primitives.asymmetric import ec

from app.api.base_v1.schema.devices import Jwk

TAG = 'igni-device-v1'


def b64url_decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


class DeviceBinding:
    """One registration's challenge and keys, and the digests its attestation is checked against."""

    def __init__(self, challenge: str, *, quick: Jwk, strong: Jwk) -> None:
        self._challenge = challenge
        self._quick = quick
        self._strong = strong

    @staticmethod
    def thumbprint(jwk: Jwk) -> str:
        """RFC 7638: the required members in lexicographic order, no whitespace."""
        members = f'{{"crv":"{jwk.crv}","kty":"{jwk.kty}","x":"{jwk.x}","y":"{jwk.y}"}}'
        return b64url_encode(hashlib.sha256(members.encode('ascii')).digest())

    @staticmethod
    def public_key(jwk: Jwk) -> ec.EllipticCurvePublicKey:
        """The key, or ValueError when the point is not on P-256."""
        numbers = ec.EllipticCurvePublicNumbers(
            int.from_bytes(b64url_decode(jwk.x), 'big'), int.from_bytes(b64url_decode(jwk.y), 'big'), ec.SECP256R1()
        )
        return numbers.public_key()

    @property
    def kids(self) -> tuple[str, str]:
        return self.thumbprint(self._quick), self.thumbprint(self._strong)

    def attestation_challenge(self) -> bytes:
        """What each Android key's attestation must carry."""
        return hashlib.sha256(f'{TAG}.{self._challenge}'.encode()).digest()

    def client_data_hash(self) -> bytes:
        """What App Attest's attestation must have been made over."""
        quick, strong = self.kids
        return hashlib.sha256(f'{TAG}.{self._challenge}.{quick}.{strong}'.encode()).digest()
