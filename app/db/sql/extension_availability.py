"""Storing who an extension is available to. See `app.db.sql.models.extension_availability`."""

from __future__ import annotations

from sqlalchemy import delete, select

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.extension_availability import ExtensionAvailability
from app.db.sql.models.registered_client import RegisteredClient
from app.db.sql.schemas.available_to import AvailableTo
from app.db.sql.schemas.chosen_organisations import ChosenOrganisations
from app.utils.singleton import SingletonMeta


class ExtensionAvailabilityDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    """The chosen organisations of each extension available to chosen ones only."""

    async def org_ids(self, client_id: str) -> set[str]:
        async with self.session_scope() as session:
            result = await session.execute(
                select(ExtensionAvailability.org_id).where(ExtensionAvailability.client_id == client_id)
            )
            return {str(org_id) for org_id in result.scalars().all()}

    async def client_ids_for(self, org_id: str) -> set[str]:
        """The extensions this organisation was chosen for."""
        async with self.session_scope() as session:
            result = await session.execute(
                select(ExtensionAvailability.client_id).where(ExtensionAvailability.org_id == org_id)
            )
            return {str(client_id) for client_id in result.scalars().all()}

    async def all_chosen(self) -> list[ChosenOrganisations]:
        async with self.session_scope() as session:
            result = await session.execute(
                select(ExtensionAvailability.client_id, ExtensionAvailability.org_id).order_by(
                    ExtensionAvailability.client_id, ExtensionAvailability.org_id
                )
            )
            chosen: dict[str, list[str]] = {}
            for client_id, org_id in result.all():
                chosen.setdefault(str(client_id), []).append(str(org_id))
            return [ChosenOrganisations(subject_id=key, org_ids=value) for key, value in chosen.items()]

    async def put(self, client_id: str, available_to: AvailableTo, org_ids: set[str]) -> RegisteredClient | None:
        """Set it in one transaction; chosen organisations are kept only while it is `chosen`."""
        async with self.session_scope() as session:
            client = await session.get(RegisteredClient, client_id)
            if client is None:
                return None
            client.available_to = available_to
            await session.execute(delete(ExtensionAvailability).where(ExtensionAvailability.client_id == client_id))
            if available_to == AvailableTo.CHOSEN:
                session.add_all(ExtensionAvailability(client_id=client_id, org_id=org_id) for org_id in sorted(org_ids))
            return client
