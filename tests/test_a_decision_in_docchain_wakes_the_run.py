"""DocChain's watch events reach igni server, each acted on once (`docs/docchain-decisions.md`).

An org admin sets the organisation's watch of decisions: its id in DocChain, and the webhook secret DocChain showed.
DocChain then signs each call with that secret. igni server checks the signature and the five-minute window, finds
the organisation by the watch, and acts on each event it has not acted on before: a `pending` ask is handed to the
approvers' notices (SRV-5), a `decided` one wakes the person whose run asked with an `approval_decided` item from
DocChain's extension (SRV-6).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json

from cryptography.fernet import Fernet
import pytest

from app.api.base_v1.schema.docchain_decisions import WatchEvent
from app.config import settings
from app.security.service_caller import ServiceCaller
from app.services.docchain.ask_notices import AskNotices
from tests.cloud_world import CloudOrg, platform, shipped

pytestmark = pytest.mark.anyio

DOCCHAIN = 'igni.docchain'
WATCH = 'w-agent-actions'
SECRET = 'whsec-' + 'a' * 40
EVENTS = '/docchain/watch-events'


@pytest.fixture(autouse=True)
def sealing(monkeypatch):
    """The deployment's key, which the webhook's secret is sealed under."""
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


@pytest.fixture
async def world(client):
    acme = await CloudOrg(client).create()
    await shipped(client, DOCCHAIN)
    legal = await acme.group('Legal')
    ada, ada_session = await acme.person('ada@acme.com', legal)
    await acme.switch_group(legal, DOCCHAIN)
    await acme.events_in_the_cloud(ada_session)
    max_id, _ = await acme.person('max@acme.com')
    kept = await client.put(
        f'/portal/orgs/{acme.org_id}/docchain/decision-watch',
        json={'watch_id': WATCH, 'secret': SECRET},
        headers=acme.admin,
    )
    assert kept.status_code == 200, kept.text
    return {'acme': acme, 'ada': ada, 'max': max_id}


def _event(seq: int, event: str, person: str, *, decision: tuple[int, str] | None = None) -> dict:
    return {
        'seq': seq,
        'at': datetime.now(timezone.utc).isoformat(),
        'event': event,
        'document_id': 'doc-ask-1',
        'slug': 'ask-1',
        'n': 1,
        'recipients': [{'user_id': person, 'email': ''}],
        'recipients_more': False,
        'decision': {'seq': decision[0], 'kind': decision[1]} if decision else None,
    }


def _signed(
    events: list[dict], *, secret: str = SECRET, watch: str = WATCH, at: datetime | None = None
) -> tuple[bytes, dict[str, str]]:
    body = json.dumps({'watch_id': watch, 'watch_name': 'Agent actions', 'gap': False, 'events': events}).encode()
    stamp = str(int((at or datetime.now(timezone.utc)).timestamp()))
    signature = hmac.new(secret.encode(), stamp.encode() + b'.' + body, hashlib.sha256).hexdigest()
    return body, {'Content-Type': 'application/json', 'X-DocChain-Signature': f't={stamp},v1={signature}'}


async def _send(client, events: list[dict], **signing) -> dict:
    body, headers = _signed(events, **signing)
    response = await client.post(EVENTS, content=body, headers=headers)
    assert response.status_code == 200, response.text
    return dict(response.json())


async def _woken(client) -> list[dict]:
    return list((await client.get('/platform/wakes', headers=await platform(client))).json()['producers'])


async def _pulled(client, org_id: str, person: str) -> list[dict]:
    response = await client.post(
        f'/platform/orgs/{org_id}/producers/person/{person}/events/pull', headers=await platform(client)
    )
    assert response.status_code == 200, response.text
    return list(response.json()['events'])


@pytest.fixture
def notices(monkeypatch) -> list[tuple[str, str]]:
    told: list[tuple[str, str]] = []

    async def waiting(self, docchain: ServiceCaller, event: WatchEvent) -> int:
        told.append((docchain.org_id, event.document_id))
        return 1

    monkeypatch.setattr(AskNotices, 'waiting', waiting)
    return told


async def test_the_admin_reads_where_to_send_and_the_watch_never_its_secret(client, world):
    acme = world['acme']

    view = await client.get(f'/portal/orgs/{acme.org_id}/docchain/decision-watch', headers=acme.admin)

    assert view.status_code == 200, view.text
    assert view.json()['webhook_url'].endswith('/v1/docchain/watch-events')
    assert view.json()['watch_id'] == WATCH
    assert SECRET not in view.text


async def test_a_decision_sent_twice_wakes_the_person_once(client, world):
    acme, ada = world['acme'], world['ada']
    decided = _event(7, 'decided', ada, decision=(2, 'approve'))

    first = await _send(client, [decided])
    again = await _send(client, [decided])

    assert first == {'taken': 1, 'repeats': 0}
    assert again == {'taken': 0, 'repeats': 1}
    assert await _woken(client) == [
        {'org_id': acme.org_id, 'producer': {'kind': 'person', 'id': ada}, 'reasons': ['event']}
    ]
    [item] = await _pulled(client, acme.org_id, ada)
    assert (item['extension_id'], item['type']) == (DOCCHAIN, 'approval_decided')
    assert item['payload'] == {
        'document_id': 'doc-ask-1',
        'slug': 'ask-1',
        'n': 1,
        'decision': {'seq': 2, 'kind': 'approve'},
    }


async def test_an_ask_waiting_is_handed_to_its_notices_once(client, world, notices):
    acme, ada = world['acme'], world['ada']
    waiting = _event(3, 'pending', ada)

    await _send(client, [waiting])
    later = await _send(client, [waiting, _event(4, 'decided', ada, decision=(2, 'reject'))])

    assert notices == [(acme.org_id, 'doc-ask-1')]
    assert later == {'taken': 1, 'repeats': 1}
    [item] = await _pulled(client, acme.org_id, ada)
    assert item['payload']['decision'] == {'seq': 2, 'kind': 'reject'}


async def test_each_decision_on_an_ask_is_its_own_item(client, world):
    acme, ada = world['acme'], world['ada']

    await _send(client, [_event(5, 'decided', ada, decision=(2, 'approve'))])
    await _send(client, [_event(6, 'decided', ada, decision=(3, 'withdraw'))])

    kinds = [item['payload']['decision']['kind'] for item in await _pulled(client, acme.org_id, ada)]
    assert kinds == ['approve', 'withdraw']


@pytest.mark.parametrize(
    'signing',
    [
        {'secret': 'whsec-' + 'b' * 40},
        {'off_by': timedelta(minutes=-6)},
        {'off_by': timedelta(minutes=6)},
        {'watch': 'a-watch-nobody-keeps'},
    ],
    ids=['another secret', 'signed too long ago', 'signed ahead', 'no such watch'],
)
async def test_a_call_not_signed_for_a_kept_watch_now_is_refused(client, world, signing):
    # Read when the test runs, not when it is collected: a full suite reaches it minutes later.
    signing = dict(signing)
    if 'off_by' in signing:
        signing['at'] = datetime.now(timezone.utc) + signing.pop('off_by')
    body, headers = _signed([_event(8, 'decided', world['ada'], decision=(2, 'approve'))], **signing)

    refused = await client.post(EVENTS, content=body, headers=headers)

    assert refused.status_code == 401
    assert await _woken(client) == []


async def test_an_unsigned_call_is_refused(client, world):
    body, _ = _signed([_event(8, 'decided', world['ada'], decision=(2, 'approve'))])

    refused = await client.post(EVENTS, content=body, headers={'Content-Type': 'application/json'})

    assert refused.status_code == 401
    assert await _woken(client) == []


async def test_a_person_without_docchain_is_not_woken_and_the_event_is_not_sent_again(client, world):
    taken = await _send(client, [_event(9, 'decided', world['max'], decision=(2, 'approve'))])

    assert taken == {'taken': 1, 'repeats': 0}
    assert await _woken(client) == []


async def test_a_person_of_another_organisation_is_not_woken(client, world):
    globex = await CloudOrg(client, slug='globex').create()
    bob, _ = await globex.person('bob@globex.com')

    await _send(client, [_event(10, 'decided', bob, decision=(2, 'approve'))])

    assert await _woken(client) == []


async def test_a_dropped_watch_takes_no_more(client, world):
    acme = world['acme']
    dropped = await client.delete(f'/portal/orgs/{acme.org_id}/docchain/decision-watch', headers=acme.admin)
    body, headers = _signed([_event(11, 'decided', world['ada'], decision=(2, 'approve'))])

    refused = await client.post(EVENTS, content=body, headers=headers)

    assert dropped.status_code == 204
    assert refused.status_code == 401


async def test_a_watch_needs_docchain_approved_by_the_organisation(client, world):
    globex = await CloudOrg(client, slug='globex').create()

    refused = await client.put(
        f'/portal/orgs/{globex.org_id}/docchain/decision-watch',
        json={'watch_id': 'w-globex', 'secret': SECRET},
        headers=globex.admin,
    )

    assert refused.status_code == 409


async def test_one_organisations_watch_cannot_be_taken_by_another(client, world):
    globex = await CloudOrg(client, slug='globex').create()
    await globex.approve_all()

    refused = await client.put(
        f'/portal/orgs/{globex.org_id}/docchain/decision-watch',
        json={'watch_id': WATCH, 'secret': SECRET},
        headers=globex.admin,
    )

    assert refused.status_code == 409


async def test_only_an_admin_sets_the_watch(client, world):
    acme = world['acme']
    _, ada_session = await acme.person('eve@acme.com')

    refused = await client.put(
        f'/portal/orgs/{acme.org_id}/docchain/decision-watch',
        json={'watch_id': 'w-mine', 'secret': SECRET},
        headers=ada_session,
    )

    assert refused.status_code == 403
