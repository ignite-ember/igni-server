"""An organisation's function packages, what its admin decided about them, and the feed's marks. See the models."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, Select, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import defer

from app.db.sql.models.service_function import (
    FAILED,
    FunctionState,
    ServiceFunction,
    ServiceFunctionRules,
    TenantFunctionFeedMark,
    UPLOADED,
)
from app.db.sql.schemas.function_feed import FunctionMark
from app.db.sql.tenancy import TenantData


class ServiceFunctionsDB(TenantData):
    async def put(self, org_id: str, function: ServiceFunction) -> ServiceFunction:
        """Keep it. One already there stays as it is, unless it was deleted or failed: then it starts again."""
        values = {
            'client_id': function.client_id,
            'sha256': function.sha256,
            'name': function.name,
            'manifest': function.manifest,
            'content': function.content,
            'size': function.size,
        }
        fresh = {'state': UPLOADED, 'reason': None, 'uploaded_at': datetime.now(timezone.utc), 'removed_at': None}
        async with self.session_scope(org_id) as session:
            await session.execute(
                insert(ServiceFunction)
                .values(**values, **fresh)
                .on_conflict_do_update(
                    index_elements=['client_id', 'sha256'],
                    set_=fresh,
                    where=(ServiceFunction.removed_at.is_not(None)) | (ServiceFunction.state == FAILED),
                )
            )
            row = await session.execute(self._live(function.client_id).where(ServiceFunction.sha256 == function.sha256))
            return row.scalars().one()

    async def get(self, org_id: str, client_id: str, sha256: str) -> ServiceFunction | None:
        """One that is not deleted, without its bytes."""
        async with self.session_scope(org_id) as session:
            row = await session.execute(self._live(client_id).where(ServiceFunction.sha256 == sha256))
            return row.scalars().first()

    async def content(self, org_id: str, client_id: str, sha256: str) -> bytes | None:
        async with self.session_scope(org_id) as session:
            found = await session.execute(
                select(ServiceFunction.content).where(
                    ServiceFunction.client_id == client_id,
                    ServiceFunction.sha256 == sha256,
                    ServiceFunction.removed_at.is_(None),
                )
            )
            return found.scalar_one_or_none()

    async def of(self, org_id: str, client_id: str) -> list[ServiceFunction]:
        """Every one of a service that is not deleted, newest first, without their bytes."""
        async with self.session_scope(org_id) as session:
            rows = await session.execute(
                self._live(client_id).order_by(ServiceFunction.uploaded_at.desc(), ServiceFunction.sha256)
            )
            return list(rows.scalars().all())

    async def count(self, org_id: str, client_id: str) -> int:
        async with self.session_scope(org_id) as session:
            found = await session.execute(
                select(func.count())
                .select_from(ServiceFunction)
                .where(ServiceFunction.client_id == client_id, ServiceFunction.removed_at.is_(None))
            )
            return int(found.scalar_one())

    async def set_state(
        self, org_id: str, client_id: str, sha256: str, *, state: FunctionState, reason: str | None
    ) -> bool:
        """False when there is no such function, or it is deleted."""
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                update(ServiceFunction)
                .where(
                    ServiceFunction.client_id == client_id,
                    ServiceFunction.sha256 == sha256,
                    ServiceFunction.removed_at.is_(None),
                )
                .values(state=state, reason=reason)
            )
            return bool(result.rowcount)  # type: ignore[attr-defined]

    async def remove(self, org_id: str, client_id: str, sha256: str) -> str | None:
        """Delete one: its name, or None when there is no such function. Its row goes later (`purge`)."""
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                update(ServiceFunction)
                .where(
                    ServiceFunction.client_id == client_id,
                    ServiceFunction.sha256 == sha256,
                    ServiceFunction.removed_at.is_(None),
                )
                .values(removed_at=datetime.now(timezone.utc))
                .returning(ServiceFunction.name)
            )
            return result.scalar_one_or_none()

    async def purge(self, org_id: str, *, older_than: timedelta) -> int:
        async with self.session_scope(org_id) as session:
            result = await session.execute(
                delete(ServiceFunction).where(ServiceFunction.removed_at < datetime.now(timezone.utc) - older_than)
            )
            return int(result.rowcount or 0)  # type: ignore[attr-defined]

    # ── What an admin decided ─────────────────────────────────────

    async def rules(self, org_id: str, client_id: str) -> ServiceFunctionRules:
        """The admin's decisions; nothing stopped and no further address when they made none."""
        async with self.session_scope(org_id) as session:
            row = await session.get(ServiceFunctionRules, client_id)
            return row or ServiceFunctionRules(client_id=client_id, stopped=False, addresses=[])

    async def set_stopped(self, org_id: str, client_id: str, *, stopped: bool, by_user_id: str | None) -> None:
        await self._decide(org_id, client_id, {'stopped': stopped}, by_user_id)

    async def set_addresses(
        self, org_id: str, client_id: str, *, addresses: list[dict[str, object]], by_user_id: str | None
    ) -> None:
        await self._decide(org_id, client_id, {'addresses': addresses}, by_user_id)

    async def _decide(self, org_id: str, client_id: str, decided: dict[str, object], by_user_id: str | None) -> None:
        values = {**decided, 'updated_by': by_user_id, 'updated_at': datetime.now(timezone.utc)}
        async with self.session_scope(org_id) as session:
            await session.execute(
                insert(ServiceFunctionRules)
                .values(client_id=client_id, **values)
                .on_conflict_do_update(index_elements=['client_id'], set_=values)
            )

    # ── The feed's marks ──────────────────────────────────────────

    async def marks(self, org_id: str) -> list[FunctionMark]:
        async with self.session_scope(org_id) as session:
            rows = await session.execute(select(TenantFunctionFeedMark))
            return [FunctionMark(client_id=row.client_id, n=row.n) for row in rows.scalars().all()]

    async def forget(self, org_id: str, marks: list[FunctionMark]) -> None:
        """Delete the marks read, unless marked again since."""
        async with self.session_scope(org_id) as session:
            for mark in marks:
                await session.execute(
                    delete(TenantFunctionFeedMark).where(
                        TenantFunctionFeedMark.client_id == mark.client_id, TenantFunctionFeedMark.n == mark.n
                    )
                )

    @staticmethod
    def _live(client_id: str) -> Select[ServiceFunction]:
        return (
            select(ServiceFunction)
            .options(defer(ServiceFunction.content))
            .where(ServiceFunction.client_id == client_id, ServiceFunction.removed_at.is_(None))
        )
