"""The capacity contract igni server shares with Fleet and the SDK (`igni-sdk` contracts/fleet-queue, §C0).

igni server produces the capacity document the gateway enforces, and
receives the gateway's cloud-live capacity fields and its queue-timeout
reports. The copies in `tests/fixtures/contract` must be the SDK's to the
byte (`contract.lock`); the document served for the example's settings must
be the example; a receiver takes both snapshot examples and the report
example, and is lenient about a field or a reason it does not know.
"""

from __future__ import annotations

import hashlib
import json
import pathlib

from pydantic import ValidationError
import pytest
from sqlalchemy import text

from app.api.base_v1.schema.capacity_limits import OrgCapacityBody
from app.api.base_v1.schema.cloud_live import CloudLiveReport
from app.db.sql.capacity_limits import CapacityLimitsDB
from app.db.sql.models.org_app import OrgApp
from app.db.sql.models.vm_profile import VmProfile
from app.db.sql.tenancy import TenantSessions
from tests.capacity_world import forget_capacity_state
from tests.cloud_world import CloudOrg, platform, shared_plane
from tests.conftest import audit_rows, create_org, create_user
from tests.json_schema import JsonSchema

CONTRACT = pathlib.Path(__file__).parent / 'fixtures' / 'contract'


def _json(name: str) -> dict:
    return json.loads((CONTRACT / name).read_text())


class TestTheCopies:
    def test_the_contract_fixtures_match_the_sdk(self):
        """Each copy hashes to what `contract.lock` pins; updating a copy means updating the lock."""
        lines = [line for line in (CONTRACT / 'contract.lock').read_text().splitlines() if line and line[0] != '#']
        assert lines[0].startswith('sdk_commit='), lines[0]
        pinned = dict(reversed(line.split('  ', 1)) for line in lines[1:])
        copies = {path.name for path in CONTRACT.glob('*.json')}
        assert set(pinned) == copies, set(pinned) ^ copies
        for name, digest in pinned.items():
            assert hashlib.sha256((CONTRACT / name).read_bytes()).hexdigest() == digest, f'{name} differs from the SDK'

    def test_every_copy_is_the_one_igni_server_needs(self):
        stems = {'capacity-doc', 'cloud-live-capacity', 'queue-timeout-report'}
        assert {path.name.split('.')[0] for path in CONTRACT.glob('*.json')} == stems


@pytest.fixture(autouse=True)
async def _clean_redis():
    await forget_capacity_state()
    yield
    await forget_capacity_state()


@pytest.fixture
async def gateway(client) -> dict[str, str]:
    return await platform(client)


async def _seed_the_example() -> None:
    """org_a: ceiling 10, a 5-minute wait, apps from 5 to 8; org_b: 4, people counted, priority 7."""
    async with shared_plane() as db:
        owner = await create_user(db, email='owner@example.com')
        for org_id in ('org_a', 'org_b'):
            await create_org(db, owner_user_id=str(owner.user_id), slug=org_id, org_id=org_id)
    limits = CapacityLimitsDB()
    await limits.put_quota(
        'org_a',
        OrgCapacityBody(max_running=10, max_wait_s=300, app_priority_min=5, app_priority_max=8),
        by_user_id=str(owner.user_id),
    )
    await limits.put_quota(
        'org_b', OrgCapacityBody(max_running=4, count_people=True, priority=7), by_user_id=str(owner.user_id)
    )
    async with TenantSessions().session_scope('org_a') as session:
        session.add_all(
            [
                OrgApp(app_id='app_1', max_running=2),
                OrgApp(app_id='app_8', priority=8),
                OrgApp(app_id='app_plain'),
                VmProfile(id='p_big', name='Big', memory_mib=4096, vcpus=2, packages={}, max_running=1),
                VmProfile(id='p_plain', name='Plain', memory_mib=2048, vcpus=1, packages={}),
            ]
        )
    async with shared_plane() as db:
        await db.execute(
            text(
                'INSERT INTO platform_capacity_caps (id, revision) VALUES (1, 42) '
                'ON CONFLICT (id) DO UPDATE SET revision = 42'
            )
        )
        await db.commit()


class TestTheDocumentIgniServerProduces:
    async def test_the_examples_settings_give_the_example(self, client, gateway):
        await _seed_the_example()
        response = await client.get('/platform/capacity', headers=gateway)
        assert response.status_code == 200, response.text
        assert response.json() == _json('capacity-doc.example.json')

    async def test_a_fresh_server_gives_the_empty_example(self, client, gateway):
        await CloudOrg(client).create()
        response = await client.get('/platform/capacity', headers=gateway)
        assert response.json() == _json('capacity-doc.empty.example.json')

    async def test_what_it_serves_holds_to_the_schema(self, client, gateway):
        await _seed_the_example()
        served = (await client.get('/platform/capacity', headers=gateway)).json()
        assert JsonSchema(_json('capacity-doc.schema.json')).problems(served) == []

    def test_the_schema_refuses_what_the_server_must_never_send(self):
        schema = JsonSchema(_json('capacity-doc.schema.json'))
        assert schema.problems({**_json('capacity-doc.example.json'), 'schema': 2})
        broken = _json('capacity-doc.example.json')
        broken['apps'][0]['priority'] = 10
        assert schema.problems(broken)


class TestWhatIgniServerReceives:
    @pytest.mark.parametrize(
        'example', ['cloud-live-capacity.example.json', 'cloud-live-capacity.config-mode.example.json']
    )
    def test_the_snapshot_takes_both_examples(self, example):
        report = CloudLiveReport.model_validate(_json(example))
        assert report.enforces_limits
        assert report.capacity is not None and report.capacity.source in ('server', 'config')
        assert len(report.waiting) == len(_json(example)['waiting'])

    def test_a_waiter_keeps_its_class_reason_and_the_nodes_words(self):
        report = CloudLiveReport.model_validate(_json('cloud-live-capacity.example.json'))
        memory = report.waiting[2]
        assert (memory.wake_class, memory.reason, memory.position, memory.eta_s) == ('live', 'memory', 1, 30)
        assert memory.detail is not None and (memory.detail.needs_mib, memory.detail.bound) == (2048, 'available')

    def test_it_is_lenient_about_a_field_and_a_reason_it_does_not_know(self):
        example = _json('cloud-live-capacity.example.json')
        example['spare'] = True
        example['waiting'][0].update({'reason': 'licence_limit', 'class': 'urgent', 'spare': 1})
        report = CloudLiveReport.model_validate(example)
        assert (report.waiting[0].reason, report.waiting[0].wake_class) == ('licence_limit', 'urgent')

    def test_a_snapshot_from_an_older_fleet_has_none_of_the_fields(self):
        report = CloudLiveReport.model_validate({'taken_at': '2026-12-07T10:00:05Z', 'interval_s': 5})
        assert (report.capabilities, report.capacity, report.waiting, report.enforces_limits) == ([], None, [], False)

    async def test_the_timeout_route_takes_the_report_example(self, client, gateway):
        acme = await CloudOrg(client).create()
        response = await client.post(
            f'/platform/orgs/{acme.org_id}/producers/app/app_7/queue-timeouts',
            json=_json('queue-timeout-report.example.json'),
            headers=gateway,
        )
        assert response.status_code == 202, response.text
        assert response.json() == {'event_id': 'qt_01JF7Z3K9Q2M', 'recorded': True}
        [row] = audit_rows(route='producer-vm/queue-timeout')
        assert row['detail'] == {
            'event_id': 'qt_01JF7Z3K9Q2M',
            'reason': 'org_limit',
            'class': 'live',
            'waited_s': 300,
            'position': 3,
        }


class TestThePlacesInLine:
    """A waiter's place is counted from 1 (§C3.10, §C3.11): the server refuses a 0, as the contract says.

    The gateway counts from 1 and never sends 0, so a 0 is a producer's bug and is not turned into 1.
    """

    def test_a_waiter_at_position_zero_is_refused(self):
        example = _json('cloud-live-capacity.example.json')
        example['waiting'][0]['position'] = 0
        with pytest.raises(ValidationError):
            CloudLiveReport.model_validate(example)

    def test_a_waiter_at_position_one_is_taken(self):
        example = _json('cloud-live-capacity.example.json')
        example['waiting'][0]['position'] = 1
        report = CloudLiveReport.model_validate(example)
        assert report.waiting[0].position == 1

    async def test_a_snapshot_with_a_waiter_at_position_zero_is_refused(self, client, gateway):
        example = _json('cloud-live-capacity.example.json')
        example['waiting'][0]['position'] = 0
        response = await client.put('/platform/cloud-live', json=example, headers=gateway)
        assert response.status_code == 422, response.text

    async def test_a_snapshot_with_a_waiter_at_position_one_is_taken(self, client, gateway):
        example = _json('cloud-live-capacity.example.json')
        example['waiting'][0]['position'] = 1
        response = await client.put('/platform/cloud-live', json=example, headers=gateway)
        assert response.status_code == 200, response.text
        assert response.json()['recorded'] is True

    async def test_a_timeout_report_at_position_zero_is_refused(self, client, gateway):
        acme = await CloudOrg(client).create()
        example = _json('queue-timeout-report.example.json')
        example['position'] = 0
        response = await client.post(
            f'/platform/orgs/{acme.org_id}/producers/app/app_7/queue-timeouts',
            json=example,
            headers=gateway,
        )
        assert response.status_code == 422, response.text
        assert audit_rows(route='producer-vm/queue-timeout') == []
