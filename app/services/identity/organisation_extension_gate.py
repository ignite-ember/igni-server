"""Whether an extension may act in an organisation: approved for the server and by that organisation.

The server's approval is in the shared plane (`registered_clients`); the
organisation's is in its own database (`organisation_extension_approvals`).
Every organisation is offered every service the server approves; it acts in
one only once that one approves it, and nowhere once the server withdraws it.
"""

from __future__ import annotations

from app.db.sql.models.registered_client import APPROVED, RegisteredClient, SERVICE
from app.db.sql.models.service_extension import ServiceExtension
from app.db.sql.organisation_extension_approvals import OrganisationExtensionApprovalDB
from app.db.sql.registered_clients import RegisteredClientDB
from app.db.sql.service_extensions import ServiceExtensionDB


class OrganisationExtensionGate:
    """Every token, call and listing that reaches an organisation asks here."""

    def __init__(
        self,
        *,
        approvals: OrganisationExtensionApprovalDB | None = None,
        clients: RegisteredClientDB | None = None,
        extensions: ServiceExtensionDB | None = None,
    ) -> None:
        self._approvals = approvals or OrganisationExtensionApprovalDB()
        self._clients = clients or RegisteredClientDB()
        self._extensions = extensions or ServiceExtensionDB()

    async def allows(self, org_id: str, client_id: str) -> bool:
        return self._offered(await self._clients.get(client_id)) and await self._approvals.approves(org_id, client_id)

    async def approved_client_ids(self, org_id: str) -> set[str]:
        """The services the server approves that this organisation approves too."""
        approved = await self._approvals.approved_client_ids(org_id)
        return {
            client.client_id
            for client in await self._clients.all()
            if client.client_id in approved and self._offered(client)
        }

    async def allows_audience(self, org_id: str, audience: str) -> bool:
        """A token for a registered service's URL only where that service may act; any other URL as before."""
        services = await self._clients.services_at(audience)
        if not services:
            return True
        approved = await self.approved_client_ids(org_id)
        return any(service.client_id in approved for service in services)

    async def distributed_in(self, org_id: str) -> list[tuple[ServiceExtension, RegisteredClient]]:
        """The distributed extensions whose services this organisation approved."""
        approved = await self.approved_client_ids(org_id)
        return [
            (extension, client)
            for extension, client in await self._extensions.distributed()
            if client.client_id in approved
        ]

    async def extension_ids(self, org_id: str) -> set[str]:
        return {extension.extension_id for extension, _client in await self.distributed_in(org_id)}

    async def org_ids(self, client_id: str) -> set[str]:
        """The organisations that approve this service now; none once the server withdraws it."""
        if not self._offered(await self._clients.get(client_id)):
            return set()
        return await self._approvals.approving_org_ids(client_id)

    async def ever_approved(self, org_id: str, services: list[RegisteredClient]) -> list[RegisteredClient]:
        """Of these services, the ones this organisation let in at some time: they may hold its data."""
        ever = await self._approvals.ever_approved_client_ids(org_id)
        return [service for service in services if service.client_id in ever]

    @staticmethod
    def _offered(client: RegisteredClient | None) -> bool:
        """A service the server approves, and so offers to every organisation."""
        return client is not None and client.kind == SERVICE and client.state == APPROVED
