"""`LISTEN`/`NOTIFY` for a changed group policy, so every server process wakes the people it concerns."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from sqlalchemy import text

from app.db.sql import SQLAlchemySessionManager
from app.utils.singleton import SingletonMeta

#: The channel a changed group or group mode notifies.
CHANNEL = 'igni_group_policy'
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

    @asynccontextmanager
    async def listening(self, on_people: Callable[[list[str]], None]) -> AsyncIterator[Callable[[], bool]]:
        """Call *on_people* with each notification's people; yields whether the connection is still open."""

        def ring(_conn: object, _pid: int, _channel: str, payload: str) -> None:
            on_people([person for person in payload.split(SEPARATOR) if person])

        async with self.engine.connect() as conn:
            driver = (await conn.get_raw_connection()).driver_connection
            assert driver is not None
            await driver.add_listener(CHANNEL, ring)
            try:
                yield lambda: not driver.is_closed()
            finally:
                if not driver.is_closed():
                    await driver.remove_listener(CHANNEL, ring)
