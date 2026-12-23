"""A secret sealed under its own AES-256-GCM data key, the key wrapped by the key service."""

from __future__ import annotations

import os

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.config import settings
from app.services.secrets.cipher_errors import SecretDecryptError
from app.services.secrets.kms.data_key_cache import DataKeyCache
from app.services.secrets.kms.exceptions import KmsUnavailable
from app.services.secrets.kms.key_service import KeyService
from app.services.secrets.kms.schemas import Envelope


class EnvelopeCipher:
    """Seals and opens envelopes; unwrapped data keys stay in memory only, briefly."""

    def __init__(self, cache: DataKeyCache | None = None) -> None:
        self._cache = cache or DataKeyCache(seconds=settings.secret_kms_cache_seconds)

    def seal(self, service: KeyService, plaintext: str) -> str:
        """A new data key for this secret, wrapped by the key service."""
        data_key = AESGCM.generate_key(bit_length=256)
        wrapped = service.wrap(data_key)
        nonce = os.urandom(12)
        associated = Envelope.associated_data_for(service.provider, wrapped.key_id)
        ciphertext = AESGCM(data_key).encrypt(nonce, plaintext.encode(), associated)
        self._cache.put(service.provider.value, wrapped.key_id, wrapped.wrapped, data_key)
        return Envelope.sealed(
            provider=service.provider,
            key_id=wrapped.key_id,
            wrapped=wrapped.wrapped,
            nonce=nonce,
            ciphertext=ciphertext,
        ).stored()

    def open(self, service: KeyService | None, stored: str) -> str:
        """The secret an envelope holds; fails closed when its data key cannot be had."""
        envelope = Envelope.parse(stored)
        wrapped = envelope.wrapped_bytes()
        data_key = self._cache.get(envelope.provider.value, envelope.key_id, wrapped)
        if data_key is None:
            if service is None:
                raise KmsUnavailable(
                    f'a stored secret is wrapped by {envelope.provider.value} ({envelope.key_id}), and '
                    'SECRET_KMS_PROVIDER is not set: configure the key service it was stored with'
                )
            if service.provider is not envelope.provider:
                raise KmsUnavailable(
                    f'a stored secret is wrapped by {envelope.provider.value}, but SECRET_KMS_PROVIDER is '
                    f'{service.provider.value}: it can only be read with the key service it was stored with'
                )
            data_key = service.unwrap(key_id=envelope.key_id, wrapped=wrapped)
            self._cache.put(envelope.provider.value, envelope.key_id, wrapped, data_key)
        return self._opened(envelope, data_key)

    def open_cached(self, stored: str) -> str | None:
        """The secret, if its data key is in memory; never calls the key service."""
        envelope = Envelope.parse(stored)
        data_key = self._cache.get(envelope.provider.value, envelope.key_id, envelope.wrapped_bytes())
        return None if data_key is None else self._opened(envelope, data_key)

    @staticmethod
    def _opened(envelope: Envelope, data_key: bytes) -> str:
        try:
            return (
                AESGCM(data_key)
                .decrypt(envelope.nonce_bytes(), envelope.ciphertext_bytes(), envelope.associated_data())
                .decode()
            )
        except (InvalidTag, ValueError) as exc:
            raise SecretDecryptError('a stored secret did not open under its data key: the row is damaged') from exc

    def forget(self) -> None:
        """Drop every cached data key."""
        self._cache.clear()
