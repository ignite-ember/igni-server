"""Stand-ins for the four key services, speaking each one's real wire format."""

from __future__ import annotations

import base64
from collections.abc import Callable
import json
import os
import threading
import time
from typing import Any

from botocore.exceptions import ClientError
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import httpx

from app.services.secrets.kms.aws_kms import AwsKmsKeyService
from app.services.secrets.kms.azure_key_vault import AzureKeyVaultKeyService
from app.services.secrets.kms.gcp_kms import GcpKmsKeyService
from app.services.secrets.kms.key_service import KeyService
from app.services.secrets.kms.transit import TransitKeyService


class FakeKeyServer:
    """Holds the fake service's keys, counts calls, and can be slow or taken down."""

    def __init__(self) -> None:
        self.down = False
        #: Seconds each call blocks its thread before it is answered.
        self.delay = 0.0
        self.calls: list[str] = []
        #: The most calls that were being answered at once.
        self.most_at_once = 0
        #: Run during every call, in the caller's thread.
        self.during_a_call: Callable[[], None] = lambda: None
        self._at_once = 0
        self._lock = threading.Lock()
        self._aes: dict[str, bytes] = {}

    def is_down(self, call: str) -> bool:
        """Take a call: count it, hold it for `delay`, and say whether the service is down."""
        with self._lock:
            self.calls.append(call)
            self._at_once += 1
            self.most_at_once = max(self.most_at_once, self._at_once)
        try:
            self.during_a_call()
            time.sleep(self.delay)
        finally:
            with self._lock:
                self._at_once -= 1
        return self.down

    def aes(self, name: str) -> AESGCM:
        if name not in self._aes:
            self._aes[name] = AESGCM.generate_key(bit_length=256)
        return AESGCM(self._aes[name])

    def seal(self, name: str, data: bytes, aad: bytes) -> bytes:
        nonce = os.urandom(12)
        return nonce + self.aes(name).encrypt(nonce, data, aad)

    def open(self, name: str, blob: bytes, aad: bytes) -> bytes:
        return self.aes(name).decrypt(blob[:12], blob[12:], aad)


def transit(server: FakeKeyServer, *, key: str = 'igni-secrets', token: str = 'vault-test-token') -> KeyService:
    """Vault Transit: `/v1/<mount>/encrypt|decrypt/<key>`, `vault:v1:` ciphertexts."""

    def handle(request: httpx.Request) -> httpx.Response:
        if server.is_down(request.url.path):
            raise httpx.ConnectError('down', request=request)
        if request.headers.get('X-Vault-Token') != token:
            return httpx.Response(403, json={'errors': ['permission denied']})
        _, _, mount, action, name = request.url.path.split('/')
        body = json.loads(request.content)
        if action == 'encrypt':
            blob = server.seal(name, base64.b64decode(body['plaintext']), b'transit')
            return httpx.Response(200, json={'data': {'ciphertext': 'vault:v1:' + base64.b64encode(blob).decode()}})
        try:
            blob = base64.b64decode(body['ciphertext'].removeprefix('vault:v1:'), validate=True)
        except ValueError:
            return httpx.Response(400, json={'errors': ['invalid ciphertext: could not decode base64']})
        try:
            plain = server.open(name, blob, b'transit')
        except Exception:
            return httpx.Response(400, json={'errors': ['cipher: message authentication failed']})
        return httpx.Response(200, json={'data': {'plaintext': base64.b64encode(plain).decode()}})

    return TransitKeyService(
        addr='https://vault.test:8200', key=key, client=httpx.Client(transport=httpx.MockTransport(handle))
    )


class _FakeKms:
    """boto3's KMS client surface the service uses: encrypt and decrypt."""

    def __init__(self, server: FakeKeyServer, arn: str) -> None:
        self._server = server
        self._arn = arn

    def _check(self, name: str) -> None:
        if self._server.is_down(name):
            raise ConnectionError('KMS endpoint unreachable')

    def encrypt(self, *, KeyId: str, Plaintext: bytes, EncryptionContext: dict[str, str]) -> dict[str, Any]:
        self._check('Encrypt')
        aad = json.dumps(EncryptionContext, sort_keys=True).encode()
        return {'KeyId': self._arn, 'CiphertextBlob': self._server.seal(self._arn, Plaintext, aad)}

    def decrypt(self, *, CiphertextBlob: bytes, KeyId: str, EncryptionContext: dict[str, str]) -> dict[str, Any]:
        self._check('Decrypt')
        aad = json.dumps(EncryptionContext, sort_keys=True).encode()
        try:
            return {'KeyId': KeyId, 'Plaintext': self._server.open(KeyId, CiphertextBlob, aad)}
        except (InvalidTag, ValueError) as exc:
            raise ClientError({'Error': {'Code': 'InvalidCiphertextException', 'Message': ''}}, 'Decrypt') from exc


def aws_kms(
    server: FakeKeyServer, *, alias: str = 'alias/igni-secrets', arn: str = 'arn:aws:kms:eu-west-1:1:key/k1'
) -> KeyService:
    """AWS KMS addressed by its alias; the wraps name the key's ARN."""
    return AwsKmsKeyService(key_id=alias, client=_FakeKms(server, arn))


def gcp_kms(
    server: FakeKeyServer, *, key: str = 'projects/p/locations/global/keyRings/igni/cryptoKeys/secrets'
) -> KeyService:
    """Cloud KMS: `POST /v1/<key>:encrypt|decrypt` with additional authenticated data."""

    def handle(request: httpx.Request) -> httpx.Response:
        if server.is_down(request.url.path):
            raise httpx.ConnectError('down', request=request)
        if request.headers.get('Authorization') != 'Bearer gcp-test-token':
            return httpx.Response(401)
        name, _, action = request.url.path.removeprefix('/v1/').rpartition(':')
        body = json.loads(request.content)
        aad = base64.b64decode(body['additionalAuthenticatedData'])
        if action == 'encrypt':
            blob = server.seal(name, base64.b64decode(body['plaintext']), aad)
            return httpx.Response(
                200, json={'name': f'{name}/cryptoKeyVersions/1', 'ciphertext': base64.b64encode(blob).decode()}
            )
        try:
            plain = server.open(name, base64.b64decode(body['ciphertext']), aad)
        except Exception:
            return httpx.Response(400, json={'error': {'code': 400, 'status': 'INVALID_ARGUMENT'}})
        return httpx.Response(200, json={'plaintext': base64.b64encode(plain).decode()})

    return GcpKmsKeyService(
        key=key,
        endpoint='https://cloudkms.test',
        client=httpx.Client(transport=httpx.MockTransport(handle)),
        token=lambda: 'gcp-test-token',
    )


def azure_key_vault(
    server: FakeKeyServer, *, key_url: str = 'https://igni.vault.test/keys/secrets', version: str = 'v1'
) -> KeyService:
    """Key Vault: `wrapkey`/`unwrapkey` with RSA-OAEP-256 under a versioned key."""
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    oaep = padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None)

    def b64url(raw: bytes) -> str:
        return base64.urlsafe_b64encode(raw).decode().rstrip('=')

    def unb64url(text: str) -> bytes:
        return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))

    def handle(request: httpx.Request) -> httpx.Response:
        if server.is_down(request.url.path):
            raise httpx.ConnectError('down', request=request)
        if request.headers.get('Authorization') != 'Bearer azure-test-token':
            return httpx.Response(401)
        body = json.loads(request.content)
        if body.get('alg') != 'RSA-OAEP-256':
            return httpx.Response(400)
        if request.url.path.endswith('/wrapkey'):
            wrapped = private.public_key().encrypt(unb64url(body['value']), oaep)
            return httpx.Response(200, json={'kid': f'{key_url}/{version}', 'value': b64url(wrapped)})
        try:
            plain = private.decrypt(unb64url(body['value']), oaep)
        except Exception:
            return httpx.Response(400, json={'error': {'code': 'BadParameter'}})
        return httpx.Response(200, json={'kid': f'{key_url}/{version}', 'value': b64url(plain)})

    return AzureKeyVaultKeyService(
        key_url=key_url, client=httpx.Client(transport=httpx.MockTransport(handle)), token=lambda: 'azure-test-token'
    )


#: Each provider's name and how to build its stand-in.
FAKES = {
    'transit': transit,
    'aws_kms': aws_kms,
    'gcp_kms': gcp_kms,
    'azure_key_vault': azure_key_vault,
}
