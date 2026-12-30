"""A person's own spaces: what `/v1/me/spaces`, `/v1/me/vm-profiles` and `/v1/me/cloud` say of them (§17.6).

Additive only, as `/v1/me/cloud` is: a client ignores fields it does not
know and shows an unknown refusal `error` by its `detail`.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
import unicodedata

from pydantic import BaseModel, Field, field_validator, model_validator, StringConstraints

from app.db.sql.models.app_space import SPACE_NAME_MAX

#: A space's name as a person gives it: trimmed, 1 to 64 characters.
SpaceName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=SPACE_NAME_MAX)]


def _printable(name: str | None) -> str | None:
    if name is not None and any(unicodedata.category(c).startswith('C') for c in name):
        raise ValueError('a space name may not hold control characters')
    return name


class SpaceProfileRef(BaseModel):
    """A VM profile by id and name, for display."""

    id: str
    name: str


class PersonSpace(BaseModel):
    """One of a person's spaces: a cloud machine of their own."""

    id: str
    name: str
    is_default: bool = Field(description='The VM the person always had; it runs on their group\'s own profile')
    producer: str = Field(
        description="The gateway's producer: `person:<user id>` for the default space, `space:<id>` for another"
    )
    profile: SpaceProfileRef = Field(description='The profile it runs on')
    profile_note: str | None = Field(
        default=None,
        description='Why it runs on another profile than the one picked for it; null when it runs on that one',
    )
    created_at: datetime
    last_used_at: datetime | None


class SpaceOwner(BaseModel):
    """The person whose space it is, for display."""

    id: str
    email: str | None
    full_name: str | None


class OrganisationSpace(BaseModel):
    """A person's further space, as an admin of their organisation sees it (§17.8)."""

    id: str
    name: str
    owner: SpaceOwner
    profile: SpaceProfileRef = Field(description='The profile it runs on')
    active: bool = Field(
        description='Its VM may run: false while its person is deactivated or their group runs igni only locally'
    )
    legal_hold: bool = Field(
        description='Its person is under a legal hold: erased, its data is kept until the hold is released'
    )
    created_at: datetime
    last_used_at: datetime | None = Field(
        description='When its VM last signed in or was used by a client or a scheduled run; null for never'
    )


class OrganisationSpaces(BaseModel):
    """`GET /v1/portal/orgs/{org_id}/spaces`: every further space of the organisation's people."""

    org_id: str
    spaces: list[OrganisationSpace]


class NewSpace(BaseModel):
    """`POST /v1/me/spaces`: a further space, on a profile the person's group offers."""

    name: SpaceName
    profile_id: str = Field(min_length=1, max_length=200)

    _name_printable = field_validator('name')(_printable)


class SpaceChange(BaseModel):
    """`PATCH /v1/me/spaces/{id}`: a new name, a new profile, or both."""

    name: SpaceName | None = None
    profile_id: str | None = Field(default=None, min_length=1, max_length=200)

    _name_printable = field_validator('name')(_printable)

    @model_validator(mode='after')
    def _something(self) -> SpaceChange:
        if self.name is None and self.profile_id is None:
            raise ValueError('give a name, a profile_id, or both')
        return self


class SpaceProfile(BaseModel):
    """A profile the person may pick for a space, with what a space on it gets (effective, within the caps)."""

    id: str
    name: str
    is_group_profile: bool = Field(description="The group's own profile, which their default space runs on")
    memory_mib: int
    vcpus: int
    volume_max_gib: int
    docker: bool = Field(description='Whether a further space on it runs Docker')
    terminal: bool
    files: bool
    internet: bool


class SpaceGroup(BaseModel):
    """The person's group, for display."""

    id: str
    name: str


class MyVmProfiles(BaseModel):
    """`GET /v1/me/vm-profiles`: what the new-space form offers, and how many more spaces the person may make."""

    group: SpaceGroup | None
    max_spaces: int = Field(description='How many spaces the person may keep, their default one included')
    spaces: int = Field(description='How many they keep now, their default one included')
    profiles: list[SpaceProfile] = Field(description="The group's own profile first, then the ones it lists")
