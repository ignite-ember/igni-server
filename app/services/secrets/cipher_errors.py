"""Why a stored secret could not be encrypted or read."""

from __future__ import annotations


class SecretCipherUnavailable(RuntimeError):
    """``settings.secret_encryption_key`` is missing or not a valid key.

    Distinct from a decrypt failure so callers can answer "this server is
    not configured" rather than "your secret is corrupt" — two different
    problems for two different people.
    """


class SecretDecryptError(RuntimeError):
    """The stored ciphertext will not decrypt with any configured key.

    Either the key was rotated without keeping the old one in
    ``SECRET_ENCRYPTION_KEYS_PREVIOUS``, or the row is corrupt. Nothing
    recovers this state; the credential has to be supplied again.
    """
