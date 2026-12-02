"""Storing usage budgets. See `app.db.sql.models.org_model_budget`."""

from __future__ import annotations

from sqlalchemy import delete, select

from app.db.sql import SQLAlchemySessionManager
from app.db.sql.models.org_model_budget import OrgModelBudget
from app.utils.singleton import SingletonMeta


class OrgModelBudgetDB(SQLAlchemySessionManager, metaclass=SingletonMeta):
    """Each organisation's budgets, replaced as a whole."""

    async def of(self, org_id: str) -> list[OrgModelBudget]:
        async with self.session_scope() as session:
            result = await session.execute(
                select(OrgModelBudget)
                .where(OrgModelBudget.org_id == org_id)
                .order_by(OrgModelBudget.model, OrgModelBudget.period)
            )
            return list(result.scalars().all())

    async def for_model(self, org_id: str, model: str) -> list[OrgModelBudget]:
        """The budgets on this model in this organisation, a day's and a month's at most."""
        async with self.session_scope() as session:
            result = await session.execute(
                select(OrgModelBudget).where(OrgModelBudget.org_id == org_id, OrgModelBudget.model == model)
            )
            return list(result.scalars().all())

    async def replace(self, org_id: str, budgets: list[OrgModelBudget]) -> None:
        """The organisation's budgets become exactly *budgets*, in one transaction."""
        async with self.session_scope() as session:
            await session.execute(delete(OrgModelBudget).where(OrgModelBudget.org_id == org_id))
            session.add_all(budgets)
