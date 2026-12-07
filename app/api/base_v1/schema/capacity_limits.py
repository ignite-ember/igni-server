"""Pydantic schemas for the running limits the portal sets: the server's, an organisation's, an app's, a profile's."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.api.base_v1.schema.capacity_document import ServerCapacity

#: Which level's lower limit applies over a stored value above it.
CappedBy = Literal['server', 'organisation']

MAX_RUNNING = 100_000


class CapacityCapsBody(BaseModel):
    """The server's defaults, as a super admin sets them."""

    max_running: int | None = Field(default=None, ge=1, le=MAX_RUNNING)
    count_people: bool = False
    default_priority: int = Field(default=5, ge=1, le=9)
    max_wait_s: int = Field(default=900, ge=60, le=3600)
    aging_step_s: int = Field(default=60, ge=10, le=600)


class CapacityEnforcement(BaseModel):
    """Whether the gateway enforces what is saved, from its last snapshot."""

    supported: bool = False
    """The gateway reports `capacity_limits`: a Fleet that enforces limits at all."""
    enforced: bool = False
    """It has applied every saved change."""


class CapacityCapsResponse(CapacityCapsBody, CapacityEnforcement):
    """The stored values flat, as the body takes them, and again as `own` beside what they come to."""

    own: CapacityCapsBody
    effective: ServerCapacity
    revision: str
    updated_by: str | None = None
    updated_at: datetime | None = None


class OrgCapacityBody(BaseModel):
    """What a super admin sets for one organisation; null inherits the server's."""

    max_running: int | None = Field(default=None, ge=1, le=MAX_RUNNING)
    """The ceiling: the most the organisation's own limit may be."""
    count_people: bool | None = None
    priority: int | None = Field(default=None, ge=1, le=9)
    app_priority_min: int | None = Field(default=None, ge=1, le=9)
    app_priority_max: int | None = Field(default=None, ge=1, le=9)
    max_wait_s: int | None = Field(default=None, ge=60, le=3600)


class OrgCapacityOwnBody(BaseModel):
    """The organisation's own limit, set by its admins at most at the ceiling; null is the ceiling."""

    own_max_running: int | None = Field(default=None, ge=1, le=MAX_RUNNING)


class OrgCapacityStored(OrgCapacityBody, OrgCapacityOwnBody):
    """Every value stored for the organisation, as set."""


class OrgCapacityEffective(BaseModel):
    """What the organisation gets."""

    ceiling: int | None
    max_running: int | None
    count_people: bool
    priority: int
    app_priority_min: int
    app_priority_max: int
    max_wait_s: int


class OrgCapacityResponse(CapacityEnforcement):
    org_id: str
    own: OrgCapacityStored
    effective: OrgCapacityEffective
    server: CapacityCapsBody
    capped_by: CappedBy | None = None
    """`server` when the organisation's own limit is above a ceiling lowered since."""
    running: int | None = None
    """Apps and spaces (people too, when counted) running now; null when the snapshot is stale."""
    waiting: int | None = None
    """Waiting for room now; null when the snapshot is stale."""
    updated_by: str | None = None
    updated_at: datetime | None = None


class AppCapacityBody(BaseModel):
    """An app's own limit (with its spaces) and priority; null is the organisation's."""

    max_running: int | None = Field(default=None, ge=1, le=MAX_RUNNING)
    priority: int | None = Field(default=None, ge=1, le=9)


class AppCapacityEffective(BaseModel):
    max_running: int | None
    priority: int


class AppCapacityParent(BaseModel):
    """The organisation's limit, its priority and the range of priorities its apps may choose from."""

    max_running: int | None
    priority: int
    app_priority_min: int
    app_priority_max: int


class AppCapacityResponse(CapacityEnforcement):
    app_id: str
    own: AppCapacityBody
    effective: AppCapacityEffective
    organisation: AppCapacityParent
    capped_by: CappedBy | None = None


class ProfileCapacityBody(BaseModel):
    """How many workspaces of the profile may run at once; null is no limit of its own."""

    max_running: int | None = Field(default=None, ge=1, le=MAX_RUNNING)


class ProfileCapacityParent(BaseModel):
    max_running: int | None
    count_people: bool
    """Whether people's workspaces count in this organisation."""


class ProfileCapacityResponse(CapacityEnforcement):
    profile_id: str
    own: ProfileCapacityBody
    effective: ProfileCapacityBody
    organisation: ProfileCapacityParent
    capped_by: CappedBy | None = None
