"""The functions' feed on the shared plane: numbered by one transaction at a time, read by Fleet."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.function_feed import FUNCTION_FEED_SEQ, FunctionFeedEntry, FunctionFeedMark
from app.db.sql.schemas.function_feed import FunctionMark, ListedFunction
from app.utils.singleton import SingletonMeta

#: Held by the one transaction that numbers this feed, until it commits, so no number is committed after a larger one.
FUNCTION_FEED_LOCK = 0x46554E4346454544


class FunctionNumbering:
    """The one transaction that may draw this feed's numbers."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def marks(self) -> list[FunctionMark]:
        rows = await self._session.execute(select(FunctionFeedMark))
        return [FunctionMark(client_id=row.client_id, n=row.n) for row in rows.scalars().all()]

    async def forget(self, marks: list[FunctionMark]) -> None:
        for mark in marks:
            await self._session.execute(
                delete(FunctionFeedMark).where(
                    FunctionFeedMark.client_id == mark.client_id, FunctionFeedMark.n == mark.n
                )
            )

    async def services(self) -> set[tuple[str, str]]:
        """Each organisation and service with a function listed and not removed."""
        rows = await self._session.execute(
            select(FunctionFeedEntry.org_id, FunctionFeedEntry.client_id)
            .where(FunctionFeedEntry.removed.is_(False))
            .distinct()
        )
        return {(str(org_id), str(client_id)) for org_id, client_id in rows.all()}

    async def record(self, org_id: str, client_id: str, now_listed: dict[str, ListedFunction]) -> int:
        """Number each function of the service that differs from what was last listed; one not here is removed."""
        rows = await self._session.execute(
            select(FunctionFeedEntry).where(
                FunctionFeedEntry.org_id == org_id, FunctionFeedEntry.client_id == client_id
            )
        )
        before = {row.sha256: row for row in rows.scalars().all()}
        gone = {
            sha256: ListedFunction(active=False, removed=True, uploaded_at=row.uploaded_at)
            for sha256, row in before.items()
            if sha256 not in now_listed and not row.removed
        }
        numbered = 0
        for sha256, state in {**now_listed, **gone}.items():
            row = before.get(sha256)
            if row is not None and state == ListedFunction.model_validate(row, from_attributes=True):
                continue
            values = {
                **state.model_dump(),
                'seq': await self._session.scalar(select(func.nextval(FUNCTION_FEED_SEQ.name))),
                'changed_at': datetime.now(timezone.utc),
            }
            await self._session.execute(
                insert(FunctionFeedEntry)
                .values(org_id=org_id, client_id=client_id, sha256=sha256, **values)
                .on_conflict_do_update(constraint='pk_function_feed', set_=values)
            )
            numbered += 1
        return numbered


class FunctionFeedDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    @asynccontextmanager
    async def numbering(self) -> AsyncIterator[FunctionNumbering]:
        async with self.session_scope() as session:
            await session.execute(text('SELECT pg_advisory_xact_lock(:k)'), {'k': FUNCTION_FEED_LOCK})
            yield FunctionNumbering(session)

    async def after(self, seq: int, *, limit: int) -> list[FunctionFeedEntry]:
        async with self.session_scope() as session:
            rows = await session.execute(
                select(FunctionFeedEntry)
                .where(FunctionFeedEntry.seq > seq)
                .order_by(FunctionFeedEntry.seq)
                .limit(limit)
            )
            return list(rows.scalars().all())

    async def purge(self, *, older_than: timedelta) -> int:
        """Rows of functions removed that long ago."""
        async with self.session_scope() as session:
            result = await session.execute(
                delete(FunctionFeedEntry).where(
                    FunctionFeedEntry.removed.is_(True),
                    FunctionFeedEntry.changed_at < datetime.now(timezone.utc) - older_than,
                )
            )
            return int(result.rowcount or 0)  # type: ignore[attr-defined]
