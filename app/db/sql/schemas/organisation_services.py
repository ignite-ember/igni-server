"""Some services of one organisation: the ones it approves now, or every one it ever approved."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict


class OrganisationServices(BaseModel):
    """One organisation and a set of registered services' client ids."""

    model_config = ConfigDict(frozen=True)

    org_id: str
    client_ids: frozenset[str]
