"""An organisation's id and the name its admins gave it."""

from __future__ import annotations

from pydantic import BaseModel


class OrganisationName(BaseModel):
    """One organisation, as the telemetry names it beside its id."""

    org_id: str
    name: str
