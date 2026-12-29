"""An ask waiting in DocChain reaches its approvers as an `approval` notification (SRV-5, `docs/docchain-decisions.md`).

DocChain's `pending` event names the ask's approvers (the people its policy names, a group as its members). igni
server tells each one who is an active member of the organisation, once per version, with a notification from
DocChain's extension that carries only the organisation and the document's slug, and wakes their stream with an
`approval` event on every server process, so an open igni reads its asks within seconds, without push. The person
whose run asked is the event's recipient, never told of it here.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import hashlib
import hmac
import json

from cryptography.fernet import Fernet
import pytest

from app.api.base_v1.schema.docchain_decisions import WatchEvent
from app.config import settings
from app.db.sql.policy_signals import PolicySignals
from app.db.sql.schemas.stream_wake import StreamWake
from app.security.service_caller import ServiceCaller
from app.services.docchain.ask_notices import AskNotices
from app.services.notifications import NotificationStream
from app.services.notifications.listeners import Listeners
from app.services.notifications.policy_relay import PolicyRelay
from tests.cloud_world import CloudOrg, shipped

pytestmark = pytest.mark.anyio

DOCCHAIN = 'igni.docchain'
WATCH = 'w-agent-actions'
SECRET = 'whsec-' + 'b' * 40
EVENTS = '/docchain/watch-events'
#: How long a wake may take to come back through Postgres.
ARRIVES_S = 5.0


@pytest.fixture(autouse=True)
def sealing(monkeypatch):
    """The deployment's key, which the webhook's secret is sealed under."""
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def relay():
    relay = PolicyRelay(alive_check_s=0.05, retry_s=0.05)
    relay.start()
    await asyncio.wait_for(relay.listening(), ARRIVES_S)
    yield relay
    await relay.stop()


async def _world(client, *, pages: bool = True) -> dict:
    acme = await CloudOrg(client).create()
    contributes = {'pages': [{'kind': DOCCHAIN, 'label': 'DocChain', 'sidebar': True}]} if pages else None
    service = await shipped(client, DOCCHAIN, contributes=contributes)
    people = {name: await acme.person(f'{name}@acme.com') for name in ('ada', 'cy', 'ed')}
    kept = await client.put(
        f'/portal/orgs/{acme.org_id}/docchain/decision-watch',
        json={'watch_id': WATCH, 'secret': SECRET},
        headers=acme.admin,
    )
    assert kept.status_code == 200, kept.text
    return {'acme': acme, 'service': service, **people}


@pytest.fixture
async def world(client) -> dict:
    return await _world(client)


def _pending(seq: int, starter: str, *approvers: str, n: int = 1, more: bool = False) -> dict:
    return {
        'seq': seq,
        'at': datetime.now(timezone.utc).isoformat(),
        'event': 'pending',
        'document_id': 'doc-ask-1',
        'slug': 'ask-1',
        'n': n,
        'recipients': [{'user_id': starter, 'email': ''}],
        'recipients_more': False,
        'decision': None,
        'approvers': [{'user_id': who, 'email': ''} for who in approvers],
        'approvers_more': more,
    }


async def _send(client, events: list[dict]) -> dict:
    body = json.dumps({'watch_id': WATCH, 'watch_name': 'Agent actions', 'gap': False, 'events': events}).encode()
    stamp = str(int(datetime.now(timezone.utc).timestamp()))
    signature = hmac.new(SECRET.encode(), stamp.encode() + b'.' + body, hashlib.sha256).hexdigest()
    response = await client.post(
        EVENTS,
        content=body,
        headers={'Content-Type': 'application/json', 'X-DocChain-Signature': f't={stamp},v1={signature}'},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def _listed(client, person: tuple[str, dict[str, str]]) -> list[dict]:
    response = await client.get('/notifications', headers=person[1])
    assert response.status_code == 200, response.text
    return response.json()['notifications']


class TestWhoIsTold:
    async def test_each_approver_is_told_with_the_organisation_and_the_slug_only(self, client, world):
        ada, cy, ed = world['ada'], world['cy'], world['ed']

        taken = await _send(client, [_pending(1, ada[0], cy[0], ed[0])])

        assert taken == {'taken': 1, 'repeats': 0}
        for approver in (cy, ed):
            (row,) = await _listed(client, approver)
            assert row['kind'] == 'approval'
            assert row['source'] == DOCCHAIN
            assert row['org_id'] == world['acme'].org_id
            assert row['target'] == {'page': DOCCHAIN, 'params': {'slug': 'ask-1'}}
            assert (row['title'], row['body'], row['actor']) == ('An agent is waiting for your approval', '', '')
        assert await _listed(client, ada) == []

    async def test_the_same_version_sent_again_tells_nobody_twice(self, client, world):
        ada, cy = world['ada'], world['cy']

        await _send(client, [_pending(1, ada[0], cy[0])])
        again = await AskNotices().waiting(
            ServiceCaller(client_id=world['service'].client_id, name='DocChain', org_id=world['acme'].org_id),
            WatchEvent.model_validate(_pending(2, ada[0], cy[0])),
        )

        assert again == 0
        assert len(await _listed(client, cy)) == 1

    async def test_a_later_version_waiting_is_told_again(self, client, world):
        ada, cy = world['ada'], world['cy']

        await _send(client, [_pending(1, ada[0], cy[0])])
        await _send(client, [_pending(2, ada[0], cy[0], n=2)])

        assert [row['kind'] for row in await _listed(client, cy)] == ['approval', 'approval']

    async def test_someone_outside_the_organisation_is_told_nothing(self, client, world):
        other = await CloudOrg(client, slug='other').create()
        stranger = await other.person('mallory@other.com')

        await _send(client, [_pending(1, world['ada'][0], stranger[0], world['cy'][0])])

        assert await _listed(client, stranger) == []
        assert len(await _listed(client, world['cy'])) == 1

    async def test_an_ask_naming_nobody_is_taken_and_tells_nobody(self, client, world):
        taken = await _send(client, [_pending(1, world['ada'][0])])

        assert taken == {'taken': 1, 'repeats': 0}
        assert await _listed(client, world['cy']) == []

    async def test_a_decision_tells_no_approver(self, client, world):
        decided = {**_pending(1, world['ada'][0], world['cy'][0]), 'event': 'decided'}
        decided['decision'] = {'seq': 2, 'kind': 'approve'}

        await _send(client, [decided])

        assert await _listed(client, world['cy']) == []


class TestWithoutDocChainsPage:
    async def test_the_approver_is_still_told_without_a_target(self, client):
        world = await _world(client, pages=False)

        await _send(client, [_pending(1, world['ada'][0], world['cy'][0])])

        (row,) = await _listed(client, world['cy'])
        assert (row['kind'], row['target']) == ('approval', None)


class TestTheStream:
    async def test_an_approval_wake_is_its_own_event_with_the_cursor(self):
        stream = NotificationStream(keepalive_seconds=1)
        with stream.listen(user_id='cy') as channel:
            Listeners().notify_approval('cy', '2026-12-28T10:00:00+00:00')

            frame = await channel.waiting()

        assert frame == 'event: approval\nid: 2026-12-28T10:00:00+00:00\ndata: 1\n\n'

    async def test_the_approver_s_stream_hears_it_through_postgres(self, client, world, relay):
        cy = world['cy'][0]
        queue = Listeners().subscribe(cy)
        try:
            await _send(client, [_pending(1, world['ada'][0], cy)])

            wake = await asyncio.wait_for(queue.get(), ARRIVES_S)
        finally:
            Listeners().unsubscribe(cy, queue)

        (row,) = await _listed(client, world['cy'])
        assert wake.event == 'approval'
        assert wake.cursor == datetime.fromisoformat(row['created_at']).isoformat()

    async def test_a_notify_from_another_replica_wakes_the_approver_here(self, relay):
        queue = Listeners().subscribe('cy')
        try:
            await PolicySignals().notify_approval({'cy', 'ed'}, '2026-12-28T10:00:00+00:00')

            wake = await asyncio.wait_for(queue.get(), ARRIVES_S)
        finally:
            Listeners().unsubscribe('cy', queue)

        assert wake == StreamWake(event='approval', cursor='2026-12-28T10:00:00+00:00')
