"""`LISTEN`/`NOTIFY` for what wakes people's notification streams on every server process: a changed group policy,
and an ask waiting for its approvers (`docs/docchain-decisions.md`), whose stream may be held by another replica than
the one DocChain's webhook reached."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from sqlalchemy import text

from app.db.sql import SQLAlchemySessionManager
from app.utils.singleton import SingletonMeta

#: The channel a changed group or group mode notifies.
CHANNEL = 'igni_group_policy'
#: The channel an ask waiting for its approvers notifies: `<cursor>|<people>`.
APPROVAL_CHANNEL = 'igni_approval_waiting'
#: What separates an approval notification's cursor from its people. A cursor is a time, which never holds it.
CURSOR_END = '|'
#: People per notification: a payload stays far below Postgres's 8000-byte limit.
PEOPLE_PER_NOTIFY = 100
#: What separates the people in one payload.
SEPARATOR = ','


class PolicySignals(SQLAlchemySessionManager, metaclass=SingletonMeta):
    """Tells every process whose group policy changed, on the shared plane."""

    async def notify(self, user_ids: set[str]) -> None:
        """One notification per hundred people; nothing for nobody."""
        people = sorted(user_ids)
        if not people:
            return
        async with self.session_scope() as session:
            for start in range(0, len(people), PEOPLE_PER_NOTIFY):
                payload = SEPARATOR.join(people[start : start + PEOPLE_PER_NOTIFY])
                await session.execute(text('SELECT pg_notify(:c, :p)'), {'c': CHANNEL, 'p': payload})

    async def notify_approval(self, user_ids: set[str], cursor: str) -> None:
        """These people have an ask waiting for them, as of `cursor`: one notification per hundred people."""
        people = sorted(user_ids)
        if not people:
            return
        async with self.session_scope() as session:
            for start in range(0, len(people), PEOPLE_PER_NOTIFY):
                payload = cursor + CURSOR_END + SEPARATOR.join(people[start : start + PEOPLE_PER_NOTIFY])
                await session.execute(text('SELECT pg_notify(:c, :p)'), {'c': APPROVAL_CHANNEL, 'p': payload})

    @asynccontextmanager
    async def listening(
        self,
        on_people: Callable[[list[str]], None],
        on_approval: Callable[[list[str], str], None] | None = None,
    ) -> AsyncIterator[Callable[[], bool]]:
        """Call *on_people* with each policy notification's people, and *on_approval* with each approval
        notification's people and cursor; yields whether the connection is still open."""

        def ring(_conn: object, _pid: int, _channel: str, payload: str) -> None:
            on_people([person for person in payload.split(SEPARATOR) if person])

        def ring_approval(_conn: object, _pid: int, _channel: str, payload: str) -> None:
            if on_approval is None:
                return
            cursor, _, people = payload.partition(CURSOR_END)
            on_approval([person for person in people.split(SEPARATOR) if person], cursor)

        async with self.engine.connect() as conn:
            driver = (await conn.get_raw_connection()).driver_connection
            assert driver is not None
            await driver.add_listener(CHANNEL, ring)
            await driver.add_listener(APPROVAL_CHANNEL, ring_approval)
            try:
                yield lambda: not driver.is_closed()
            finally:
                if not driver.is_closed():
                    await driver.remove_listener(CHANNEL, ring)
                    await driver.remove_listener(APPROVAL_CHANNEL, ring_approval)
