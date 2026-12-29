"""A decision on an ask from a person's further space wakes that space (SRV-6, `docs/docchain-decisions.md`).

DocChain's watch event names the ask and the person whose run asked, never where it was raised. igni in a further
space records each ask it publishes with the space's own session (`PUT /v1/me/docchain-asks/{slug}`), so the decision
wakes the space whose run waits, not the person's desktop or default VM. Only a further space's session records; the
first space to record an ask keeps it; a decision for anybody else, or after the space is gone, wakes the person.
What a space recorded is in its person's subject-access export.
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import hmac
import json

from cryptography.fernet import Fernet
import pytest

from app.config import settings
from app.db.sql.subject_access_created import CreatedThingsDB
from app.services.cloud.vm_credential_grants import VM_SIGN_IN
from tests.cloud_world import CloudOrg, platform, shipped
from tests.conftest import auth_header, make_token

pytestmark = pytest.mark.anyio

DOCCHAIN = 'igni.docchain'
WATCH = 'w-agent-actions'
SECRET = 'whsec-' + 'b' * 40
SLUG = 'Zx5fce87bfc45f425fb1b0'


@pytest.fixture(autouse=True)
def sealing(monkeypatch):
    """The deployment's key, which the webhook's secret and the VM credentials are sealed under."""
    monkeypatch.setattr(settings, 'secret_encryption_key', Fernet.generate_key().decode())


async def _space(client, acme: CloudOrg, ada: str, session: dict[str, str], profile: str, name: str) -> dict:
    """A further space of Ada's, signed in: its id and the session its VM bought."""
    made = await client.post('/me/spaces', json={'name': name, 'profile_id': profile}, headers=session)
    assert made.status_code == 201, made.text
    space_id = str(made.json()['id'])
    signed_in = await client.post(
        '/oauth/token',
        data={'grant_type': VM_SIGN_IN, 'subject_token': make_token(ada, org_id=acme.org_id), 'space': space_id},
    )
    assert signed_in.status_code == 200, signed_in.text
    return {'id': space_id, 'vm': auth_header(signed_in.json()['access_token'])}


@pytest.fixture
async def world(client):
    """Ada, in Legal with DocChain, keeps "Release work" and "Research"; Max is in no group; the watch is kept."""
    acme = await CloudOrg(client).create()
    await shipped(client, DOCCHAIN)
    legal = await acme.group('Legal')
    profile = await client.post(
        f'/portal/orgs/{acme.org_id}/vm-profiles',
        json={'name': 'Large', 'memory_mib': 8192, 'vcpus': 4, 'idle_before_pause_s': 60},
        headers=acme.admin,
    )
    assert profile.status_code == 201, profile.text
    offered = await client.put(
        f'/portal/orgs/{acme.org_id}/groups/{legal}/space-profiles',
        json={'profile_ids': [profile.json()['id']], 'max_spaces': 3},
        headers=acme.admin,
    )
    assert offered.status_code == 200, offered.text
    ada, session = await acme.person('ada@acme.com', legal)
    await acme.switch_group(legal, DOCCHAIN)
    await acme.events_in_the_cloud(session)
    max_id, _ = await acme.person('max@acme.com')
    kept = await client.put(
        f'/portal/orgs/{acme.org_id}/docchain/decision-watch',
        json={'watch_id': WATCH, 'secret': SECRET},
        headers=acme.admin,
    )
    assert kept.status_code == 200, kept.text
    release = await _space(client, acme, ada, session, profile.json()['id'], 'Release work')
    research = await _space(client, acme, ada, session, profile.json()['id'], 'Research')
    return {'acme': acme, 'ada': ada, 'session': session, 'max': max_id, 'release': release, 'research': research}


def _decided(person: str, *, slug: str = SLUG, seq: int = 11) -> dict:
    return {
        'seq': seq,
        'at': datetime.now(timezone.utc).isoformat(),
        'event': 'decided',
        'document_id': 'doc-release',
        'slug': slug,
        'n': 1,
        'recipients': [{'user_id': person, 'email': ''}],
        'recipients_more': False,
        'decision': {'seq': 3, 'kind': 'approve'},
    }


async def _send(client, events: list[dict]) -> dict:
    body = json.dumps({'watch_id': WATCH, 'watch_name': 'Agent actions', 'gap': False, 'events': events}).encode()
    stamp = str(int(datetime.now(timezone.utc).timestamp()))
    signature = hmac.new(SECRET.encode(), stamp.encode() + b'.' + body, hashlib.sha256).hexdigest()
    response = await client.post(
        '/docchain/watch-events',
        content=body,
        headers={'Content-Type': 'application/json', 'X-DocChain-Signature': f't={stamp},v1={signature}'},
    )
    assert response.status_code == 200, response.text
    return dict(response.json())


async def _woken(client) -> list[dict]:
    return list((await client.get('/platform/wakes', headers=await platform(client))).json()['producers'])


async def _pulled(client, org_id: str, kind: str, producer_id: str) -> list[dict]:
    response = await client.post(
        f'/platform/orgs/{org_id}/producers/{kind}/{producer_id}/events/pull', headers=await platform(client)
    )
    assert response.status_code == 200, response.text
    return list(response.json()['events'])


async def _record(client, headers: dict[str, str], slug: str = SLUG):
    return await client.put(f'/me/docchain-asks/{slug}', headers=headers)


async def test_a_decision_on_an_ask_a_space_recorded_wakes_that_space(client, world):
    acme, ada, release = world['acme'], world['ada'], world['release']

    recorded = await _record(client, release['vm'])
    sent = await _send(client, [_decided(ada)])

    assert recorded.status_code == 204, recorded.text
    assert sent == {'taken': 1, 'repeats': 0}
    assert await _woken(client) == [
        {'org_id': acme.org_id, 'producer': {'kind': 'space', 'id': release['id']}, 'reasons': ['event']}
    ]
    [item] = await _pulled(client, acme.org_id, 'space', release['id'])
    assert (item['extension_id'], item['type']) == (DOCCHAIN, 'approval_decided')
    assert item['payload'] == {
        'document_id': 'doc-release',
        'slug': SLUG,
        'n': 1,
        'decision': {'seq': 3, 'kind': 'approve'},
    }
    assert await _pulled(client, acme.org_id, 'person', ada) == []
    assert await _pulled(client, acme.org_id, 'space', world['research']['id']) == []


async def test_an_ask_no_space_recorded_wakes_the_person_as_before(client, world):
    acme, ada = world['acme'], world['ada']

    await _send(client, [_decided(ada)])

    assert await _woken(client) == [
        {'org_id': acme.org_id, 'producer': {'kind': 'person', 'id': ada}, 'reasons': ['event']}
    ]
    assert await _pulled(client, acme.org_id, 'space', world['release']['id']) == []


async def test_recording_again_is_a_no_op_and_the_first_space_keeps_the_ask(client, world):
    release, research = world['release'], world['research']

    first = await _record(client, release['vm'])
    again = await _record(client, release['vm'])
    other = await _record(client, research['vm'])

    assert (first.status_code, again.status_code) == (204, 204)
    assert other.status_code == 409, other.text
    assert other.json()['error'] == 'ask_recorded_elsewhere'
    await _send(client, [_decided(world['ada'])])
    assert len(await _pulled(client, world['acme'].org_id, 'space', release['id'])) == 1


async def test_only_a_further_spaces_session_records(client, world):
    acme, ada = world['acme'], world['ada']
    default_vm = await client.post(
        '/oauth/token', data={'grant_type': VM_SIGN_IN, 'subject_token': make_token(ada, org_id=acme.org_id)}
    )
    assert default_vm.status_code == 200, default_vm.text

    own = await _record(client, world['session'])
    vm = await _record(client, auth_header(default_vm.json()['access_token']))
    admin = await _record(client, acme.admin)

    assert [own.status_code, vm.status_code, admin.status_code] == [403, 403, 403]
    await _send(client, [_decided(ada)])
    assert [row['producer']['kind'] for row in await _woken(client)] == ['person']


async def test_a_decision_for_somebody_else_wakes_them_not_the_space(client, world):
    acme, max_id = world['acme'], world['max']
    await _record(client, world['release']['vm'])

    await _send(client, [_decided(max_id)])

    assert await _pulled(client, acme.org_id, 'space', world['release']['id']) == []
    assert [row['producer'] for row in await _woken(client)] in ([], [{'kind': 'person', 'id': max_id}])


async def test_a_space_that_goes_takes_its_asks_and_the_decision_wakes_the_person(client, world):
    acme, ada, release = world['acme'], world['ada'], world['release']
    await _record(client, release['vm'])

    gone = await client.delete(f"/me/spaces/{release['id']}", headers=world['session'])
    await _send(client, [_decided(ada)])

    assert gone.status_code == 204, gone.text
    assert await _woken(client) == [
        {'org_id': acme.org_id, 'producer': {'kind': 'person', 'id': ada}, 'reasons': ['event']}
    ]
    again = await _record(client, world['research']['vm'])
    assert again.status_code == 204, again.text


async def test_a_slug_docchain_would_not_give_is_refused(client, world):
    refused = await _record(client, world['release']['vm'], slug='not.a.slug')

    assert refused.status_code == 422, refused.text


async def test_what_a_space_recorded_is_in_its_persons_export_and_nobody_elses(client, world):
    acme, release = world['acme'], world['release']
    await _record(client, release['vm'])

    ada = await CreatedThingsDB().things_they_created(org_id=acme.org_id, user_id=world['ada'])
    max_ = await CreatedThingsDB().things_they_created(org_id=acme.org_id, user_id=world['max'])

    assert [(row.slug, row.space_id) for row in ada.docchain_ask_spaces] == [(SLUG, release['id'])]
    assert max_.docchain_ask_spaces == []
