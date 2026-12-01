"""An organisation's producers with a cloud workspace, named, for the live view."""

from __future__ import annotations

from pydantic import BaseModel
from sqlalchemy import ColumnElement, or_, select

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.producer_feed import PERSON, ProducerFeedEntry
from app.db.sql.models.registered_client import RegisteredClient
from app.db.sql.models.user import User
from app.utils.singleton import SingletonMeta


class RosterProducer(BaseModel):
    """One producer of the organisation, with what the live view names it by."""

    producer_kind: str
    producer_id: str
    name: str
    profile_name: str | None = None
    memory_ceiling_mib: int | None = None


class CloudRosterDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    """Reads the producers feed: what igni server already tells the gateway exists."""

    async def producers(self, org_id: str, *, spaces: list[str]) -> list[RosterProducer]:
        """Every active, unremoved person and app of the organisation, and the spaces named in `spaces`."""
        wanted: ColumnElement[bool] = ProducerFeedEntry.producer_kind.in_([PERSON, 'app'])
        if spaces:
            wanted = or_(
                wanted, (ProducerFeedEntry.producer_kind == 'space') & ProducerFeedEntry.producer_id.in_(spaces)
            )
        async with self.session_scope() as session:
            rows = list(
                await session.scalars(
                    select(ProducerFeedEntry).where(
                        ProducerFeedEntry.org_id == org_id,
                        ProducerFeedEntry.active.is_(True),
                        ProducerFeedEntry.removed.is_(False),
                        wanted,
                    )
                )
            )
            people = [row.producer_id for row in rows if row.producer_kind == PERSON]
            apps = [row.producer_id for row in rows if row.producer_kind != PERSON]
            apps += [row.owner_app_id for row in rows if row.owner_app_id]
            names: dict[str, str] = {}
            if people:
                for user_id, full_name, email in await session.execute(
                    select(User.user_id, User.full_name, User.email).where(User.user_id.in_(people))
                ):
                    names[f'{PERSON}:{user_id}'] = full_name or email
            if apps:
                apps_named = select(RegisteredClient.client_id, RegisteredClient.name).where(
                    RegisteredClient.client_id.in_(apps)
                )
                for client_id, name in await session.execute(apps_named):
                    names[f'app:{client_id}'] = name
        return [self._named(row, names) for row in rows]

    @staticmethod
    def _named(row: ProducerFeedEntry, names: dict[str, str]) -> RosterProducer:
        profile = row.vm_profile or {}
        if row.producer_kind == 'space':
            owner = names.get(f'app:{row.owner_app_id}') if row.owner_app_id else None
            name = f'{owner} space' if owner else row.producer_id
        else:
            name = names.get(f'{row.producer_kind}:{row.producer_id}', row.producer_id)
        ceiling = profile.get('memory_mib')
        label = profile.get('profile_name')
        return RosterProducer(
            producer_kind=row.producer_kind,
            producer_id=row.producer_id,
            name=name,
            profile_name=label if isinstance(label, str) else None,
            memory_ceiling_mib=ceiling if isinstance(ceiling, int) else None,
        )
