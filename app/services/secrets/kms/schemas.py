"""The stored form of a secret sealed under the key service."""

from __future__ import annotations

import base64
import binascii
import json

from pydantic import BaseModel, ValidationError

from app.services.secrets.cipher_errors import SecretDecryptError
from app.services.secrets.kms.enums import KmsProvider

#: What every envelope's text starts with; a Fernet token never does.
ENVELOPE_PREFIX = 'igni-kms1.'


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip('=')


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


class Envelope(BaseModel):
    """A secret encrypted under its own data key, with that key wrapped by the key service."""

    provider: KmsProvider
    key_id: str
    wrapped_key: str
    nonce: str
    ciphertext: str

    @staticmethod
    def is_envelope(stored: str) -> bool:
        """Whether a stored value is an envelope rather than a Fernet token."""
        return stored.startswith(ENVELOPE_PREFIX)

    @classmethod
    def sealed(cls, *, provider: KmsProvider, key_id: str, wrapped: bytes, nonce: bytes, ciphertext: bytes) -> Envelope:
        """An envelope from the raw parts."""
        return cls(
            provider=provider, key_id=key_id, wrapped_key=_b64(wrapped), nonce=_b64(nonce), ciphertext=_b64(ciphertext)
        )

    @classmethod
    def parse(cls, stored: str) -> Envelope:
        """The envelope a stored value holds."""
        try:
            body = _unb64(stored.removeprefix(ENVELOPE_PREFIX))
            return cls.model_validate(json.loads(body))
        except (binascii.Error, ValueError, ValidationError) as exc:
            raise SecretDecryptError('a stored secret is a damaged key-service envelope') from exc

    def stored(self) -> str:
        """The text written to the database column."""
        return ENVELOPE_PREFIX + _b64(self.model_dump_json().encode())

    @staticmethod
    def associated_data_for(provider: KmsProvider, key_id: str) -> bytes:
        """What binds a ciphertext to the key that wrapped its data key."""
        return f'igni-kms1|{provider.value}|{key_id}'.encode()

    def associated_data(self) -> bytes:
        """This envelope's binding to the key that wrapped its data key."""
        return self.associated_data_for(self.provider, self.key_id)

    def wrapped_bytes(self) -> bytes:
        try:
            return _unb64(self.wrapped_key)
        except ValueError as exc:
            raise SecretDecryptError('a stored secret is a damaged key-service envelope') from exc

    def nonce_bytes(self) -> bytes:
        return _unb64(self.nonce)

    def ciphertext_bytes(self) -> bytes:
        return _unb64(self.ciphertext)
