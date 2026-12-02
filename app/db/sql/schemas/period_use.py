"""What an organisation used of one model in one period."""

from __future__ import annotations

from pydantic import BaseModel


class PeriodUse(BaseModel):
    """Tokens (input plus output) and requests."""

    tokens: int = 0
    requests: int = 0
