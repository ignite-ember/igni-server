"""How many organisations have approved one registered service."""

from __future__ import annotations

from pydantic import BaseModel


class OrganisationApprovalCount(BaseModel):
    """One service's count of organisations that approved it."""

    client_id: str
    organisations: int
