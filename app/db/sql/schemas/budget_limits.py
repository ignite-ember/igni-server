"""The limits of one usage budget."""

from __future__ import annotations

from pydantic import BaseModel


class BudgetLimits(BaseModel):
    """Tokens (input plus output) and requests in one period; null counts none."""

    max_tokens: int | None = None
    max_requests: int | None = None

    @property
    def limits_anything(self) -> bool:
        return self.max_tokens is not None or self.max_requests is not None
