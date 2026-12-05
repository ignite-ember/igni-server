"""Storing usage budgets. See `app.db.sql.models.org_model_budget`."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone

from sqlalchemy import select, text

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.org_model_budget import OrgModelBudget
from app.db.sql.schemas.budget_limits import BudgetLimits
from app.db.sql.schemas.budget_period import BudgetPeriod
from app.utils.singleton import SingletonMeta


class OrgModelBudgetDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    """Each organisation's budgets, one model and period at a time."""

    async def of(self, org_id: str) -> list[OrgModelBudget]:
        async with self.session_scope() as session:
            result = await session.execute(
                select(OrgModelBudget)
                .where(OrgModelBudget.org_id == org_id)
                .order_by(OrgModelBudget.model, OrgModelBudget.period)
            )
            return list(result.scalars().all())

    async def change(
        self,
        org_id: str,
        model: str,
        period: BudgetPeriod,
        apply: Callable[[BudgetLimits], BudgetLimits],
        *,
        by_user_id: str | None,
    ) -> BudgetLimits:
        """The budget becomes what *apply* makes of it, removed when it limits nothing; the limits it ends with.

        Two changes to one budget run one after the other, so neither loses what the other set.
        """
        async with self.session_scope() as session:
            await session.execute(
                text('SELECT pg_advisory_xact_lock(hashtext(:k))'), {'k': f'model-budget/{org_id}/{period}/{model}'}
            )
            row = await session.get(OrgModelBudget, (org_id, model, str(period)))
            current = BudgetLimits(
                max_tokens=row.max_tokens if row else None, max_requests=row.max_requests if row else None
            )
            limits = apply(current)
            if not limits.limits_anything:
                if row is not None:
                    await session.delete(row)
                return limits
            if row is None:
                row = OrgModelBudget(org_id=org_id, model=model, period=str(period))
                session.add(row)
            row.max_tokens = limits.max_tokens
            row.max_requests = limits.max_requests
            row.updated_by_user_id = by_user_id
            row.updated_at = datetime.now(timezone.utc)
            return limits
