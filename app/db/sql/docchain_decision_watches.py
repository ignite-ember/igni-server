"""Storing the watch igni server keeps in each organisation's DocChain. See its model."""

from __future__ import annotations

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.docchain_decision_watch import DocChainDecisionWatch
from app.utils.singleton import SingletonMeta


class DocChainDecisionWatchesDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    async def of_org(self, org_id: str) -> DocChainDecisionWatch | None:
        async with self.session_scope() as session:
            found = await session.get(DocChainDecisionWatch, org_id)
            if found is not None:
                session.expunge(found)
            return found

    async def of_watch(self, watch_id: str) -> DocChainDecisionWatch | None:
        """The organisation's row a webhook call names; None for a watch igni does not keep."""
        async with self.session_scope() as session:
            found = (
                await session.execute(select(DocChainDecisionWatch).where(DocChainDecisionWatch.watch_id == watch_id))
            ).scalar_one_or_none()
            if found is not None:
                session.expunge(found)
            return found

    async def keep(self, *, org_id: str, watch_id: str, client_id: str, secret_sealed: str) -> None:
        """The organisation's watch, replacing the one it had."""
        async with self.session_scope() as session:
            upsert = insert(DocChainDecisionWatch).values(
                org_id=org_id, watch_id=watch_id, client_id=client_id, secret_sealed=secret_sealed
            )
            await session.execute(
                upsert.on_conflict_do_update(
                    index_elements=['org_id'],
                    set_={'watch_id': watch_id, 'client_id': client_id, 'secret_sealed': secret_sealed},
                )
            )

    async def forget(self, org_id: str) -> None:
        async with self.session_scope() as session:
            await session.execute(delete(DocChainDecisionWatch).where(DocChainDecisionWatch.org_id == org_id))
