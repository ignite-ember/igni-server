"""A cloud VM Fleet lost, or a scheduled wake it held back, is recorded once and told in plain words.

The gateway reports each loss on the producer's path with a platform token;
a repeat of the same event id changes nothing. The organisation's admins
read the last 30 days on the portal, and the producer reads its own VM's
with `GET /v1/vm/events`. Each record carries the sentence both are shown:
when and why the VM stopped, and what its next start keeps.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from tests.cloud_world import CloudOrg, platform
from tests.conftest import audit_rows


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def gateway(client) -> dict[str, str]:
    return await platform(client)


def _killed(event_id: str, *, at: datetime | None = None, **more: object) -> dict[str, object]:
    at = at or datetime(2026, 12, 6, 21, 14, 5, tzinfo=timezone.utc)
    body: dict[str, object] = {
        'event_id': event_id,
        'kind': 'killed',
        'incarnation': 'm1',
        'at': at.isoformat(),
        'reason': 'oom',
        'oom': 'node_agent',
        'exit_code': None,
        'signal': None,
        'next_start': 'clean_boot',
        'processes_lost': True,
        'node': 'n1',
        'message': 'the node agent ran out of memory and was killed, and its VMs with it',
    }
    body.update(more)
    return body


def _path(org: CloudOrg, kind: str, producer_id: str) -> str:
    return f'/platform/orgs/{org.org_id}/producers/{kind}/{producer_id}/vm-events'


async def test_a_report_is_kept_once_with_the_sentence_the_portal_shows(client, acme, gateway):
    user_id, _ = await acme.person('ann@acme.com')
    at = datetime.now(timezone.utc).replace(hour=21, minute=14, second=5, microsecond=0) - timedelta(days=1)
    first = await client.post(_path(acme, 'person', user_id), json=_killed('vmk-1', at=at), headers=gateway)
    assert first.status_code == 201, first.text
    record = first.json()
    assert record['event_id'] == 'vmk-1'
    assert record['producer'] == {'kind': 'person', 'id': user_id}
    assert (record['reason'], record['oom'], record['next_start'], record['processes_lost']) == (
        'oom',
        'node_agent',
        'clean_boot',
        True,
    )
    assert record['summary'] == (
        f"This workspace's VM was stopped at 21:14 UTC on {at.day} {at:%b %Y} because the server it runs on ran "
        'out of memory. It starts again from a clean boot: files saved in the workspace were kept, running '
        'processes were not.'
    )
    # a repeat is a 200 with the kept record, and is not recorded twice
    again = await client.post(
        _path(acme, 'person', user_id), json=_killed('vmk-1', at=at, reason='agent_restart'), headers=gateway
    )
    assert again.status_code == 200, again.text
    assert again.json()['reason'] == 'oom'
    rows = audit_rows(route='producer-vm/killed', target_id=user_id)
    assert len(rows) == 1
    assert rows[0]['target_type'] == 'person_vm'
    assert rows[0]['detail']['event_id'] == 'vmk-1'
    # the portal's list
    listed = await client.get(f'/portal/orgs/{acme.org_id}/vm-events', headers=acme.admin)
    assert listed.status_code == 200, listed.text
    assert [e['event_id'] for e in listed.json()['events']] == ['vmk-1']
    assert listed.json()['events'][0]['summary'] == record['summary']


async def test_each_reason_reads_as_plain_words(client, acme, gateway):
    user_id, _ = await acme.person('ann@acme.com')
    now = datetime.now(timezone.utc)
    cases = [
        ({'reason': 'oom', 'oom': 'vm'}, 'because the server it runs on ran out of memory.'),
        ({'reason': 'oom', 'oom': 'vm_limit'}, 'because it used all the memory it is allowed.'),
        ({'reason': 'agent_restart', 'oom': None}, 'because the cloud service that runs it stopped unexpectedly.'),
        (
            {'reason': 'agent_stop', 'oom': None},
            'because the cloud service that runs it was stopped before it could save it.',
        ),
        ({'reason': 'node_restart', 'oom': None}, 'because the server it runs on restarted.'),
        ({'reason': 'firecracker_exit', 'oom': None, 'signal': 9}, 'because it stopped unexpectedly.'),
    ]
    for i, (more, words) in enumerate(cases):
        response = await client.post(
            _path(acme, 'person', user_id), json=_killed(f'vmk-r{i}', at=now, **more), headers=gateway
        )
        assert response.status_code == 201, response.text
        assert words in response.json()['summary'], response.json()['summary']
    snapshot = await client.post(
        _path(acme, 'person', user_id),
        json=_killed(
            'vmk-snap', at=now, reason='firecracker_exit', oom=None, next_start='snapshot', processes_lost=False
        ),
        headers=gateway,
    )
    assert snapshot.json()['summary'].endswith('It starts again where it left off: nothing was lost.')
    # `oom` names a victim only for an out-of-memory kill
    odd = await client.post(
        _path(acme, 'person', user_id), json=_killed('vmk-odd', at=now, reason='node_restart'), headers=gateway
    )
    assert odd.json()['oom'] is None


async def test_the_producer_reads_its_own_vms_losses_only(client, acme, gateway):
    ann, ann_session = await acme.person('ann@acme.com')
    bob, bob_session = await acme.person('bob@acme.com')
    now = datetime.now(timezone.utc)
    await client.post(_path(acme, 'person', ann), json=_killed('vmk-ann', at=now), headers=gateway)
    await client.post(_path(acme, 'person', ann), json=_killed('vmk-old', at=now - timedelta(days=31)), headers=gateway)
    mine = await client.get('/vm/events', headers=ann_session)
    assert mine.status_code == 200, mine.text
    assert [e['event_id'] for e in mine.json()['events']] == ['vmk-ann'], 'older than 30 days is not shown'
    theirs = await client.get('/vm/events', headers=bob_session)
    assert theirs.json() == {'events': [], 'refused_wakes': []}
    # an app reads its own
    app = await acme.app()
    await client.post(_path(acme, 'app', app.client_id), json=_killed('vmk-app', at=now), headers=gateway)
    app_view = await client.get('/vm/events', headers=await acme.app_token(app))
    assert [e['event_id'] for e in app_view.json()['events']] == ['vmk-app']
    assert bob  # a member with nothing lost


async def test_only_the_platform_reports_and_only_into_an_organisation_that_exists(client, acme, gateway):
    user_id, session = await acme.person('ann@acme.com')
    refused = await client.post(_path(acme, 'person', user_id), json=_killed('vmk-x'), headers=session)
    assert refused.status_code in (401, 403), refused.text
    unknown = await client.post(
        '/platform/orgs/no-such-org/producers/person/u1/vm-events', json=_killed('vmk-y'), headers=gateway
    )
    assert unknown.status_code == 404, unknown.text
    bad = await client.post(_path(acme, 'person', user_id), json=_killed('../etc', reason='bored'), headers=gateway)
    assert bad.status_code == 422, bad.text
    # a member reads no organisation's list
    members = await client.get(f'/portal/orgs/{acme.org_id}/vm-events', headers=session)
    assert members.status_code == 403, members.text


def _held_back(event_id: str, at: datetime, **more: object) -> dict[str, object]:
    """As the gateway forwards it: what a killed VM's report has, empty where it says nothing."""
    body: dict[str, object] = {
        'event_id': event_id,
        'kind': 'wake_refused',
        'incarnation': None,
        'at': at.isoformat(),
        'reason': 'awake_quota',
        'oom': None,
        'exit_code': None,
        'signal': None,
        'next_start': 'snapshot',
        'processes_lost': False,
        'node': 'n1',
        'message': 'a scheduled wake was not made: Acme has used its 500 VM-hours for December.',
    }
    body.update(more)
    return body


async def test_a_scheduled_wake_held_back_is_told_apart_from_a_loss(client, acme, gateway):
    ann, ann_session = await acme.person('ann@acme.com')
    _, bob_session = await acme.person('bob@acme.com')
    due = datetime.now(timezone.utc).replace(hour=7, minute=0, second=0, microsecond=0) - timedelta(days=1)
    first = await client.post(_path(acme, 'person', ann), json=_held_back('vmw-1', due), headers=gateway)
    assert first.status_code == 201, first.text
    record = first.json()
    assert (record['event_id'], record['reason']) == ('vmw-1', 'awake_quota')
    assert record['summary'] == (
        f'A scheduled start due at 07:00 UTC on {due.day} {due:%b %Y} was held back because the organisation had '
        "used its month's awake time. The workspace starts for it once there is awake time again: at the start of "
        'the next month, or when the allowance is raised.'
    )
    listed = (await client.get(f'/portal/orgs/{acme.org_id}/vm-events', headers=acme.admin)).json()
    assert listed == {'events': [], 'refused_wakes': [record]}, 'nothing was stopped'
    assert (await client.get('/vm/events', headers=ann_session)).json() == listed
    assert (await client.get('/vm/events', headers=bob_session)).json() == {'events': [], 'refused_wakes': []}
    assert audit_rows(route='producer-vm/killed') == []


async def test_the_same_wake_reported_again_is_kept_once(client, acme, gateway):
    """A node agent that restarts forgets what it reported, and gives the same wake a new event id."""
    ann, _ = await acme.person('ann@acme.com')
    due = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(hours=3)
    path = _path(acme, 'person', ann)
    assert (await client.post(path, json=_held_back('vmw-1', due), headers=gateway)).status_code == 201
    for event_id in ('vmw-1', 'vmw-2'):
        again = await client.post(path, json=_held_back(event_id, due), headers=gateway)
        assert again.status_code == 200, again.text
        assert again.json()['event_id'] == 'vmw-1'
    rows = audit_rows(route='producer-vm/wake-refused', target_id=ann)
    assert [r['detail']['event_id'] for r in rows] == ['vmw-1']
    # a later wake, or another workspace's at the same time, is its own
    later = await client.post(path, json=_held_back('vmw-3', due + timedelta(hours=1)), headers=gateway)
    assert later.status_code == 201, later.text
    app = await acme.app()
    other = await client.post(_path(acme, 'app', app.client_id), json=_held_back('vmw-4', due), headers=gateway)
    assert other.status_code == 201, other.text
    listed = (await client.get(f'/portal/orgs/{acme.org_id}/vm-events', headers=acme.admin)).json()
    assert {w['event_id'] for w in listed['refused_wakes']} == {'vmw-1', 'vmw-3', 'vmw-4'}


async def test_a_held_back_wake_is_refused_like_any_report(client, acme, gateway):
    ann, session = await acme.person('ann@acme.com')
    now = datetime.now(timezone.utc)
    path = _path(acme, 'person', ann)
    assert (await client.post(path, json=_held_back('vmw-x', now), headers=session)).status_code in (401, 403)
    unknown = '/platform/orgs/no-such-org/producers/person/u1/vm-events'
    assert (await client.post(unknown, json=_held_back('vmw-x', now), headers=gateway)).status_code == 404
    # a kill's reason on a wake, or a wake's on a kill, is neither
    for body in (_held_back('vmw-x', now, reason='oom'), _killed('vmk-x', at=now, reason='awake_quota')):
        assert (await client.post(path, json=body, headers=gateway)).status_code == 422
