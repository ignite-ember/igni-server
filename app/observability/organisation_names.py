"""Keeps ``igni.org.info`` current: each organisation's name beside its id, for the operator's own collector.

The gauge's callback reads only what this loop cached, so an export never
queries the database; the loop reads the organisations table once a minute,
and only while metrics are exported at all.
"""

from __future__ import annotations

import asyncio
from contextlib import suppress
from datetime import timedelta
import logging

from app.db.sql.organizations import OrganizationDB
from app.observability.meters import IgniMeters

logger = logging.getLogger(__name__)

#: How often the names are read; a renamed organisation shows under its new name within this.
_INTERVAL_SECONDS = 60
#: How long the last names are observed when a refresh fails; after that the dashboards fall back to ids.
_FRESH_FOR = timedelta(minutes=10)


class OrganisationNames:
    """Reads the organisations' names on a loop and hands them to :class:`IgniMeters`."""

    def __init__(
        self,
        *,
        organisations: OrganizationDB | None = None,
        meters: IgniMeters | None = None,
        interval_seconds: float = _INTERVAL_SECONDS,
    ) -> None:
        self._organisations = organisations or OrganizationDB()
        self._meters = meters or IgniMeters()
        self._interval_seconds = interval_seconds
        self._task: asyncio.Task[None] | None = None

    async def refresh(self) -> bool:
        """Read the names once and publish them; False when metrics are off and nothing was read."""
        if not self._meters.bound:
            return False
        names = await self._organisations.names()
        self._meters.organisation_names(names, fresh_for=_FRESH_FOR)
        return True

    def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name='organisation-names')

    async def stop(self) -> None:
        task, self._task = self._task, None
        if task is None:
            return
        task.cancel()
        with suppress(asyncio.CancelledError):
            try:
                await task
            except Exception:
                logger.exception('The organisation-names loop did not unwind cleanly')

    async def _loop(self) -> None:
        while True:
            try:
                await self.refresh()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception('Could not read the organisation names for telemetry; will try again')
            await asyncio.sleep(self._interval_seconds)
