"""An organisation's view of the extensions the server offers every organisation, and its own decision on each."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from app.api.base_v1.schema.portal.clients import ExtensionSummary


class OrganisationExtension(BaseModel):
    """One service approved for the server, with this organisation's decision."""

    client_id: str
    name: str
    """The service's name."""
    service_url: str
    extension: ExtensionSummary | None = None
    """What it ships to people's machines, if it has uploaded anything."""
    service_grants: list[str] = Field(default_factory=list)
    """What its service may send people's agents beyond events (`permissions.service`)."""
    approved: bool
    """Whether this organisation lets it act here."""
    decided_at: datetime | None = None
    """When this organisation last approved or revoked it; null when it never decided."""
    new: bool = False
    """Offered here and never decided on: neither approved nor revoked yet."""


class OrganisationExtensionList(BaseModel):
    org_id: str
    extensions: list[OrganisationExtension] = Field(default_factory=list)
    awaiting: int = 0
    """How many are offered but not approved here."""
    new: int = 0
    """How many are offered and this organisation never decided on: what its admins are told about."""
