"""Enforcing the awake allowance: the month it runs out, `GET /v1/platform/awake-quota` lists the organisation and
the gateway refuses its new wakes; the organisation's admins are told at 80% and at 100%.

The allowance in effect is the smaller of the super admin's ceiling (or, without one, the server's default) and the
organisation's own. Checked after every awake-time report and every change to an allowance.
"""

from __future__ import annotations

import calendar
from calendar import monthrange
from datetime import date, timedelta

from app.api.base_v1.schema.awake_time import AwakeQuotaOver
from app.db.sql.awake_allowance import AwakeAllowanceDB
from app.db.sql.awake_time import AwakeTimeDB
from app.db.sql.models.org_vm_quota import OrgVmQuota
from app.db.sql.notifications import NotificationsDB
from app.db.sql.schemas.notification import NotificationDraft
from app.services.notifications.nudge import Nudger

SOURCE = 'igni'
KIND = 'awake_allowance'
#: The share of the allowance at which admins are warned, in percent.
WARN_AT = 80


class AwakeAllowance:
    def __init__(
        self,
        *,
        db: AwakeAllowanceDB | None = None,
        awake: AwakeTimeDB | None = None,
        notifications: NotificationsDB | None = None,
        nudger: Nudger | None = None,
    ) -> None:
        self._db = db or AwakeAllowanceDB()
        self._awake = awake or AwakeTimeDB()
        self._notifications = notifications or NotificationsDB()
        self._nudger = nudger or Nudger()

    @staticmethod
    def effective(row: OrgVmQuota | None, server_default: int | None) -> int | None:
        """The allowance in effect; null is unlimited."""
        ceiling = (
            row.awake_vm_seconds_per_month
            if row is not None and row.awake_vm_seconds_per_month is not None
            else server_default
        )
        own = row.own_awake_vm_seconds_per_month if row is not None else None
        limits = [value for value in (ceiling, own) if value is not None]
        return min(limits) if limits else None

    @staticmethod
    def hours(seconds: int) -> str:
        """Whole hours as they are, a part of an hour to two places: 10, 1.5, 0.06."""
        return f'{seconds / 3600:.2f}'.rstrip('0').rstrip('.')

    @staticmethod
    def month_of(day: date) -> str:
        return f'{day.year:04d}-{day.month:02d}'

    async def server_default(self) -> int | None:
        row = await self._db.server_default()
        return row.awake_vm_seconds_per_month if row is not None else None

    async def check(self, org_id: str, row: OrgVmQuota | None, *, today: date) -> None:
        """Mark or clear this month as used up; warn the admins."""
        allowance = self.effective(row, await self.server_default())
        month = self.month_of(today)
        if allowance is None:
            await self._db.mark(org_id, None)
            return
        first = today.replace(day=1)
        last = today.replace(day=monthrange(today.year, today.month)[1])
        used = (await self._awake.total(org_id=org_id, first=first, last=last)).seconds
        reached = used >= allowance
        await self._db.mark(org_id, month if reached else None)
        if reached:
            await self._warn(org_id, month, 100, used=used, allowance=allowance)
        elif used * 100 >= allowance * WARN_AT:
            await self._warn(org_id, month, WARN_AT, used=used, allowance=allowance)

    async def check_all(self, quotas: dict[str, OrgVmQuota], *, today: date) -> None:
        """Every organisation, after the server's default changed."""
        for org_id in await self._db.org_ids():
            await self.check(org_id, quotas.get(org_id), today=today)

    async def _warn(self, org_id: str, month: str, level: int, *, used: int, allowance: int) -> None:
        """Each admin is told once per month and level."""
        hours, limit = self.hours(used), self.hours(allowance)
        if level == 100:
            title = 'Your cloud has used its awake time for this month'
            body = (
                f'{hours} of {limit} hours are used. New workspaces do not wake until next month or a higher allowance.'
            )
        else:
            title = f'Your cloud has used {level}% of its awake time this month'
            body = f'{hours} of {limit} hours are used. At the limit, new workspaces stop waking until next month.'
        written = await self._notifications.tell(
            org_id=org_id,
            user_ids=await self._db.admin_ids(org_id),
            draft=NotificationDraft(
                source=SOURCE,
                source_client_id=SOURCE,
                kind=KIND,
                title=title,
                body=body,
                event_key=f'{KIND}:{month}:{level}',
            ),
        )
        if written:
            created = written[0].created_at
            await self._nudger.wake({ref.user_id for ref in written}, cursor=created.isoformat() if created else '')

    async def over(self, *, today: date) -> list[AwakeQuotaOver]:
        """The organisations whose allowance for this month is used up, as the gateway reads them."""
        first = today.replace(day=1)
        following = (first + timedelta(days=32)).replace(day=1)
        until = f'{following.isoformat()}T00:00:00Z'
        month = f'{calendar.month_name[today.month]} {today.year}'
        found: list[AwakeQuotaOver] = []
        for row in await self._db.exhausted(self.month_of(today)):
            allowance = self.effective(row, await self.server_default())
            hours = self.hours(allowance or 0)
            name = await self._db.org_name(row.org_id) or 'Your organisation'
            found.append(
                AwakeQuotaOver(
                    org_id=row.org_id,
                    until=until,
                    message=f'{name} has used its {hours} awake VM-hours for {month}; ask an organisation admin '
                    'to raise it.'[:200],
                )
            )
        return found
