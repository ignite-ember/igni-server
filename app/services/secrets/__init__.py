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
    is_on_local_key,
    previous_keys,
    primary_cipher,
)
from app.services.secrets.cipher_errors import SecretCipherUnavailable, SecretDecryptError
from app.services.secrets.off_loop import decrypt_secret_async, decrypt_secrets_async, encrypt_secret_async

__all__ = [
    'SecretCipherUnavailable',
    'SecretDecryptError',
    'decrypt_local',
    'decrypt_secret',
    'decrypt_secret_async',
    'decrypt_secrets_async',
    'encrypt_local',
    'encrypt_secret',
    'encrypt_secret_async',
    'forget_data_keys',
    'is_on_current_key',
    'is_on_local_key',
    'previous_keys',
    'primary_cipher',
]
