"""Google Cloud KMS: the data key is encrypted under one crypto key, over the REST API."""

from __future__ import annotations

import base64
from collections.abc import Callable

import httpx

from app.services.secrets.cipher_errors import SecretDecryptError
from app.services.secrets.kms.enums import KmsProvider
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.kms.key_service import KeyService, WrappedKey

#: The OAuth scope Cloud KMS accepts.
GCP_KMS_SCOPE = 'https://www.googleapis.com/auth/cloudkms'

#: Bound into every wrap, so a ciphertext from another use of the same key does not decrypt here.
ASSOCIATED_DATA = b'igni:stored-secret'


def _google_token(credentials_file: str) -> Callable[[], str]:
    """A token source from a service account file, or Google's default credentials."""
    import google.auth
    import google.auth.transport.requests
    from google.oauth2 import service_account

    if credentials_file:
        credentials = service_account.Credentials.from_service_account_file(credentials_file, scopes=[GCP_KMS_SCOPE])
    else:
        credentials, _project = google.auth.default(scopes=[GCP_KMS_SCOPE])

    def token() -> str:
        if not credentials.valid:
            credentials.refresh(google.auth.transport.requests.Request())
        return str(credentials.token)

    return token


class GcpKmsKeyService(KeyService):
    """`:encrypt` and `:decrypt` on one crypto key; the key's primary version wraps."""

    provider = KmsProvider.GCP_KMS

    def __init__(
        self,
        *,
        key: str,
        credentials_file: str = '',
        endpoint: str = 'https://cloudkms.googleapis.com',
        timeout: float = 5.0,
        client: httpx.Client | None = None,
        token: Callable[[], str] | None = None,
    ) -> None:
        if not key or '/cryptoKeys/' not in key:
            raise KmsUnavailable(
                'SECRET_KMS_PROVIDER=gcp_kms needs SECRET_KMS_GCP_KEY as '
                'projects/<project>/locations/<location>/keyRings/<ring>/cryptoKeys/<key>'
            )
        self._key = key.split('/cryptoKeyVersions/')[0]
        self._endpoint = endpoint.rstrip('/')
        self._client = client or httpx.Client(timeout=timeout)
        self._token = token or _google_token(credentials_file)

    def _call(self, key: str, action: str, body: dict[str, str]) -> dict[str, str]:
        try:
            bearer = self._token()
        except Exception as exc:  # noqa: BLE001 — google-auth raises its own tree
            raise KmsUnavailable(f'no Google credentials for Cloud KMS ({type(exc).__name__})') from exc
        try:
            response = self._client.post(
                f'{self._endpoint}/v1/{key}:{action}', json=body, headers={'Authorization': f'Bearer {bearer}'}
            )
        except httpx.HTTPError as exc:
            raise KmsUnavailable(f'Cloud KMS did not answer ({type(exc).__name__})') from exc
        if action == 'decrypt' and response.status_code == 400 and '"INVALID_ARGUMENT"' in response.text:
            raise SecretDecryptError(f'Cloud KMS key {key} cannot open a stored secret: the row is damaged')
        if response.status_code != 200:
            raise KmsUnavailable(f'Cloud KMS refused {action} with {key} ({response.status_code})')
        return {k: str(v) for k, v in response.json().items()}

    def wrap(self, data_key: bytes) -> WrappedKey:
        answer = self._call(
            self._key,
            'encrypt',
            {
                'plaintext': base64.b64encode(data_key).decode(),
                'additionalAuthenticatedData': base64.b64encode(ASSOCIATED_DATA).decode(),
            },
        )
        return WrappedKey(key_id=self._key, wrapped=base64.b64decode(answer['ciphertext']))

    def unwrap(self, *, key_id: str, wrapped: bytes) -> bytes:
        answer = self._call(
            key_id,
            'decrypt',
            {
                'ciphertext': base64.b64encode(wrapped).decode(),
                'additionalAuthenticatedData': base64.b64encode(ASSOCIATED_DATA).decode(),
            },
        )
        return base64.b64decode(answer['plaintext'])

    def is_current(self, key_id: str) -> bool:
        return key_id == self._key

    def describe(self) -> str:
        return f'Cloud KMS key {self._key}'
