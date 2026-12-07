"""What a running-limit change's audit row keeps beside the values saved: the values it replaced."""

from __future__ import annotations

from pydantic import BaseModel

from app.api.base_v1.schema.capacity_limits import (
    AppCapacityBody,
    CapacityCapsBody,
    OrgCapacityBody,
    OrgCapacityOwnBody,
    ProfileCapacityBody,
)


class CapacityCapsBefore(BaseModel):
    before: CapacityCapsBody


class OrgCapacityBefore(BaseModel):
    before: OrgCapacityBody


class OrgCapacityOwnBefore(BaseModel):
    before: OrgCapacityOwnBody


class AppCapacityBefore(BaseModel):
    before: AppCapacityBody | None


class ProfileCapacityBefore(BaseModel):
    before: ProfileCapacityBody | None
