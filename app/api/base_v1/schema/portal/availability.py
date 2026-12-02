"""Pydantic schema for a super admin's choice of who an extension is available to."""

from __future__ import annotations

from pydantic import BaseModel, Field

from app.db.sql.schemas.available_to import AvailableTo


class AvailabilityBody(BaseModel):
    """Every organisation, or the chosen ones; `org_ids` is ignored for `all`."""

    available_to: AvailableTo
    org_ids: list[str] = Field(default_factory=list)
