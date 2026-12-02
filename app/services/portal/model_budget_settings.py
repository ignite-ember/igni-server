"""The super admin's usage budgets for an organisation, and what it used of each this period."""

from __future__ import annotations

from app.api.base_v1.schema.audit_detail import ModelBudgetAudit
from app.api.base_v1.schema.portal.model_budgets import ModelBudgetsBody, ModelBudgetsResponse, ModelBudgetView
from app.db.sql.models.org_model_budget import OrgModelBudget
from app.db.sql.org_model_budgets import OrgModelBudgetDB
from app.db.sql.organizations import OrganizationDB
from app.db.sql.schemas.budget_period import BudgetPeriod
from app.db.sql.user import UserDB
from app.services.ai.model_budgets import ModelBudgets
from app.services.ai.org_budget_cache import OrgBudgetCache
from app.services.portal.org_errors import OrgNotFound


class ModelBudgetSettings:
    """Reads and replaces an organisation's budgets."""

    def __init__(
        self,
        *,
        db: OrgModelBudgetDB | None = None,
        budgets: ModelBudgets | None = None,
        users: UserDB | None = None,
        orgs: OrganizationDB | None = None,
        cache: OrgBudgetCache | None = None,
    ) -> None:
        self._cache = cache
        self._orgs = orgs or OrganizationDB()
        self._db = db or OrgModelBudgetDB()
        self._budgets = budgets or ModelBudgets()
        self._users = users or UserDB()

    async def of(self, org_id: str) -> ModelBudgetsResponse:
        rows = await self._db.of(org_id)
        views = [await self._view(row) for row in rows]
        latest = max(rows, key=lambda row: row.updated_at, default=None)
        return ModelBudgetsResponse(
            org_id=org_id,
            budgets=views,
            updated_by=await self._address(latest.updated_by_user_id) if latest else None,
            updated_at=latest.updated_at if latest else None,
        )

    async def replace(self, org_id: str, body: ModelBudgetsBody, *, by_user_id: str | None) -> ModelBudgetsResponse:
        """Raises `OrgNotFound` for an organisation that does not exist.

        This process sees the change at once; other workers within `OrgBudgetCache`'s TTL.
        """
        if await self._orgs.get_by_id(org_id) is None:
            raise OrgNotFound()
        await self._db.replace(
            org_id,
            [
                OrgModelBudget(
                    org_id=org_id,
                    model=budget.model,
                    period=budget.period,
                    max_tokens=budget.max_tokens,
                    max_requests=budget.max_requests,
                    updated_by_user_id=by_user_id,
                )
                for budget in body.budgets
            ],
        )
        (self._cache or OrgBudgetCache()).invalidate(org_id)
        return await self.of(org_id)

    @staticmethod
    def audit(body: ModelBudgetsBody) -> ModelBudgetAudit:
        return ModelBudgetAudit(
            budgets=[
                f'{budget.model}/{budget.period}: tokens {budget.max_tokens}, requests {budget.max_requests}'
                for budget in body.budgets
            ]
        )

    async def _view(self, row: OrgModelBudget) -> ModelBudgetView:
        window = self._budgets.window(BudgetPeriod(row.period))
        use = await self._budgets.used(row.org_id, row.model, window)
        return ModelBudgetView(
            model=row.model,
            period=BudgetPeriod(row.period),
            max_tokens=row.max_tokens,
            max_requests=row.max_requests,
            used_tokens=use.tokens,
            used_requests=use.requests,
            resets_at=window.resets_at,
        )

    async def _address(self, user_id: str | None) -> str | None:
        user = await self._users.get_by_user_id(user_id) if user_id else None
        return str(user.email) if user and user.email else None
