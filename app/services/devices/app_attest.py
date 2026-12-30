"""App Attest, checked as Apple's "Validating apps that connect to your server" says.

The attested key is App Attest's own, not the phone's signing keys: what
binds those is the client data hash, made over this registration's
challenge and both keys' thumbprints (`binding.py`). So a registration
that verifies here came from a genuine copy of igni mobile on a genuine
Apple device, which made these two keys for this challenge. A sign-in is
attested the same way, over its own digest
(`app/services/auth/native_attestation.py`).
"""

from __future__ import annotations

import base64
import binascii
from datetime import datetime, timezone
import hashlib

from cryptography import x509
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from pydantic import BaseModel

from app.services.devices.binding import b64url_decode, b64url_encode
from app.services.devices.cbor import Cbor, CborError
from app.services.devices.certificate_chain import CertificateChain
from app.services.devices.der import Der, DerError, OCTET_STRING, SEQUENCE
from app.services.devices.errors import AttestationRefused

NONCE = x509.ObjectIdentifier('1.2.840.113635.100.8.2')
AAGUIDS = {'production': b'appattest' + b'\x00' * 7, 'development': b'appattestdevelop'}
_WHAT = 'the App Attest attestation'


class AppAttestKey(BaseModel):
    """The attested App Attest key, kept with the device it registered."""

    key_id: str
    #: Its SubjectPublicKeyInfo, base64url DER.
    public_key: str


class AppAttestVerifier:
    def __init__(
        self,
        roots: list[x509.Certificate],
        *,
        team_id: str,
        bundle_id: str,
        environment: str,
        now: datetime | None = None,
    ) -> None:
        self._roots = roots
        self._team_id = team_id
        self._bundle_id = bundle_id
        self._environment = environment
        self._now = now

    def verify(self, *, key_id: str, attestation_object: str, client_data_hash: bytes) -> AppAttestKey:
        if not self._team_id:
            raise AttestationRefused('this server names no Apple Team ID for igni mobile (MOBILE_IOS_TEAM_ID)')
        statement, auth_data = self._object(attestation_object)
        chain = CertificateChain.of_der(statement, what=_WHAT)
        chain.verify(self._roots, now=self._now or datetime.now(timezone.utc), root_included=False)
        credential = chain.leaf
        if self._nonce(credential) != hashlib.sha256(auth_data + client_data_hash).digest():
            raise AttestationRefused(f'{_WHAT} is not for this request: its nonce differs')
        public_key = credential.public_key()
        if not isinstance(public_key, ec.EllipticCurvePublicKey):
            raise AttestationRefused(f'{_WHAT} is for a key that is not EC')
        point = public_key.public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
        key_id_bytes = self._key_id(key_id)
        if hashlib.sha256(point).digest() != key_id_bytes:
            raise AttestationRefused(f'{_WHAT} is for another key')
        self._authenticator_data(auth_data, key_id_bytes)
        spki = public_key.public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
        return AppAttestKey(key_id=key_id, public_key=b64url_encode(spki))

    @staticmethod
    def _object(encoded: str) -> tuple[list[bytes], bytes]:
        try:
            decoded = Cbor.decode(b64url_decode(encoded))
        except (CborError, binascii.Error, UnicodeDecodeError) as exc:
            raise AttestationRefused(f'{_WHAT} does not parse') from exc
        if not isinstance(decoded, dict) or decoded.get('fmt') != 'apple-appattest':
            raise AttestationRefused(f'{_WHAT} is not in the apple-appattest format')
        statement, auth_data = decoded.get('attStmt'), decoded.get('authData')
        x5c = statement.get('x5c') if isinstance(statement, dict) else None
        if (
            not isinstance(auth_data, bytes)
            or not isinstance(x5c, list)
            or len(x5c) < 2
            or not all(isinstance(der, bytes) for der in x5c)
        ):
            raise AttestationRefused(f'{_WHAT} lacks its certificates or its authenticator data')
        return [der for der in x5c if isinstance(der, bytes)], auth_data

    @staticmethod
    def _nonce(credential: x509.Certificate) -> bytes:
        try:
            value = credential.extensions.get_extension_for_oid(NONCE).value
            if not isinstance(value, x509.UnrecognizedExtension):
                raise AttestationRefused(f'{_WHAT} has a nonce this server cannot read')
            top = Der.parse(value.value)
            if not top.is_(SEQUENCE):
                raise DerError('the nonce extension is a sequence')
            tagged = top.children()[0].explicit()
            if not tagged.is_(OCTET_STRING):
                raise DerError('the nonce is an octet string')
            return tagged.octets()
        except (x509.ExtensionNotFound, DerError, IndexError) as exc:
            raise AttestationRefused(f'{_WHAT} carries no nonce') from exc

    @staticmethod
    def _key_id(key_id: str) -> bytes:
        try:
            decoded = base64.b64decode(key_id, validate=True)
        except binascii.Error:
            decoded = b''
        if len(decoded) != 32:
            raise AttestationRefused("the App Attest key id is not a key's SHA-256")
        return decoded

    def _authenticator_data(self, auth_data: bytes, key_id: bytes) -> None:
        if len(auth_data) < 55:
            raise AttestationRefused(f"{_WHAT}'s authenticator data is too short")
        app_id = f'{self._team_id}.{self._bundle_id}'
        if auth_data[:32] != hashlib.sha256(app_id.encode()).digest():
            raise AttestationRefused(f'{_WHAT} is for another app than {app_id}')
        if int.from_bytes(auth_data[33:37], 'big') != 0:
            raise AttestationRefused(f'{_WHAT} is for a key that has been used before')
        if auth_data[37:53] != AAGUIDS[self._environment]:
            raise AttestationRefused(f'{_WHAT} comes from another App Attest environment than {self._environment}')
        length = int.from_bytes(auth_data[53:55], 'big')
        if auth_data[55 : 55 + length] != key_id:
            raise AttestationRefused(f"{_WHAT}'s credential is another key")
