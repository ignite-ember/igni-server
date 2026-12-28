"""Hearing, on this process, whose group policy changed on any process, and who has an ask waiting for them, and
waking their streams."""

from __future__ import annotations

import asyncio
import logging

from app.db.sql.policy_signals import PolicySignals
from app.services.notifications.listeners import Listeners

logger = logging.getLogger(__name__)

#: How often a held listening connection is checked for being closed under it.
ALIVE_CHECK_S = 5.0
#: How long to wait before listening again after the connection was lost.
RETRY_S = 5.0


class PolicyRelay:
    """One `LISTEN` per process, fanned out to that process's notification streams."""

    def __init__(
        self,
        *,
        signals: PolicySignals | None = None,
        notifier: Listeners | None = None,
        alive_check_s: float = ALIVE_CHECK_S,
        retry_s: float = RETRY_S,
    ) -> None:
        self._signals = signals or PolicySignals()
        self._notifier = notifier or Listeners()
        self._alive_check_s = alive_check_s
        self._retry_s = retry_s
        self._task: asyncio.Task[None] | None = None
        self._listening = asyncio.Event()

    def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name='policy-relay')

    async def listening(self) -> None:
        """Wait until the relay holds its `LISTEN`."""
        await self._listening.wait()

    async def stop(self) -> None:
        """Cancel the loop on shutdown, and wait for it to unwind."""
        task, self._task = self._task, None
        if task is None:
            return
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

    def _wake(self, user_ids: list[str]) -> None:
        for user_id in user_ids:
            self._notifier.notify_policy(user_id)

    def _wake_approval(self, user_ids: list[str], cursor: str) -> None:
        for user_id in user_ids:
            self._notifier.notify_approval(user_id, cursor)

    async def _loop(self) -> None:
        while True:
            try:
                async with self._signals.listening(self._wake, self._wake_approval) as alive:
                    self._listening.set()
                    while alive():
                        await asyncio.sleep(self._alive_check_s)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 — a lost connection is retried, never fatal
                logger.warning('Group policy relay lost its connection; listening again', exc_info=True)
            self._listening.clear()
            await asyncio.sleep(self._retry_s)
