"""Pydantic schemas for an organisation's usage budgets per model, and its use of each this period."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field, model_validator

from app.db.sql.schemas.budget_period import BudgetPeriod


class ModelBudgetBody(BaseModel):
    """What one model may be used for in one calendar day or month (UTC); at least one limit."""

    model: str = Field(min_length=1, max_length=255)
    period: BudgetPeriod
    #: Input plus output tokens; null counts none.
    max_tokens: int | None = Field(default=None, ge=1)
    #: Requests; null counts none.
    max_requests: int | None = Field(default=None, ge=1)

    @model_validator(mode='after')
    def _has_a_limit(self) -> ModelBudgetBody:
        if self.max_tokens is None and self.max_requests is None:
            raise ValueError('A budget needs a token limit, a request limit, or both')
        return self


class ModelBudgetsBody(BaseModel):
    """The organisation's whole set of budgets; each model and period once."""

    budgets: list[ModelBudgetBody] = Field(default_factory=list, max_length=200)

    @model_validator(mode='after')
    def _each_once(self) -> ModelBudgetsBody:
        keys = [(budget.model, budget.period) for budget in self.budgets]
        if len(keys) != len(set(keys)):
            raise ValueError('Each model has at most one daily and one monthly budget')
        return self


class ModelBudgetView(ModelBudgetBody):
    """A budget, and what was used of it in the period now running."""

    used_tokens: int
    used_requests: int
    resets_at: datetime


class ModelBudgetsResponse(BaseModel):
    org_id: str
    budgets: list[ModelBudgetView]
    updated_by: str | None = None
    updated_at: datetime | None = None
