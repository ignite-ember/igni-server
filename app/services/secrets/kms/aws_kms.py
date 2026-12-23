"""AWS KMS: the data key is encrypted under one KMS key, with boto3's credential chain."""

from __future__ import annotations

import os
from typing import Any

from app.services.secrets.cipher_errors import SecretDecryptError
from app.services.secrets.kms.enums import KmsProvider
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.kms.key_service import KeyService, WrappedKey

#: Bound into every wrap, so a blob from another use of the same key does not unwrap here.
ENCRYPTION_CONTEXT = {'igni': 'stored-secret'}


#: AWS's codes for a blob the key did not make, as against a key or a permission in the way.
_DAMAGED = ('InvalidCiphertextException', 'IncorrectKeyException')


class AwsKmsKeyService(KeyService):
    """`Encrypt` and `Decrypt` under one key; credentials from the environment, a profile or the instance."""

    provider = KmsProvider.AWS_KMS

    def __init__(
        self, *, key_id: str, region: str = '', endpoint: str = '', timeout: float = 5.0, client: Any = None
    ) -> None:
        if not key_id:
            raise KmsUnavailable('SECRET_KMS_PROVIDER=aws_kms needs SECRET_KMS_AWS_KEY_ID')
        self._key_id = key_id
        self._arn: str | None = key_id if key_id.startswith('arn:aws') and ':key/' in key_id else None
        self._client = client or self._built(region=region, endpoint=endpoint, timeout=timeout)

    @staticmethod
    def _built(*, region: str, endpoint: str, timeout: float) -> Any:
        import boto3
        from botocore.config import Config

        config = Config(connect_timeout=timeout, read_timeout=timeout, retries={'max_attempts': 2})
        return boto3.client('kms', region_name=region or None, endpoint_url=endpoint or None, config=config)

    def wrap(self, data_key: bytes) -> WrappedKey:
        try:
            answer = self._client.encrypt(KeyId=self._key_id, Plaintext=data_key, EncryptionContext=ENCRYPTION_CONTEXT)
        except Exception as exc:  # noqa: BLE001 — botocore raises its own tree; the type is the reason
            raise KmsUnavailable(f'AWS KMS refused to wrap with {self._key_id} ({type(exc).__name__})') from exc
        self._arn = str(answer['KeyId'])
        return WrappedKey(key_id=self._arn, wrapped=bytes(answer['CiphertextBlob']))

    def unwrap(self, *, key_id: str, wrapped: bytes) -> bytes:
        try:
            answer = self._client.decrypt(CiphertextBlob=wrapped, KeyId=key_id, EncryptionContext=ENCRYPTION_CONTEXT)
        except Exception as exc:  # noqa: BLE001
            if getattr(exc, 'response', {}).get('Error', {}).get('Code') in _DAMAGED:
                raise SecretDecryptError(
                    f'AWS KMS key {key_id} cannot open a stored secret: the row is damaged'
                ) from exc
            raise KmsUnavailable(f'AWS KMS refused to unwrap with {key_id} ({type(exc).__name__})') from exc
        return bytes(answer['Plaintext'])

    def _current_arn(self) -> str:
        """The key's ARN; an alias is resolved by wrapping a throwaway key, which needs no further permission."""
        return self._arn or self.wrap(os.urandom(32)).key_id

    def is_current(self, key_id: str) -> bool:
        return key_id == self._current_arn()

    def describe(self) -> str:
        return f'AWS KMS key {self._key_id}'
