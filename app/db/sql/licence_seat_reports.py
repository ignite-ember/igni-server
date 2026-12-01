"""The paid modules' last reported counts against their bands, on the shared plane."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.licence_seat_report import LicenceSeatReport
from app.utils.singleton import SingletonMeta


class LicenceSeatReportsDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    """One row per module: the last report wins."""

    async def put(self, report: LicenceSeatReport) -> LicenceSeatReport:
        """Keep `report` as the module's, replacing any before it."""
        report.reported_at = datetime.now(timezone.utc)
        values = {column.name: getattr(report, column.name) for column in LicenceSeatReport.__table__.columns}
        statement = insert(LicenceSeatReport).values(**values)
        statement = statement.on_conflict_do_update(
            index_elements=[LicenceSeatReport.module],
            set_={name: statement.excluded[name] for name in values if name != 'module'},
        )
        async with self.session_scope() as session:
            await session.execute(statement)
        return report

    async def all(self) -> list[LicenceSeatReport]:
        """Every module's last report, by module."""
        async with self.session_scope() as session:
            rows = await session.scalars(select(LicenceSeatReport).order_by(LicenceSeatReport.module))
            return list(rows)
