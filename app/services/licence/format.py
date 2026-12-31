"""What a licence file says, and the rules any licence must keep.

The authoritative definition is igni server's `docs/licence-file.md`.
This file is copied byte for byte into every paid module
(`igni__code-index/app/licence/`, `igni__docchain/app/licence/`); the
Rust gateway in `igni__cloudvm/crates/licence` reads the same format.
A change here is a change to that document and to every copy, and the
golden file in `tests/fixtures/licence/` pins all of them.

A licence file is a small JSON envelope around a signed payload:

    {"igni_licence": 1, "key_id": "...", "payload": "<base64url>", "signature": "<base64url>"}

The signature is Ed25519 over the payload's decoded bytes exactly as
they are, so no implementation has to agree with another on how to
re-serialise JSON.

**Two formats.** Format 1 names the band `users`, and it is read exactly
as it always was: the band is reported and never enforced. Format 2
names it `people`, and the band binds — over it, everything keeps working
for a grace month, and then new commitments are refused. A licence is
one shape or the other and never a mixture: a module that names `users`
in a format-2 licence is malformed, and a format-1 licence that names
`people` is too. A release that does not understand the format it is
given treats the modules in it as unlicensed, so the order is always
upgrade first, issue second.
"""

from __future__ import annotations

from datetime import datetime, timezone
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

#: Licensed bands above 1,000 go up in steps of this many people.
BAND_STEP_ABOVE_1000 = 1000
#: The bands up to 1,000 people, as in the price list.
BANDS_UP_TO_1000 = (50, 100, 200, 500, 1000)
#: An evaluation licence is for at most this many people (product catalogue).
EVALUATION_MAX_USERS = 25
#: The grace month a module gets past its band, in days, unless the licence says otherwise.
DEFAULT_GRACE_DAYS = 30
#: The longest grace month a licence may carry.
MAX_GRACE_DAYS = 180


class Module(StrEnum):
    """A paid module, as a licence names it."""

    CODEINDEX = 'codeindex'
    DOCCHAIN = 'docchain'
    FLEET = 'fleet'
    FACTORY = 'factory'
    AUTOPILOT = 'autopilot'

    @property
    def display_name(self) -> str:
        return _TITLES[self]

    @property
    def banded(self) -> bool:
        """Every module but the factory is sold in bands of people; the factory is flat."""
        return self is not Module.FACTORY


_TITLES = {
    Module.CODEINDEX: 'CodeIndex',
    Module.DOCCHAIN: 'DocChain',
    Module.FLEET: 'Fleet',
    Module.FACTORY: 'the Factory',
    Module.AUTOPILOT: 'Autopilot',
}


class LicenceKind(StrEnum):
    """Commercial licences lapse gently; evaluation licences stop.

    Pilot and partner (NFR) licences are commercial for this purpose:
    production use is allowed, so a lapse must not break anything.
    """

    COMMERCIAL = 'commercial'
    EVALUATION = 'evaluation'


class Bands:
    """The bands a module is sold in: ≤50, 100, 200, 500, 1,000, then each further 1,000."""

    @staticmethod
    def is_band(users: int) -> bool:
        if users in BANDS_UP_TO_1000:
            return True
        return users > 1000 and users % BAND_STEP_ABOVE_1000 == 0


class Entitlement(BaseModel):
    """One module, as the licence grants it.

    Which fields a licence may name depends on the format it is in, so the
    rules that bind them live in `LicencePayload`, where the format is
    known. Absent and `null` are different things and both are possible:
    `null` is "no cap", absent is "the licence did not say".
    """

    model_config = ConfigDict(extra='forbid', frozen=True)

    #: Format 1: the band of people. None for the factory.
    users: int | None = Field(default=None, ge=1)
    #: Format 2: the band of actives. None is no cap: the unlimited tier.
    people: int | None = Field(default=None, ge=1)
    #: Format 2, Fleet alone: how many apps may exist at a time; spaces never count. None is no cap.
    app_vms: int | None = Field(default=None, ge=1)
    #: Format 2: the grace month in days, 0 to 180. None is 30.
    grace_days: int | None = Field(default=None, ge=0, le=MAX_GRACE_DAYS)
    #: The moment this module's term ends (UTC). The lapse sequence starts here.
    expires: datetime

    @field_validator('expires')
    @classmethod
    def _utc(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError('expires must carry a time zone (UTC)')
        return value.astimezone(timezone.utc)

    def names(self, field: str) -> bool:
        """Whether the licence named this field. Absent is not `null`."""
        return field in self.model_fields_set


def _band_rule(number: int, *, kind: LicenceKind, word: str) -> None:
    """A band is a band, and an evaluation is for 25 people at most."""
    if kind is LicenceKind.EVALUATION:
        if number > EVALUATION_MAX_USERS:
            raise ValueError(f'an evaluation licence is for at most {EVALUATION_MAX_USERS} {word}')
    elif not Bands.is_band(number):
        raise ValueError(f'{number} is not a band (50, 100, 200, 500, 1000, then thousands)')


def _check_format_one(module: Module, entitlement: Entitlement, kind: LicenceKind) -> None:
    """Format 1: the band is `users`, and it is reported and never enforced."""
    for name in ('people', 'app_vms', 'grace_days'):
        if entitlement.names(name):
            raise ValueError(f'format 1 names the band users; {name} belongs to format 2')
    if not module.banded:
        if entitlement.users is not None:
            raise ValueError(f'{module.value} is not sold by people, and names none')
        return
    if entitlement.users is None:
        raise ValueError(f'{module.value} needs a band of users')
    _band_rule(entitlement.users, kind=kind, word='users')


def _check_format_two(module: Module, entitlement: Entitlement, kind: LicenceKind) -> None:
    """Format 2: the band is `people`, and it binds."""
    if entitlement.names('users'):
        raise ValueError('format 2 names the band people; users belongs to format 1')
    if not module.banded:
        for name in ('people', 'app_vms', 'grace_days'):
            if entitlement.names(name):
                raise ValueError(f'{module.value} is not sold by people, and names none')
        return
    if not entitlement.names('people'):
        raise ValueError(f'{module.value} needs a band of people')
    if entitlement.people is None:
        if kind is LicenceKind.EVALUATION:
            raise ValueError(f'an evaluation licence is for at most {EVALUATION_MAX_USERS} people')
    else:
        _band_rule(entitlement.people, kind=kind, word='people')
    if entitlement.names('app_vms') and module is not Module.FLEET:
        raise ValueError(f"app_vms is Fleet's alone; {module.value} does not name it")
    if entitlement.names('grace_days') and entitlement.grace_days is None:
        raise ValueError('grace_days is a number of days, or nothing at all')


class LicencePayload(BaseModel):
    """The signed part of a licence file."""

    model_config = ConfigDict(extra='forbid', frozen=True)

    format: Literal[1, 2]
    licence_id: str = Field(min_length=1, max_length=100)
    kind: LicenceKind
    customer: str = Field(min_length=1, max_length=200)
    issued: datetime
    modules: dict[Module, Entitlement] = Field(min_length=1)

    @field_validator('issued')
    @classmethod
    def _issued_utc(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError('issued must carry a time zone (UTC)')
        return value.astimezone(timezone.utc)

    @model_validator(mode='after')
    def _rules(self) -> LicencePayload:
        for module, entitlement in self.modules.items():
            if self.format == 1:
                _check_format_one(module, entitlement, self.kind)
            else:
                _check_format_two(module, entitlement, self.kind)
        return self

    def entitlement(self, module: Module) -> Entitlement | None:
        return self.modules.get(module)

    def band(self, module: Module) -> int | None:
        """The band of people the licence covers, in whichever format this licence is in.

        None: the module has no band — the factory, or the unlimited tier.
        """
        entitlement = self.entitlement(module)
        if entitlement is None:
            return None
        if self.format == 1:
            return entitlement.users
        return entitlement.people

    def app_cap(self, module: Module) -> int | None:
        """How many apps may exist at a time; spaces never count. Fleet's alone.

        Format 1: the band of people, as it always was. Format 2: `app_vms`,
        which is the same number as the people band when the licence does
        not say. None: no cap.
        """
        entitlement = self.entitlement(module)
        if entitlement is None or module is not Module.FLEET:
            return None
        if self.format == 1:
            return entitlement.users
        if entitlement.names('app_vms'):
            return entitlement.app_vms
        return entitlement.people

    def grace_days(self, module: Module) -> int | None:
        """The grace month the licence carries: 30 days unless it says otherwise.

        None when the module has no band, or when the licence is format 1:
        there the band does not bind, so there is no grace month.
        """
        entitlement = self.entitlement(module)
        if entitlement is None or not module.banded or self.format == 1:
            return None
        if entitlement.grace_days is None:
            return DEFAULT_GRACE_DAYS
        return entitlement.grace_days

    def band_enforced(self) -> bool:
        """Whether the band binds. Format 1's band is reported and never enforced."""
        return self.format == 2


class LicenceEnvelope(BaseModel):
    """The file as it is installed: the payload and Ignite Ember's signature over it."""

    model_config = ConfigDict(extra='forbid', frozen=True)

    igni_licence: Literal[1]
    key_id: str = Field(min_length=1, max_length=100)
    payload: str = Field(min_length=1)
    signature: str = Field(min_length=1)
