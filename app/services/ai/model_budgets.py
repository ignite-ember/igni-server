"""Usage budgets per organisation and model: whether a request may start, and counting the ones that ended.

A budget is checked before anything is sent upstream and counted when the
call ends, so calls already running when it is spent still finish: the
overshoot is bounded by what is in flight. Only a model an organisation has
a budget on is counted, so nothing is counted for anyone else. A budget or
counter that cannot be read lets the request go. The budgets themselves
are cached per process for a short while (`OrgBudgetCache`); the counters are not.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
import logging

from app.db.redis.model_usage_counter import ModelUsageCounter
from app.db.sql.chat_usage import ChatUsageDB
from app.db.sql.models.org_model_budget import OrgModelBudget
from app.db.sql.schemas.budget_period import BudgetPeriod
from app.db.sql.schemas.period_use import PeriodUse
from app.observability.meters import IgniMeters
from app.observability.schemas import BudgetReading
from app.services.ai.budget_window import BudgetWindow
from app.services.ai.chat.errors import BudgetSpentRefusal
from app.services.ai.org_budget_cache import OrgBudgetCache

logger = logging.getLogger(__name__)


class ModelBudgets:
    """Reads and counts each organisation's use of a budgeted model this day or month."""

    def __init__(
        self,
        *,
        budgets: OrgBudgetCache | None = None,
        usage: ChatUsageDB | None = None,
        counter: ModelUsageCounter | None = None,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._cache = budgets
        self._usage = usage or ChatUsageDB()
        self._counter = counter or ModelUsageCounter()
        self._clock = clock or (lambda: datetime.now(timezone.utc))

    async def refusal(self, org_id: str | None, model: str | None) -> BudgetSpentRefusal | None:
        """The refusal when this organisation spent a budget on *model*; None when it may go ahead."""
        if org_id is None or not model:
            return None
        try:
            for budget in await self._budgets().for_model(org_id, model):
                window = BudgetWindow.of(BudgetPeriod(budget.period), self._clock())
                use = await self.used(org_id, model, window)
                self._observe(org_id, model, budget, use, window)
                if self._spent(budget, use):
                    IgniMeters().budget_refused(org_id=org_id, model=model)
                    return BudgetSpentRefusal(window.refusal_sentence(model))
        except Exception as exc:  # noqa: BLE001 — a budget that cannot be read lets the request go, like a late count
            logger.warning('Could not read a usage budget; letting the request go: %s', exc)
        return None

    async def record(self, org_id: str | None, model: str, *, tokens: int) -> None:
        """Count one ended call against every budget on *model*; a failure here never touches the answer."""
        if org_id is None:
            return
        try:
            for budget in await self._budgets().for_model(org_id, model):
                window = BudgetWindow.of(BudgetPeriod(budget.period), self._clock())
                counter = ModelUsageCounter.key_of(org_id, model, window.period, window.period_id)
                seed = None if await self._counter.exists(counter) else await self._from_rows(org_id, model, window)
                await self._counter.add(counter, tokens=tokens, seed=seed, expire_at=window.expire_at)
        except Exception as exc:  # noqa: BLE001 — counting is not the response
            logger.warning('Could not count usage against a budget: %s', exc)

    async def used(self, org_id: str, model: str, window: BudgetWindow) -> PeriodUse:
        """What the organisation used of *model* in *window*, reseeding the counter from its rows when it is gone."""
        counter = ModelUsageCounter.key_of(org_id, model, window.period, window.period_id)
        held = await self._counter.get(counter)
        if held is not None:
            return held
        return await self._counter.seed(
            counter, await self._from_rows(org_id, model, window), expire_at=window.expire_at
        )

    def _budgets(self) -> OrgBudgetCache:
        """The one given, else this process's, looked up each time so nothing holds a stale one."""
        return self._cache or OrgBudgetCache()

    def window(self, period: BudgetPeriod) -> BudgetWindow:
        """The period as it is now."""
        return BudgetWindow.of(period, self._clock())

    async def _from_rows(self, org_id: str, model: str, window: BudgetWindow) -> PeriodUse:
        return await self._usage.period_total(org_id=org_id, model=model, since=window.starts_at)

    @staticmethod
    def _observe(org_id: str, model: str, budget: OrgModelBudget, use: PeriodUse, window: BudgetWindow) -> None:
        """The budget's use as the request was checked, for the operator's collector."""
        for limit, used, maximum in (
            ('tokens', use.tokens, budget.max_tokens),
            ('requests', use.requests, budget.max_requests),
        ):
            if maximum is not None:
                IgniMeters().budget_checked(
                    BudgetReading(
                        org_id=org_id,
                        model=model,
                        period=budget.period,
                        limit=limit,
                        used=used,
                        maximum=maximum,
                        expires_at=window.resets_at,
                    )
                )

    @staticmethod
    def _spent(budget: OrgModelBudget, use: PeriodUse) -> bool:
        tokens_spent = budget.max_tokens is not None and use.tokens >= budget.max_tokens
        requests_spent = budget.max_requests is not None and use.requests >= budget.max_requests
        return tokens_spent or requests_spent
