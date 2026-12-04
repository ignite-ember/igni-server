"""A named secret as it is stored: its name and its value still encrypted."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, SecretStr


class StoredSecret(BaseModel):
    """One secret read to be stored again under another scope; the value is never decrypted on the way."""

    model_config = ConfigDict(frozen=True)

    name: str
    ciphertext: SecretStr
    updated_by: str | None = None
