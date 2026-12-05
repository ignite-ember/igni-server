"""Pydantic schemas for an organisation's usage budgets per model, and its use of each this period."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field, model_validator

from app.db.sql.schemas.budget_period import BudgetPeriod


class ModelBudgetChange(BaseModel):
    """One model's budget for one period: a limit sent is set or, as null, removed; a limit left out is kept.

    A budget left with neither limit is removed: the model is then not limited in that period.
    """

    model: str = Field(min_length=1, max_length=255)
    period: BudgetPeriod
    max_tokens: int | None = Field(default=None, ge=1, le=9_007_199_254_740_991)
    """Input plus output tokens, at most the largest whole number JavaScript holds exactly; null removes it."""
    max_requests: int | None = Field(default=None, ge=1, le=2_147_483_647)
    """Requests, at most what the column holds; null removes it."""

    @model_validator(mode='after')
    def _changes_a_limit(self) -> ModelBudgetChange:
        if not {'max_tokens', 'max_requests'} & self.model_fields_set:
            raise ValueError('Send max_tokens, max_requests or both; null removes a limit')
        return self


class ModelBudgetView(BaseModel):
    """A budget, what was used of it in the period now running, and who last changed it."""

    model: str
    period: BudgetPeriod
    max_tokens: int | None
    """Input plus output tokens; null counts none."""
    max_requests: int | None
    """Requests; null counts none."""
    used_tokens: int
    used_requests: int
    resets_at: datetime
    updated_by: str | None = None
    """The address of whoever last changed it; null once they are gone."""
    updated_at: datetime


class ModelBudgetsResponse(BaseModel):
    org_id: str
    budgets: list[ModelBudgetView]
    updated_by: str | None = None
    updated_at: datetime | None = None
