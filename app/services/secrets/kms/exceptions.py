"""Why a key service could not be used."""

from __future__ import annotations

from app.services.secrets.cipher_errors import SecretCipherUnavailable


class KmsUnavailable(SecretCipherUnavailable):
    """The key service did not wrap or unwrap a data key; nothing was read or written."""
