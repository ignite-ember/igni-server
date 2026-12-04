"""An organisation's usage budgets, set by its admins or a super admin, and what it used of each this period."""

from __future__ import annotations

from app.api.base_v1.schema.audit_detail import ModelBudgetAudit
from app.api.base_v1.schema.portal.model_budgets import ModelBudgetChange, ModelBudgetsResponse, ModelBudgetView
from app.db.sql.models.org_model_budget import OrgModelBudget
from app.db.sql.org_model_budgets import OrgModelBudgetDB
from app.db.sql.schemas.budget_limits import BudgetLimits
from app.db.sql.schemas.budget_period import BudgetPeriod
from app.db.sql.user import UserDB
from app.services.ai.model_budgets import ModelBudgets
from app.services.ai.org_budget_cache import OrgBudgetCache


class ModelBudgetSettings:
    """Reads an organisation's budgets and changes one model's at a time."""

    def __init__(
        self,
        *,
        db: OrgModelBudgetDB | None = None,
        budgets: ModelBudgets | None = None,
        users: UserDB | None = None,
        cache: OrgBudgetCache | None = None,
    ) -> None:
        self._cache = cache
        self._db = db or OrgModelBudgetDB()
        self._budgets = budgets or ModelBudgets()
        self._users = users or UserDB()

    async def of(self, org_id: str) -> ModelBudgetsResponse:
        rows = await self._db.of(org_id)
        views = [await self._view(row) for row in rows]
        latest = max(views, key=lambda view: view.updated_at, default=None)
        return ModelBudgetsResponse(
            org_id=org_id,
            budgets=views,
            updated_by=latest.updated_by if latest else None,
            updated_at=latest.updated_at if latest else None,
        )

    async def change(self, org_id: str, change: ModelBudgetChange, *, by_user_id: str) -> ModelBudgetAudit:
        """Sets what *change* sends of one budget, keeping the rest; what the budget ends as, for the audit row.

        This process sees the change at once; other workers within `OrgBudgetCache`'s TTL.
        """
        sent = change.model_fields_set

        def apply(current: BudgetLimits) -> BudgetLimits:
            return BudgetLimits(
                max_tokens=change.max_tokens if 'max_tokens' in sent else current.max_tokens,
                max_requests=change.max_requests if 'max_requests' in sent else current.max_requests,
            )

        limits = await self._db.change(org_id, change.model, change.period, apply, by_user_id=by_user_id)
        (self._cache or OrgBudgetCache()).invalidate(org_id)
        return ModelBudgetAudit(
            model=change.model, period=change.period, max_tokens=limits.max_tokens, max_requests=limits.max_requests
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
            updated_by=await self._address(row.updated_by_user_id),
            updated_at=row.updated_at,
        )

    async def _address(self, user_id: str | None) -> str | None:
        user = await self._users.get_by_user_id(user_id) if user_id else None
        return str(user.email) if user and user.email else None
