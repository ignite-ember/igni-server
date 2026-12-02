"""The calendar period a usage budget counts over, in UTC."""

from __future__ import annotations

from enum import StrEnum


class BudgetPeriod(StrEnum):
    """A calendar day or a calendar month."""

    DAY = 'day'
    MONTH = 'month'
