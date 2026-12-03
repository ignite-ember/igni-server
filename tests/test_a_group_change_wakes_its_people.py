"""A changed group or group mode wakes exactly the people it concerns, on every server process.

Moving a person, taking them out of a group, deleting their group and
changing a group's mode each send a `policy` event down the stream of
every person whose group policy changed, and of nobody else. The wake
travels through `LISTEN`/`NOTIFY` on the shared plane, so a stream held
by another worker hears it too. The portal reads how many of a group's
people use igni in the cloud, to say what a change of mode does to them.
"""

from __future__ import annotations

import asyncio
import subprocess
import sys

import asyncpg
import pytest

from app.db.sql.policy_signals import CHANNEL, PolicySignals, SEPARATOR
from app.db.sql.schemas.stream_wake import StreamWake
from app.services.notifications import NotificationStream
from app.services.notifications.listeners import Listeners
from app.services.notifications.policy_relay import PolicyRelay
from app.services.notifications.stream import POLICY_FRAME
from tests.cloud_world import CloudOrg, platform
from tests.conftest import TEST_DB_URL_ASYNC

pytestmark = pytest.mark.anyio

#: How long a wake may take to come back through Postgres.
ARRIVES_S = 5.0
#: How long a wake that should not come is given to show up anyway.
QUIET_S = 0.3


@pytest.fixture
async def relay():
    relay = PolicyRelay(alive_check_s=0.05, retry_s=0.05)
    relay.start()
    await asyncio.wait_for(relay.listening(), ARRIVES_S)
    yield relay
    await relay.stop()


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


class Ears:
    """One queue per person, subscribed before the change."""

    def __init__(self, *user_ids: str) -> None:
        self._queues = {user_id: Listeners().subscribe(user_id) for user_id in user_ids}

    def close(self) -> None:
        for user_id, queue in self._queues.items():
            Listeners().unsubscribe(user_id, queue)

    async def woken(self) -> set[str]:
        """Who got a policy wake: waits for the first one, then gives the rest a moment."""
        found: set[str] = set()
        pending = {asyncio.ensure_future(queue.get()): user_id for user_id, queue in self._queues.items()}
        done, _ = await asyncio.wait(pending, timeout=ARRIVES_S, return_when=asyncio.FIRST_COMPLETED)
        if done:
            await asyncio.sleep(QUIET_S)
        for task, user_id in pending.items():
            if task.done() and task.result() == StreamWake(event='policy'):
                found.add(user_id)
            task.cancel()
        return found


def _plain(url: str) -> str:
    """The test database's URL as asyncpg itself takes it."""
    return url.replace('postgresql+asyncpg://', 'postgresql://')


async def _people(acme: CloudOrg, group_id: str, *names: str) -> list[str]:
    return [(await acme.person(f'{name}@acme.com', group_id))[0] for name in names]


class TestWhoIsWoken:
    async def test_a_moved_person_is_woken_and_nobody_else(self, client, acme, relay):
        legal, eng = await acme.group('Legal'), await acme.group('Eng')
        ada, bob = await _people(acme, legal, 'ada', 'bob')
        ears = Ears(ada, bob)
        try:
            moved = await client.post(f'/portal/groups/{eng}/members', json={'user_id': ada}, headers=acme.admin)
            assert moved.status_code == 200, moved.text
            assert await ears.woken() == {ada}
        finally:
            ears.close()

    async def test_placing_somebody_where_they_are_wakes_nobody(self, client, acme, relay):
        legal = await acme.group('Legal')
        (ada,) = await _people(acme, legal, 'ada')
        ears = Ears(ada)
        try:
            placed = await client.post(f'/portal/groups/{legal}/members', json={'user_id': ada}, headers=acme.admin)
            assert placed.status_code == 200, placed.text
            assert await ears.woken() == set()
        finally:
            ears.close()

    async def test_a_person_taken_out_of_a_group_is_woken(self, client, acme, relay):
        legal = await acme.group('Legal')
        ada, bob = await _people(acme, legal, 'ada', 'bob')
        ears = Ears(ada, bob)
        try:
            removed = await client.delete(f'/portal/groups/{legal}/members/{ada}', headers=acme.admin)
            assert removed.status_code == 204, removed.text
            assert await ears.woken() == {ada}
        finally:
            ears.close()

    async def test_deleting_a_group_wakes_everyone_who_was_in_it(self, client, acme, relay):
        legal, eng = await acme.group('Legal'), await acme.group('Eng')
        ada, bob = await _people(acme, legal, 'ada', 'bob')
        (cy,) = await _people(acme, eng, 'cy')
        ears = Ears(ada, bob, cy)
        try:
            deleted = await client.delete(f'/portal/groups/{legal}', headers=acme.admin)
            assert deleted.status_code == 204, deleted.text
            assert await ears.woken() == {ada, bob}
        finally:
            ears.close()

    async def test_a_change_of_mode_wakes_the_groups_people(self, client, acme, relay):
        legal, eng = await acme.group('Legal'), await acme.group('Eng')
        ada, bob = await _people(acme, legal, 'ada', 'bob')
        (cy,) = await _people(acme, eng, 'cy')
        ears = Ears(ada, bob, cy)
        try:
            changed = await client.patch(f'/portal/groups/{legal}', json={'mode': 'cloud'}, headers=acme.admin)
            assert changed.status_code == 200, changed.text
            assert await ears.woken() == {ada, bob}
        finally:
            ears.close()

    async def test_an_edit_that_keeps_the_mode_wakes_nobody(self, client, acme, relay):
        legal = await acme.group('Legal')
        (ada,) = await _people(acme, legal, 'ada')
        ears = Ears(ada)
        try:
            renamed = await client.patch(f'/portal/groups/{legal}', json={'name': 'Law'}, headers=acme.admin)
            assert renamed.status_code == 200, renamed.text
            assert await ears.woken() == set()
        finally:
            ears.close()


class TestTheStream:
    async def test_a_policy_wake_is_its_own_event_without_an_id(self, acme):
        stream = NotificationStream(keepalive_seconds=1)
        with stream.listen(user_id='ada', cursor='2026-12-01T00:00:00Z') as channel:
            Listeners().notify_policy('ada')

            frame = await channel.waiting()

        assert frame == POLICY_FRAME == 'event: policy\ndata: 1\n\n'

    async def test_a_mode_change_reaches_the_stream(self, client, acme, relay):
        legal = await acme.group('Legal')
        (ada,) = await _people(acme, legal, 'ada')
        stream = NotificationStream(keepalive_seconds=ARRIVES_S)
        with stream.listen(user_id=ada) as channel:
            changed = await client.patch(f'/portal/groups/{legal}', json={'mode': 'local'}, headers=acme.admin)
            assert changed.status_code == 200, changed.text

            assert await channel.waiting() == POLICY_FRAME

    async def test_a_notification_still_says_waiting(self, acme):
        stream = NotificationStream(keepalive_seconds=1)
        with stream.listen(user_id='ada') as channel:
            Listeners().notify('ada', '2026-12-02T00:00:00Z')

            assert await channel.waiting() == 'event: waiting\nid: 2026-12-02T00:00:00Z\ndata: 1\n\n'


class TestAcrossProcesses:
    async def test_a_notify_from_another_process_wakes_a_stream_here(self, relay):
        ears = Ears('ada', 'bob', 'cy')
        script = (
            'import asyncio, sys, asyncpg\n'
            'async def main():\n'
            '    conn = await asyncpg.connect(sys.argv[1])\n'
            "    await conn.execute('SELECT pg_notify($1, $2)', sys.argv[2], sys.argv[3])\n"
            '    await conn.close()\n'
            'asyncio.run(main())\n'
        )
        url = _plain(TEST_DB_URL_ASYNC)
        try:
            sent = await asyncio.to_thread(
                subprocess.run,
                [sys.executable, '-c', script, url, CHANNEL, SEPARATOR.join(['ada', 'cy'])],
                capture_output=True,
                text=True,
                timeout=30,
            )
            assert sent.returncode == 0, sent.stderr
            assert await ears.woken() == {'ada', 'cy'}
        finally:
            ears.close()

    async def test_many_people_are_split_across_notifications(self, relay):
        people = {f'person-{n:03d}' for n in range(250)}
        ears = Ears(*people)
        try:
            await PolicySignals().notify(people)
            await asyncio.sleep(QUIET_S)
            assert await ears.woken() == people
        finally:
            ears.close()

    async def test_the_relay_listens_again_after_losing_its_connection(self, relay):
        conn = await asyncpg.connect(_plain(TEST_DB_URL_ASYNC))
        try:
            killed = await conn.fetchval(
                'SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity '
                "WHERE datname = current_database() AND query LIKE 'LISTEN%' AND pid <> pg_backend_pid()"
            )
        finally:
            await conn.close()
        assert killed >= 1
        await asyncio.sleep(0.5)
        await asyncio.wait_for(relay.listening(), ARRIVES_S)
        ears = Ears('ada')
        try:
            await PolicySignals().notify({'ada'})
            assert await ears.woken() == {'ada'}
        finally:
            ears.close()


class TestWhatThePortalCounts:
    async def test_how_many_of_a_groups_people_use_the_cloud(self, client, acme):
        await platform(client)
        legal = await acme.group('Legal')
        _ada, ada_session = await acme.person('ada@acme.com', legal)
        await acme.person('bob@acme.com', legal)

        async def on_cloud() -> int:
            read = await client.get(f'/portal/groups/{legal}', headers=acme.admin)
            assert read.status_code == 200, read.text
            return int(read.json()['cloud_member_count'])

        assert await on_cloud() == 0
        await acme.events_in_the_cloud(ada_session)
        assert await on_cloud() == 1
        await client.patch(f'/portal/groups/{legal}', json={'mode': 'cloud'}, headers=acme.admin)
        assert await on_cloud() == 2
        await client.patch(f'/portal/groups/{legal}', json={'mode': 'local'}, headers=acme.admin)
        assert await on_cloud() == 0

    async def test_the_list_does_not_count_it(self, client, acme):
        await acme.group('Legal')
        listed = (await client.get('/portal/groups', headers=acme.admin)).json()['groups']
        assert {group['cloud_member_count'] for group in listed} == {None}
