"""Azure Key Vault: the data key is wrapped with RSA-OAEP-256 under one vault key."""

from __future__ import annotations

import base64
from collections.abc import Callable

import httpx

from app.services.secrets.cipher_errors import SecretDecryptError
from app.services.secrets.kms.enums import KmsProvider
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.kms.key_service import KeyService, WrappedKey

#: The Entra ID scope Key Vault accepts.
KEY_VAULT_SCOPE = 'https://vault.azure.net/.default'

#: Key Vault's REST version, and the wrapping algorithm (Fleet uses the same).
API_VERSION = '7.4'
ALGORITHM = 'RSA-OAEP-256'


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip('=')


def _unb64url(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def _azure_token(client_id: str) -> Callable[[], str]:
    """A token source from a user-assigned managed identity, or Azure's default chain."""
    from azure.identity import DefaultAzureCredential, ManagedIdentityCredential

    credential = ManagedIdentityCredential(client_id=client_id) if client_id else DefaultAzureCredential()

    def token() -> str:
        return str(credential.get_token(KEY_VAULT_SCOPE).token)

    return token


class AzureKeyVaultKeyService(KeyService):
    """`wrapkey` and `unwrapkey` on one key; the key's current version wraps."""

    provider = KmsProvider.AZURE_KEY_VAULT

    def __init__(
        self,
        *,
        key_url: str,
        client_id: str = '',
        timeout: float = 5.0,
        client: httpx.Client | None = None,
        token: Callable[[], str] | None = None,
    ) -> None:
        if not key_url.startswith('https://') or '/keys/' not in key_url:
            raise KmsUnavailable(
                'SECRET_KMS_PROVIDER=azure_key_vault needs SECRET_KMS_AZURE_KEY_URL as '
                'https://<vault>.vault.azure.net/keys/<name>'
            )
        self._key_url = key_url.rstrip('/')
        self._client = client or httpx.Client(timeout=timeout)
        self._token = token or _azure_token(client_id)

    def _name_url(self) -> str:
        """The key's URL without a version, which every version of it starts with."""
        base, _, rest = self._key_url.partition('/keys/')
        return f'{base}/keys/{rest.split("/")[0]}'

    def _call(self, url: str, action: str, value: bytes) -> dict[str, str]:
        try:
            bearer = self._token()
        except Exception as exc:  # noqa: BLE001 — azure-identity raises its own tree
            raise KmsUnavailable(f'no Azure credentials for Key Vault ({type(exc).__name__})') from exc
        try:
            response = self._client.post(
                f'{url}/{action}?api-version={API_VERSION}',
                json={'alg': ALGORITHM, 'value': _b64url(value)},
                headers={'Authorization': f'Bearer {bearer}'},
            )
        except httpx.HTTPError as exc:
            raise KmsUnavailable(f'Key Vault did not answer ({type(exc).__name__})') from exc
        if action == 'unwrapkey' and response.status_code == 400 and '"BadParameter"' in response.text:
            raise SecretDecryptError(f'Key Vault key {url} cannot open a stored secret: the row is damaged')
        if response.status_code != 200:
            raise KmsUnavailable(f'Key Vault refused {action} with {url} ({response.status_code})')
        return {k: str(v) for k, v in response.json().items()}

    def wrap(self, data_key: bytes) -> WrappedKey:
        answer = self._call(self._key_url, 'wrapkey', data_key)
        return WrappedKey(key_id=answer.get('kid') or self._key_url, wrapped=_unb64url(answer['value']))

    def unwrap(self, *, key_id: str, wrapped: bytes) -> bytes:
        return _unb64url(self._call(key_id, 'unwrapkey', wrapped)['value'])

    def is_current(self, key_id: str) -> bool:
        if '/keys/' in self._key_url and self._key_url.count('/') > self._name_url().count('/'):
            return key_id == self._key_url
        return key_id.startswith(self._name_url() + '/') or key_id == self._name_url()

    def describe(self) -> str:
        return f'Key Vault key {self._name_url()}'
