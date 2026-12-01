"""Awake VM time per organisation per UTC day, and the intervals already counted, on the shared plane."""

from __future__ import annotations

from datetime import date, datetime, timezone

from pydantic import BaseModel
from sqlalchemy import and_, func, select, text
from sqlalchemy.dialects.postgresql import insert

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.awake_report_interval import AwakeReportInterval
from app.db.sql.models.org_awake_day import OrgAwakeDay
from app.db.sql.models.organization import Organization
from app.utils.singleton import SingletonMeta


class AwakeOverlap(ValueError):
    """The interval overlaps one this client already reported with different bounds."""


class RecordedInterval(BaseModel):
    """What recording an interval came to."""

    recorded: bool
    skipped_org_ids: list[str]


class AwakeTotal(BaseModel):
    """Awake VM-seconds over some days, and when they were last added to."""

    seconds: int = 0
    reported_at: datetime | None = None


class AwakeTimeDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    """Counts each reported interval once, into its organisations' day."""

    async def record(
        self, *, client_id: str, start: datetime, end: datetime, seconds: list[tuple[str, int]]
    ) -> RecordedInterval:
        """Add one interval's seconds to each organisation's day, unless this client reported it already.

        Serialised per client, so two copies of one report cannot both count.
        """
        day = start.astimezone(timezone.utc).date()
        now = datetime.now(timezone.utc)
        async with self.session_scope() as session:
            await session.execute(
                text('SELECT pg_advisory_xact_lock(hashtext(:k))'), {'k': f'awake-report/{client_id}'}
            )
            same = await session.get(AwakeReportInterval, (client_id, start))
            if same is not None and same.interval_end == end:
                return RecordedInterval(recorded=False, skipped_org_ids=[])
            overlapping = await session.scalar(
                select(AwakeReportInterval.interval_start).where(
                    AwakeReportInterval.client_id == client_id,
                    AwakeReportInterval.interval_start < end,
                    AwakeReportInterval.interval_end > start,
                )
            )
            if overlapping is not None:
                raise AwakeOverlap(f'the interval overlaps one already reported from {overlapping.isoformat()}')
            session.add(
                AwakeReportInterval(client_id=client_id, interval_start=start, interval_end=end, recorded_at=now)
            )
            wanted = [org_id for org_id, _ in seconds]
            known = set((await session.scalars(select(Organization.id).where(Organization.id.in_(wanted)))).all())
            rows = [
                {'org_id': org_id, 'day': day, 'awake_vm_seconds': value, 'reported_at': now}
                for org_id, value in seconds
                if org_id in known
            ]
            if rows:
                statement = insert(OrgAwakeDay).values(rows)
                statement = statement.on_conflict_do_update(
                    index_elements=[OrgAwakeDay.org_id, OrgAwakeDay.day],
                    set_={
                        'awake_vm_seconds': OrgAwakeDay.awake_vm_seconds + statement.excluded.awake_vm_seconds,
                        'reported_at': statement.excluded.reported_at,
                    },
                )
                await session.execute(statement)
            return RecordedInterval(recorded=True, skipped_org_ids=sorted(set(wanted) - known))

    async def total(self, *, org_id: str, first: date, last: date) -> AwakeTotal:
        """The organisation's awake seconds from `first` to `last`, both days included."""
        async with self.session_scope() as session:
            row = (
                await session.execute(
                    select(
                        func.coalesce(func.sum(OrgAwakeDay.awake_vm_seconds), 0),
                        func.max(OrgAwakeDay.reported_at),
                    ).where(and_(OrgAwakeDay.org_id == org_id, OrgAwakeDay.day >= first, OrgAwakeDay.day <= last))
                )
            ).one()
        return AwakeTotal(seconds=int(row[0]), reported_at=row[1])
