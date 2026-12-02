"""A super admin's choice of the organisations an extension is available to."""

from __future__ import annotations

from app.db.sql.extension_availability import ExtensionAvailabilityDB
from app.db.sql.models.registered_client import SERVICE
from app.db.sql.registered_clients import RegisteredClientDB
from app.db.sql.schemas.available_to import AvailableTo
from app.services.identity.availability_decision import AvailabilityDecision
from app.services.identity.client_review import ClientNotFound, ClientReview
from app.services.portal.availability_errors import AvailabilityNotChoosable
from app.services.portal.chosen_organisations import ChosenOrganisationCheck


class ExtensionAvailabilityChange:
    """Narrows or widens a service's reach; each organisation's approval is kept either way."""

    def __init__(
        self,
        *,
        clients: RegisteredClientDB | None = None,
        availability: ExtensionAvailabilityDB | None = None,
        review: ClientReview | None = None,
        check: ChosenOrganisationCheck | None = None,
    ) -> None:
        self._clients = clients or RegisteredClientDB()
        self._availability = availability or ExtensionAvailabilityDB()
        self._review = review or ClientReview()
        self._check = check or ChosenOrganisationCheck()

    async def put(self, client_id: str, available_to: AvailableTo, org_ids: list[str]) -> AvailabilityDecision:
        """Raises `ClientNotFound`, `AvailabilityNotChoosable` or `UnknownOrganisations`."""
        client = await self._clients.get(client_id)
        if client is None:
            raise ClientNotFound(client_id)
        if client.kind != SERVICE:
            raise AvailabilityNotChoosable('Only a service can be made available to chosen organisations')
        chosen = await self._check.checked(org_ids) if available_to == AvailableTo.CHOSEN else set()
        was_org_ids = tuple(sorted(await self._availability.org_ids(client_id)))
        was_available_to = client.available_to
        await self._availability.put(client_id, available_to, chosen)
        return AvailabilityDecision(
            dossier=await self._review.dossier(client_id), was_available_to=was_available_to, was_org_ids=was_org_ids
        )
