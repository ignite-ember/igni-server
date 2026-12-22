"""Time the cloud's VMs spend awake: counted from the gateway's reports, shown against the allowance.

Each report is checked against the allowance (`AwakeAllowance`); once a month's is used up, the gateway refuses
new wakes for that organisation.
"""

from __future__ import annotations

from calendar import monthrange
from datetime import date, datetime, timedelta, timezone

from app.api.base_v1.schema.awake_time import AwakeTimeReportAck, AwakeTimeReportBody, OrgAwakeTime
from app.db.sql.awake_time import AwakeTimeDB
from app.db.sql.vm_profiles import OrgVmQuotaDB
from app.services.cloud.awake_allowance import AwakeAllowance
from app.services.cloud.awake_time_errors import AwakeReportInvalid

#: The longest interval one report may cover.
MAX_INTERVAL = timedelta(hours=1)
#: How far ahead of igni server's clock an interval may end.
FUTURE_SKEW = timedelta(minutes=5)
#: The oldest interval still taken.
OLDEST = timedelta(days=35)


class AwakeTime:
    """Each reported interval counted once; a month's total beside the organisation's quota."""

    def __init__(
        self,
        *,
        db: AwakeTimeDB | None = None,
        quotas: OrgVmQuotaDB | None = None,
        allowance: AwakeAllowance | None = None,
    ) -> None:
        self._db = db or AwakeTimeDB()
        self._quotas = quotas or OrgVmQuotaDB()
        self._allowance = allowance or AwakeAllowance()

    async def report(self, body: AwakeTimeReportBody, *, client_id: str, now: datetime) -> AwakeTimeReportAck:
        start, end = self.checked(body, now=now)
        outcome = await self._db.record(
            client_id=client_id,
            start=start,
            end=end,
            seconds=[(org.org_id, org.awake_vm_seconds) for org in body.orgs],
        )
        if outcome.recorded:
            skipped = set(outcome.skipped_org_ids)
            today = now.astimezone(timezone.utc).date()
            for org in body.orgs:
                if org.org_id not in skipped:
                    await self._allowance.check(org.org_id, await self._quotas.get(org.org_id), today=today)
        return AwakeTimeReportAck(
            interval_start=start,
            interval_end=end,
            recorded=outcome.recorded,
            skipped_org_ids=outcome.skipped_org_ids,
        )

    @staticmethod
    def checked(body: AwakeTimeReportBody, *, now: datetime) -> tuple[datetime, datetime]:
        """The interval in UTC, or `AwakeReportInvalid` saying what is wrong with it."""
        if body.interval_start.tzinfo is None or body.interval_end.tzinfo is None:
            raise AwakeReportInvalid('the interval needs a time zone')
        start = body.interval_start.astimezone(timezone.utc)
        end = body.interval_end.astimezone(timezone.utc)
        if end <= start:
            raise AwakeReportInvalid('the interval ends before it starts')
        if end - start > MAX_INTERVAL:
            raise AwakeReportInvalid('an interval covers at most an hour')
        next_midnight = datetime.combine(start.date() + timedelta(days=1), datetime.min.time(), timezone.utc)
        if end > next_midnight:
            raise AwakeReportInvalid('an interval lies within one UTC day')
        if end > now + FUTURE_SKEW:
            raise AwakeReportInvalid('the interval ends in the future')
        if start < now - OLDEST:
            raise AwakeReportInvalid('the interval is too old to count')
        return start, end

    async def month(self, org_id: str, *, month: str | None, today: date) -> OrgAwakeTime:
        """The organisation's awake time in `month` (`YYYY-MM`, the current one when None) against its quota."""
        first = self.month_start(month) if month else today.replace(day=1)
        last = first.replace(day=monthrange(first.year, first.month)[1])
        total = await self._db.total(org_id=org_id, first=first, last=last)
        current = first <= today <= last
        today_total = await self._db.total(org_id=org_id, first=today, last=today) if current else None
        quota = await self._quotas.get(org_id)
        month_name = f'{first.year:04d}-{first.month:02d}'
        return OrgAwakeTime(
            org_id=org_id,
            month=month_name,
            used_vm_seconds=total.seconds,
            allowance_vm_seconds=AwakeAllowance.effective(quota, await self._allowance.server_default()),
            exhausted=bool(quota and quota.exhausted_month == month_name),
            today_vm_seconds=today_total.seconds if today_total else 0,
            reported_at=total.reported_at,
        )

    @staticmethod
    def month_start(month: str) -> date:
        """The first day of `YYYY-MM`, or `AwakeReportInvalid` when it is not one."""
        try:
            parsed = datetime.strptime(month, '%Y-%m')
        except ValueError:
            raise AwakeReportInvalid('the month is YYYY-MM') from None
        return parsed.date()
