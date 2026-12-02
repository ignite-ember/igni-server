"""Each organisation's usage budgets, held briefly in this process so a chat request does not read them."""

from __future__ import annotations

from collections.abc import Callable
import time

from cachetools import TTLCache

from app.db.sql.models.org_model_budget import OrgModelBudget
from app.db.sql.org_model_budgets import OrgModelBudgetDB
from app.utils.singleton import SingletonMeta


class OrgBudgetCache(metaclass=SingletonMeta):
    """Budget rows per organisation for *ttl* seconds, none included; the usage counters stay live in Redis.

    A change made in this process clears its organisation at once; other workers see it within *ttl*.
    """

    def __init__(
        self,
        *,
        db: OrgModelBudgetDB | None = None,
        ttl: float = 30,
        max_orgs: int = 4096,
        timer: Callable[[], float] = time.monotonic,
    ) -> None:
        self._db = db or OrgModelBudgetDB()
        self._cache: TTLCache[str, tuple[OrgModelBudget, ...]] = TTLCache(maxsize=max_orgs, ttl=ttl, timer=timer)

    async def for_model(self, org_id: str, model: str) -> list[OrgModelBudget]:
        """The organisation's budgets on *model*, a day's and a month's at most."""
        rows = self._cache.get(org_id)
        if rows is None:
            rows = tuple(await self._db.of(org_id))
            self._cache[org_id] = rows
        return [row for row in rows if row.model == model]

    def invalidate(self, org_id: str) -> None:
        """Forget the organisation's budgets, so the next request reads them."""
        self._cache.pop(org_id, None)
