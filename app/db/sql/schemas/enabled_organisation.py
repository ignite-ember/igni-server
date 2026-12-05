"""An organisation that enabled an extension for itself, as the server's page names it."""

from __future__ import annotations

from pydantic import BaseModel


class EnabledOrganisation(BaseModel):
    """One organisation whose admins approved the extension for it."""

    org_id: str
    slug: str
    display_name: str
