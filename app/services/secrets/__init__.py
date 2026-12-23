"""Deployment-held secrets.

One place for the encryption a self-hosted install needs when it stores
a credential belonging to someone else's system.
"""

from app.services.secrets.cipher import (
    decrypt_local,
    decrypt_secret,
    encrypt_local,
    encrypt_secret,
    forget_data_keys,
    is_on_current_key,
    previous_keys,
    primary_cipher,
)
from app.services.secrets.cipher_errors import SecretCipherUnavailable, SecretDecryptError

__all__ = [
    'SecretCipherUnavailable',
    'SecretDecryptError',
    'decrypt_local',
    'decrypt_secret',
    'encrypt_local',
    'encrypt_secret',
    'forget_data_keys',
    'is_on_current_key',
    'previous_keys',
    'primary_cipher',
]
