"""Pydantic schemas for named secrets: names on the way out, a value only on the way in or to a VM."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field


class SecretValue(BaseModel):
    """The value to store. Checked by the service, so a refusal never echoes it back."""

    value: str = Field(description='Never shown again after saving')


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


class NamedSecretList(BaseModel):
    secrets: list[NamedSecretRecord]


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
