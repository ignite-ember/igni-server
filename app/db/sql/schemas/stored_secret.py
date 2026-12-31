"""A secret as it is stored: its name and its value still encrypted."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app.api.base_v1.schema.endpoint_address import EndpointAddress
from app.db.sql.models.sealed_secret import SealedKind, SealedSecret, VALUE_KIND


class StoredSecret(BaseModel):
    """One secret read to be stored again under another scope; the value is never decrypted on the way."""

    model_config = ConfigDict(frozen=True)

    name: str
    ciphertext: SecretStr
    updated_by: str | None = None


class StoredSealedSecret(StoredSecret):
    """A sealed one, with the services and systems it may be used with."""

    services: list[str] = Field(default_factory=list)
    addresses: list[EndpointAddress] = Field(default_factory=list)
    kind: SealedKind = VALUE_KIND

    @classmethod
    def of(cls, row: SealedSecret) -> StoredSealedSecret:
        return cls(
            name=row.name,
            ciphertext=SecretStr(row.value),
            updated_by=row.updated_by,
            services=row.services,
            addresses=[EndpointAddress.model_validate(address) for address in row.addresses],
            kind=row.kind,
        )
