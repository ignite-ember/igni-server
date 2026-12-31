"""Pydantic schemas for named secrets: names on the way out, a value only on the way in or to a VM."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.api.base_v1.schema.endpoint_address import EndpointAddress, MAX_ADDRESSES
from app.db.sql.models.named_secret import NamedSecret, SecretScopeKind
from app.db.sql.models.sealed_secret import SealedSecret


class SecretValue(BaseModel):
    """The value to store. Checked by the service, so a refusal never echoes it back."""

    value: str = Field(description='Never shown again after saving')
    #: Sealed: a service it names can use it in a function, and nobody can read it, no VM included. Left out: as
    #: the secret already is, or normal for a new one. A sealed secret never becomes normal.
    sealed: bool | None = None
    #: The services that may use a sealed secret, by client id, each approved by the organisation. Left out: as
    #: they are, or none for a new one.
    services: list[str] | None = Field(default=None, max_length=32)
    #: The systems a sealed secret may be used with. Left out: as they are, or none for a new one.
    addresses: list[EndpointAddress] | None = Field(default=None, max_length=MAX_ADDRESSES)


class SecretUsedBy(BaseModel):
    """A scheduled task or workflow in a cloud VM that runs with this secret by name."""

    #: `scheduled_task` or `workflow`.
    use_kind: str
    use_name: str
    #: `person`, `app` or `space`: whose VM it is in.
    producer_kind: str
    #: The person's address, the app's name or the space's external id.
    producer_name: str


class NamedSecretRecord(BaseModel):
    """One secret as an admin or app sees it: its name and who set it when, never its value."""

    name: str
    updated_at: datetime
    #: The address of the person who last set it; null when the app set it.
    updated_by: str | None = None
    #: The jobs that name it, as their VMs last reported them; left out when none does.
    used_by: list[SecretUsedBy] = Field(default_factory=list, exclude_if=lambda jobs: not jobs)
    #: True when no VM gets it and nobody can read it; left out for a normal secret.
    sealed: bool = Field(default=False, exclude_if=lambda sealed: not sealed)
    #: The services a sealed secret may be used by, and the systems it may be used with; left out when none.
    services: list[str] = Field(default_factory=list, exclude_if=lambda services: not services)
    addresses: list[EndpointAddress] = Field(default_factory=list, exclude_if=lambda addresses: not addresses)
    #: True when no level below may replace it; left out otherwise.
    locked: bool = Field(default=False, exclude_if=lambda locked: not locked)

    @classmethod
    def of(cls, row: NamedSecret | SealedSecret, *, updated_by: str | None) -> NamedSecretRecord:
        """The row without its value, which is never read here."""
        record = cls(name=row.name, updated_at=row.updated_at, updated_by=updated_by)
        if isinstance(row, SealedSecret):
            record.sealed = True
            record.services = list(row.services)
            record.addresses = [EndpointAddress.model_validate(address) for address in row.addresses]
        return record


class NamedSecretList(BaseModel):
    secrets: list[NamedSecretRecord]
    #: The levels that let no new normal secret in here, this one or above it: `profile`, `group`; left out when none.
    sealed_only: list[SecretScopeKind] = Field(default_factory=list, exclude_if=lambda levels: not levels)


class SecretLockBody(BaseModel):
    """Whether the levels below may replace the secret."""

    locked: bool


class SealedOnlyBody(BaseModel):
    """Whether the level, and every one below it, takes new secrets only when they are sealed."""

    sealed_only: bool


class SecretService(BaseModel):
    """A service a sealed secret may name."""

    client_id: str
    name: str


class SecretServices(BaseModel):
    services: list[SecretService]


class VmSecret(BaseModel):
    """One secret as a cloud VM gets it, to put in its agents' shell environment."""

    name: str
    value: str


class VmSecretSet(BaseModel):
    """The merged set for the calling VM: a later scope's value replaces an earlier one of the same name."""

    secrets: list[VmSecret]


#: The shape of a secret's name, as `SecretRules` checks it on the way in.
_SECRET_NAME = r'^[A-Z_][A-Z0-9_]{0,127}$'


class SecretUseReport(BaseModel):
    """One scheduled task or workflow that limits its runs to these named secrets."""

    kind: Literal['scheduled_task', 'workflow']
    name: str = Field(min_length=1, max_length=200)
    secrets: list[Annotated[str, Field(pattern=_SECRET_NAME)]] = Field(max_length=100)


class SecretUsesReport(BaseModel):
    """Every such job in the calling VM: replaces what it reported before. Names only, never values."""

    uses: list[SecretUseReport] = Field(max_length=1000)


class SecretUsesStored(BaseModel):
    """How many job–secret pairs the VM's report keeps."""

    stored: int
