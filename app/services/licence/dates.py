"""How dates and day counts read in a message.

Shared by the lapse sequence (`status.py`) and the band (`band.py`),
which both say things to people about time.
"""

from __future__ import annotations

from datetime import datetime, timedelta
import math


class Dates:
    """How dates and day counts read in a message."""

    @staticmethod
    def long(moment: datetime) -> str:
        return f'{moment.day} {moment:%B %Y}'

    @staticmethod
    def days_until(moment: datetime, *, now: datetime) -> int:
        return max(0, math.ceil((moment - now) / timedelta(days=1)))

    @staticmethod
    def in_days(days: int) -> str:
        return 'in 1 day' if days == 1 else f'in {days} days'
