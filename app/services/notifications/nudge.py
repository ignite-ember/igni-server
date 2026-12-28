"""Telling a listening client that its queue moved.

The notification is already written by the time anything here runs.
This only decides how soon it is read: a listener on another worker
misses the nudge and finds out on reconnect, which is the bargain
:mod:`app.services.notifications.listeners` was built on.
"""

from __future__ import annotations

import logging

from app.db.sql.policy_signals import PolicySignals
from app.services.notifications.listeners import Listeners

logger = logging.getLogger(__name__)


class Nudger:
    """Wakes whoever is listening, so the news arrives now."""

    def __init__(self, *, notifier: Listeners | None = None, signals: PolicySignals | None = None) -> None:
        # Resolved once, here, rather than read out of the module from
        # inside a loop. A test hands in a recording fake instead of
        # patching a global.
        self._notifier = notifier or Listeners()
        self._signals = signals or PolicySignals()

    async def wake(self, user_ids: set[str], *, cursor: str = '') -> None:
        """Nudge each of these accounts. Lossy on purpose.

        What is *stored* is the notification, and a client that misses
        every nudge it was ever sent is exactly as correct after one
        pull as one that received them all. So a failure here is a
        debug line, not an error: it is the nudge, not the news.

        ``cursor`` becomes the stream event's id: the newest
        notification's time, so a reconnecting client says how far it got.
        """
        for user_id in sorted(user_ids):
            try:
                self._notifier.notify(user_id, cursor)
            except Exception as exc:  # noqa: BLE001 — a nudge, not the news
                logger.debug('could not wake %s: %s', user_id, exc)

    async def approval_waiting(self, user_ids: set[str], *, cursor: str = '') -> None:
        """Wake these accounts on every server process: an ask waits for them to decide on it. Lossy on purpose.

        Across processes, as a changed policy is, because DocChain's webhook reaches one replica and the
        approver's stream may be held by another; the relay on each process, this one's included, wakes its own.
        """
        if not user_ids:
            return
        try:
            await self._signals.notify_approval(user_ids, cursor)
        except Exception:  # noqa: BLE001 — the notification is stored; the next listing finds it
            logger.warning('could not wake %d approvers about an ask', len(user_ids), exc_info=True)

    async def policy_changed(self, user_ids: set[str]) -> None:
        """Wake these accounts on every server process: their group or its mode changed. Lossy on purpose."""
        if not user_ids:
            return
        try:
            await self._signals.notify(user_ids)
        except Exception:  # noqa: BLE001 — the change is stored; the next discovery or sync finds it
            logger.warning('could not wake %d people about their group policy', len(user_ids), exc_info=True)
