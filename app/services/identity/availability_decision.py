"""A super admin's change of who an extension is available to: before and after."""

from __future__ import annotations

from dataclasses import dataclass

from app.services.identity.client_review import ClientDossier


@dataclass(frozen=True)
class AvailabilityDecision:
    """The client as the portal shows it now, and who it was available to before."""

    dossier: ClientDossier
    was_available_to: str
    was_org_ids: tuple[str, ...]
