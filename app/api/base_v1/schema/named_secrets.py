"""Pydantic schemas for named secrets: names on the way out, a value only on the way in or to a VM."""

from datetime import datetime

from pydantic import BaseModel, Field


class SecretValue(BaseModel):
    """The value to store. Checked by the service, so a refusal never echoes it back."""

    value: str = Field(description='Never shown again after saving')


class NamedSecretRecord(BaseModel):
    """One secret as an admin or app sees it: its name and who set it when, never its value."""

    name: str
    updated_at: datetime
    #: The address of the person who last set it; null when the app set it.
    updated_by: str | None = None


class NamedSecretList(BaseModel):
    secrets: list[NamedSecretRecord]


class VmSecret(BaseModel):
    """One secret as a cloud VM gets it, to put in its agents' shell environment."""

    name: str
    value: str


class VmSecretSet(BaseModel):
    """The merged set for the calling VM: a later scope's value replaces an earlier one of the same name."""

    secrets: list[VmSecret]
