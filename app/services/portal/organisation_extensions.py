"""An organisation admin's approval of the extensions the super admin made available to it."""

from __future__ import annotations

from app.api.base_v1.schema.portal.clients import ExtensionSummary
from app.api.base_v1.schema.portal.organisation_extensions import OrganisationExtension, OrganisationExtensionList
from app.db.sql.extension_availability import ExtensionAvailabilityDB
from app.db.sql.models.organisation_extension_approval import ORG_APPROVED, OrganisationExtensionApproval
from app.db.sql.models.registered_client import APPROVED, RegisteredClient, SERVICE
from app.db.sql.organisation_extension_approvals import OrganisationExtensionApprovalDB
from app.db.sql.registered_clients import RegisteredClientDB
from app.db.sql.schemas.available_to import AvailableTo
from app.db.sql.service_extensions import ServiceExtensionDB
from app.services.cloud.service_grants import ServiceGrants
from app.services.portal.organisation_extension_errors import ExtensionNotAvailable


class OrganisationExtensions:
    """Lists every service available to this organisation with its decision, and records new ones."""

    def __init__(
        self,
        *,
        approvals: OrganisationExtensionApprovalDB | None = None,
        clients: RegisteredClientDB | None = None,
        extensions: ServiceExtensionDB | None = None,
        availability: ExtensionAvailabilityDB | None = None,
    ) -> None:
        self._approvals = approvals or OrganisationExtensionApprovalDB()
        self._clients = clients or RegisteredClientDB()
        self._extensions = extensions or ServiceExtensionDB()
        self._availability = availability or ExtensionAvailabilityDB()

    async def listing(self, org_id: str) -> OrganisationExtensionList:
        decisions = {row.client_id: row for row in await self._approvals.of(org_id)}
        listed = [
            await self._listed(client, decisions.get(client.client_id)) for client in await self._available(org_id)
        ]
        listed.sort(key=lambda entry: entry.name.lower())
        return OrganisationExtensionList(
            org_id=org_id, extensions=listed, awaiting=sum(1 for entry in listed if not entry.approved)
        )

    async def approve(self, org_id: str, client_id: str, *, by_user_id: str | None) -> OrganisationExtension:
        """Raises `ExtensionNotAvailable` unless the server approved this service and made it available here."""
        client = await self._available_one(org_id, client_id)
        await self._approvals.approve(org_id, client_id, by_user_id=by_user_id)
        return await self._decided(org_id, client)

    async def revoke(self, org_id: str, client_id: str, *, by_user_id: str | None) -> OrganisationExtension:
        """It stops acting here at once, available here or not; revoking what was never approved changes nothing."""
        client = await self._clients.get(client_id)
        if client is None or client.kind != SERVICE:
            raise ExtensionNotAvailable()
        await self._approvals.revoke(org_id, client_id, by_user_id=by_user_id)
        return await self._decided(org_id, client)

    async def _decided(self, org_id: str, client: RegisteredClient) -> OrganisationExtension:
        decisions = {row.client_id: row for row in await self._approvals.of(org_id)}
        return await self._listed(client, decisions.get(client.client_id))

    async def _available(self, org_id: str) -> list[RegisteredClient]:
        chosen = await self._availability.client_ids_for(org_id)
        return [client for client in await self._clients.all() if self._is_available(client, chosen)]

    async def _available_one(self, org_id: str, client_id: str) -> RegisteredClient:
        client = await self._clients.get(client_id)
        if client is None or not self._is_available(client, await self._availability.client_ids_for(org_id)):
            raise ExtensionNotAvailable()
        return client

    @staticmethod
    def _is_available(client: RegisteredClient, chosen: set[str]) -> bool:
        """Approved for the server, and available to every organisation or chosen for this one (*chosen*)."""
        reaches = client.available_to == AvailableTo.ALL or client.client_id in chosen
        return client.kind == SERVICE and client.state == APPROVED and reaches

    async def _listed(
        self, client: RegisteredClient, decision: OrganisationExtensionApproval | None
    ) -> OrganisationExtension:
        extension = await self._extensions.of(client.client_id)
        return OrganisationExtension(
            client_id=client.client_id,
            name=client.name,
            service_url=client.base_url,
            extension=ExtensionSummary.of(extension) if extension is not None else None,
            service_grants=sorted(str(grant) for grant in ServiceGrants.of(extension)) if extension is not None else [],
            approved=decision is not None and decision.state == ORG_APPROVED,
            decided_at=decision.decided_at if decision is not None else None,
        )
