"""Vault or OpenBao Transit: the data key is encrypted under a named Transit key."""

from __future__ import annotations

import base64
import os
from pathlib import Path

import httpx

from app.services.secrets.cipher_errors import SecretDecryptError
from app.services.secrets.kms.enums import KmsProvider
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.kms.key_service import KeyService, WrappedKey

#: What Transit says of a value it cannot open, as against a key, token or seal in the way.
_DAMAGED = ('invalid ciphertext', 'message authentication failed')


class TransitKeyService(KeyService):
    """`transit/encrypt` and `transit/decrypt` under one key, over Vault's HTTP API."""

    provider = KmsProvider.TRANSIT

    def __init__(
        self,
        *,
        addr: str,
        key: str,
        mount: str = 'transit',
        namespace: str = '',
        token_file: str = '',
        ca_file: str = '',
        timeout: float = 5.0,
        client: httpx.Client | None = None,
    ) -> None:
        if not addr or not key:
            raise KmsUnavailable('SECRET_KMS_PROVIDER=transit needs SECRET_KMS_TRANSIT_ADDR and SECRET_KMS_TRANSIT_KEY')
        self._addr = addr.rstrip('/')
        self._key = key
        self._mount = mount.strip('/') or 'transit'
        self._namespace = namespace
        self._token_file = token_file
        self._client = client or httpx.Client(timeout=timeout, verify=ca_file or True)

    def _token(self) -> str:
        if self._token_file:
            try:
                return Path(self._token_file).read_text().strip()
            except OSError as exc:
                raise KmsUnavailable(f'the Vault token file {self._token_file} cannot be read') from exc
        token = os.environ.get('VAULT_TOKEN', '')
        if not token:
            raise KmsUnavailable('no Vault token: set SECRET_KMS_TRANSIT_TOKEN_FILE or VAULT_TOKEN')
        return token

    def _call(self, action: str, key: str, body: dict[str, str]) -> dict[str, str]:
        headers = {'X-Vault-Token': self._token()}
        if self._namespace:
            headers['X-Vault-Namespace'] = self._namespace
        url = f'{self._addr}/v1/{self._mount}/{action}/{key}'
        try:
            response = self._client.post(url, json=body, headers=headers)
        except httpx.HTTPError as exc:
            raise KmsUnavailable(f'Vault Transit did not answer ({type(exc).__name__})') from exc
        if response.status_code == 400 and any(said in response.text for said in _DAMAGED):
            raise SecretDecryptError(f'Vault Transit key {key} cannot open a stored secret: the row is damaged')
        if response.status_code != 200:
            raise KmsUnavailable(f'Vault Transit refused {action} with key {key} ({response.status_code})')
        data = response.json().get('data') or {}
        return {k: str(v) for k, v in data.items()}

    def wrap(self, data_key: bytes) -> WrappedKey:
        data = self._call('encrypt', self._key, {'plaintext': base64.b64encode(data_key).decode()})
        return WrappedKey(key_id=self._key, wrapped=data['ciphertext'].encode())

    def unwrap(self, *, key_id: str, wrapped: bytes) -> bytes:
        try:
            ciphertext = wrapped.decode()
        except UnicodeDecodeError as exc:
            raise SecretDecryptError(f'Vault Transit key {key_id} never wrote this: the row is damaged') from exc
        data = self._call('decrypt', key_id, {'ciphertext': ciphertext})
        return base64.b64decode(data['plaintext'])

    def is_current(self, key_id: str) -> bool:
        return key_id == self._key

    def describe(self) -> str:
        return f'Vault Transit key {self._key} at {self._addr}'
