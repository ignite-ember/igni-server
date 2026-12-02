"""The calendar day or month, in UTC, a usage budget counts over at one moment."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from pydantic import BaseModel

from app.db.sql.schemas.budget_period import BudgetPeriod

#: Month names, not the locale's.
_MONTHS = (
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
)

#: How long a counter is kept after its period ends.
_KEPT_AFTER = {BudgetPeriod.DAY: timedelta(days=2), BudgetPeriod.MONTH: timedelta(days=35)}


class BudgetWindow(BaseModel):
    """When the period began, when it resets, and what names it."""

    period: BudgetPeriod
    period_id: str
    starts_at: datetime
    resets_at: datetime

    @classmethod
    def of(cls, period: BudgetPeriod, now: datetime) -> BudgetWindow:
        now = now.astimezone(timezone.utc)
        if period == BudgetPeriod.DAY:
            start = datetime(now.year, now.month, now.day, tzinfo=timezone.utc)
            return cls(
                period=period,
                period_id=start.strftime('%Y-%m-%d'),
                starts_at=start,
                resets_at=start + timedelta(days=1),
            )
        start = datetime(now.year, now.month, 1, tzinfo=timezone.utc)
        resets = datetime(now.year + now.month // 12, now.month % 12 + 1, 1, tzinfo=timezone.utc)
        return cls(period=period, period_id=start.strftime('%Y-%m'), starts_at=start, resets_at=resets)

    @property
    def expire_at(self) -> datetime:
        """When its counter may go."""
        return self.resets_at + _KEPT_AFTER[self.period]

    def refusal_sentence(self, model: str) -> str:
        """What the person is told once the budget is spent; person-facing, so plain about an allowance."""
        if self.period == BudgetPeriod.DAY:
            return f"Your organisation has used today's allowance for {model}. It resets at midnight UTC."
        when = f'{self.resets_at.day} {_MONTHS[self.resets_at.month - 1]}'
        return f"Your organisation has used this month's allowance for {model}. It resets on {when}."
