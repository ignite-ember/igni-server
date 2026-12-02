"""Who a deployment-wide thing is available to: every organisation, or chosen ones."""

from __future__ import annotations

from enum import StrEnum


class AvailableTo(StrEnum):
    """Every organisation, or only the ones a super admin chose."""

    ALL = 'all'
    CHOSEN = 'chosen'
