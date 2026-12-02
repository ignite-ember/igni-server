"""The organisations a super admin chose for one deployment-wide thing."""

from __future__ import annotations

from pydantic import BaseModel


class ChosenOrganisations(BaseModel):
    """One extension's or connection's chosen organisations."""

    subject_id: str
    org_ids: list[str]
