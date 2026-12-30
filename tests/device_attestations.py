"""Attestations as phones make them, signed by test roots: Android key attestation chains and App Attest objects.

The real roots are Google's and Apple's; these tests trust their own
instead, through the `attestation_roots` dependency, and build what a
phone would send — with any one fact changed to see it refused.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import hashlib

from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from cryptography.x509.oid import NameOID

from app.services.devices.android_key_attestation import KEY_DESCRIPTION
from app.services.devices.app_attest import AAGUIDS, NONCE

#: The SHA-256 of the certificate igni mobile for Android is signed with, in these tests.
SIGNER_DIGEST = hashlib.sha256(b'igni mobile test signing certificate').digest()
SIGNER_FINGERPRINT = ':'.join(f'{b:02X}' for b in SIGNER_DIGEST)
TEAM_ID = 'ABCDE12345'


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


# ── DER, written ─────────────────────────────────────────────────────


def _tlv(identifier: bytes, content: bytes) -> bytes:
    n = len(content)
    if n < 0x80:
        length = bytes([n])
    else:
        raw = n.to_bytes((n.bit_length() + 7) // 8, 'big')
        length = bytes([0x80 | len(raw)]) + raw
    return identifier + length + content


def seq(*items: bytes) -> bytes:
    return _tlv(b'\x30', b''.join(items))


def set_of(*items: bytes) -> bytes:
    return _tlv(b'\x31', b''.join(sorted(items)))


def integer(value: int) -> bytes:
    return _tlv(b'\x02', value.to_bytes(max(1, (value.bit_length() + 8) // 8), 'big', signed=True))


def enumerated(value: int) -> bytes:
    return _tlv(b'\x0a', value.to_bytes(1, 'big'))


def octets(data: bytes) -> bytes:
    return _tlv(b'\x04', data)


def boolean(value: bool) -> bytes:
    return _tlv(b'\x01', b'\xff' if value else b'\x00')


def explicit(tag: int, inner: bytes) -> bytes:
    if tag < 31:
        return _tlv(bytes([0xA0 | tag]), inner)
    digits = [tag & 0x7F]
    tag >>= 7
    while tag:
        digits.append(0x80 | (tag & 0x7F))
        tag >>= 7
    return _tlv(bytes([0xBF]) + bytes(reversed(digits)), inner)


# ── Certificates ─────────────────────────────────────────────────────


def _certificate(
    subject: x509.Name,
    public_key: ec.EllipticCurvePublicKey,
    *,
    issuer_name: x509.Name,
    issuer_key: ec.EllipticCurvePrivateKey,
    ca: bool,
    extensions: tuple[tuple[x509.ObjectIdentifier, bytes], ...] = (),
) -> x509.Certificate:
    now = datetime.now(timezone.utc)
    builder = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer_name)
        .public_key(public_key)
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=365))
        .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
    )
    for oid, value in extensions:
        builder = builder.add_extension(x509.UnrecognizedExtension(oid, value), critical=False)
    return builder.sign(issuer_key, hashes.SHA256())


class TestCa:
    """A certificate authority of these tests' own: a root, or issued by another."""

    __test__ = False

    def __init__(
        self, name: str, *, key: ec.EllipticCurvePrivateKey | None = None, issuer: TestCa | None = None
    ) -> None:
        self.key = key or ec.generate_private_key(ec.SECP256R1())
        self.name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
        by = issuer or self
        self.cert = _certificate(self.name, self.key.public_key(), issuer_name=by.name, issuer_key=by.key, ca=True)

    def issue(
        self,
        subject: x509.Name,
        public_key: ec.EllipticCurvePublicKey,
        *,
        extensions: tuple[tuple[x509.ObjectIdentifier, bytes], ...] = (),
    ) -> x509.Certificate:
        return _certificate(
            subject, public_key, issuer_name=self.name, issuer_key=self.key, ca=False, extensions=extensions
        )

    def child(self, name: str) -> TestCa:
        return TestCa(name, issuer=self)


def der(cert: x509.Certificate) -> bytes:
    return cert.public_bytes(Encoding.DER)


# ── Android key attestation ──────────────────────────────────────────


@dataclass
class KeyFacts:
    """What an attested key's description says; change one to make it untrue."""

    challenge: bytes
    level: int = 1
    keymint_level: int | None = None
    purposes: tuple[int, ...] = (2,)
    algorithm: int = 3
    curve: int = 1
    origin: int = 0
    locked: bool = True
    boot_state: int = 0
    package: str = 'sh.igni.mobile'
    signer: bytes = SIGNER_DIGEST
    biometric: bool = False
    auth_timeout: int | None = None

    def encoded(self) -> bytes:
        hardware = [
            explicit(1, set_of(*[integer(p) for p in self.purposes])),
            explicit(2, integer(self.algorithm)),
            explicit(10, integer(self.curve)),
        ]
        hardware.append(explicit(504, integer(2)) if self.biometric else explicit(503, b'\x05\x00'))
        if self.auth_timeout is not None:
            hardware.append(explicit(505, integer(self.auth_timeout)))
        hardware += [
            explicit(702, integer(self.origin)),
            explicit(
                704, seq(octets(b'\x01' * 32), boolean(self.locked), enumerated(self.boot_state), octets(b'\x02' * 32))
            ),
        ]
        application = seq(set_of(seq(octets(self.package.encode()), integer(1))), set_of(octets(self.signer)))
        software = [explicit(709, octets(application))]
        return seq(
            integer(200),
            enumerated(self.level),
            integer(200),
            enumerated(self.level if self.keymint_level is None else self.keymint_level),
            octets(self.challenge),
            octets(b''),
            seq(*software),
            seq(*hardware),
        )


@dataclass
class AndroidAttestor:
    """A phone's attestation hardware: a batch certificate under a root."""

    root: TestCa = field(default_factory=lambda: TestCa('Test Key Attestation Root'))

    def chain(self, key: ec.EllipticCurvePublicKey, facts: KeyFacts) -> list[str]:
        batch = self.root.child('Test Attestation Batch')
        leaf = batch.issue(
            x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'Android Keystore Key')]),
            key,
            extensions=((KEY_DESCRIPTION, facts.encoded()),),
        )
        return [b64url(der(c)) for c in (leaf, batch.cert, self.root.cert)]


# ── App Attest ───────────────────────────────────────────────────────


def _cbor_head(major: int, n: int) -> bytes:
    if n < 24:
        return bytes([major << 5 | n])
    for info, size in ((24, 1), (25, 2), (26, 4)):
        if n < 1 << (8 * size):
            return bytes([major << 5 | info]) + n.to_bytes(size, 'big')
    raise ValueError(n)


def cbor(value: object) -> bytes:
    if isinstance(value, bytes):
        return _cbor_head(2, len(value)) + value
    if isinstance(value, str):
        encoded = value.encode()
        return _cbor_head(3, len(encoded)) + encoded
    if isinstance(value, int):
        return _cbor_head(0, value)
    if isinstance(value, list):
        return _cbor_head(4, len(value)) + b''.join(cbor(v) for v in value)
    if isinstance(value, dict):
        return _cbor_head(5, len(value)) + b''.join(cbor(k) + cbor(v) for k, v in value.items())
    raise TypeError(value)


@dataclass
class AppAttestor:
    """Apple's attestation service, with a root of these tests' own."""

    root: TestCa = field(
        default_factory=lambda: TestCa('Test App Attestation Root', key=ec.generate_private_key(ec.SECP384R1()))
    )

    def attest(
        self,
        client_data_hash: bytes,
        *,
        app_id: str = f'{TEAM_ID}.sh.igni.mobile',
        environment: str = 'production',
        counter: int = 0,
        nonce: bytes | None = None,
    ) -> tuple[str, str]:
        """The key id (base64, as Apple gives it) and the attestation object (base64url)."""
        key = ec.generate_private_key(ec.SECP256R1())
        point = key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
        key_id = hashlib.sha256(point).digest()
        auth_data = (
            hashlib.sha256(app_id.encode()).digest()
            + b'\x40'
            + counter.to_bytes(4, 'big')
            + AAGUIDS[environment]
            + len(key_id).to_bytes(2, 'big')
            + key_id
            + b'\xa0'
        )
        intermediate = self.root.child('Test App Attestation CA 1')
        credential = intermediate.issue(
            x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, key_id.hex())]),
            key.public_key(),
            extensions=(
                (NONCE, seq(explicit(1, octets(nonce or hashlib.sha256(auth_data + client_data_hash).digest())))),
            ),
        )
        statement = {'x5c': [der(credential), der(intermediate.cert)], 'receipt': b'receipt'}
        encoded = cbor({'fmt': 'apple-appattest', 'attStmt': statement, 'authData': auth_data})
        return base64.b64encode(key_id).decode(), b64url(encoded)


# ── The phone's keys ─────────────────────────────────────────────────


class PhoneKeys:
    def __init__(self) -> None:
        self.quick = ec.generate_private_key(ec.SECP256R1())
        self.strong = ec.generate_private_key(ec.SECP256R1())

    @staticmethod
    def jwk(key: ec.EllipticCurvePrivateKey) -> dict[str, str]:
        numbers = key.public_key().public_numbers()
        return {
            'kty': 'EC',
            'crv': 'P-256',
            'x': b64url(numbers.x.to_bytes(32, 'big')),
            'y': b64url(numbers.y.to_bytes(32, 'big')),
        }

    def jwks(self) -> dict[str, dict[str, str]]:
        return {'quick': self.jwk(self.quick), 'strong': self.jwk(self.strong)}
