"""Who a portal-added shared connection is available to, as a super admin asks for it."""

from __future__ import annotations

from pydantic import BaseModel

from app.db.sql.schemas.available_to import AvailableTo


class ConnectionReach(BaseModel):
    """Every organisation, or the chosen ones."""

    available_to: AvailableTo
    org_ids: set[str]
