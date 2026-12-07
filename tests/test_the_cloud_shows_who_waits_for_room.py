"""Who waits for room: the gateway's snapshot lists its waiters, the portal shows an organisation's own (§11.5).

The snapshot's `waiting`, `capabilities` and `capacity` are optional, so an
older Fleet's snapshot is taken as before. An organisation's admins see
their own waiters by name with a plain sentence for a wait for memory;
only a super admin sees the node's own words. A queued live connection that
gave up is reported once and becomes one system audit record. Each
snapshot records how many wait and the longest wait per organisation.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
import pytest

from app.api.base_v1.schema.cloud_live import CloudLiveReport, LiveWaiter
from app.observability.meters import IgniMeters
from app.services.cloud.producer_feed import ProducerFeed
from tests.capacity_world import forget_capacity_state, report, snapshot, waiter
from tests.cloud_world import CloudOrg, make_super_admin, platform
from tests.conftest import audit_rows

MEMORY = {'node': 'n-2', 'message': 'insufficient host memory: 700 MiB free', 'needs_mib': 2048, 'can_place_mib': 700}


@pytest.fixture(autouse=True)
async def _clean_redis():
    await forget_capacity_state()
    yield
    await forget_capacity_state()


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def gateway(client) -> dict[str, str]:
    return await platform(client)


def _live(client, org: CloudOrg, headers: dict[str, str]):
    return client.get(f'/portal/orgs/{org.org_id}/cloud-live', headers=headers)


class TestTheOrganisationsWaiters:
    async def test_its_admin_sees_its_own_by_name_oldest_first_without_the_nodes_words(self, client, acme, gateway):
        app = await acme.app()
        credential = await client.post(f'/portal/apps/{app.client_id}/vm-credential', headers=acme.admin)
        assert credential.status_code < 300, credential.text
        await ProducerFeed().drain()
        older = (datetime.now(timezone.utc) - timedelta(minutes=9)).isoformat()
        await report(
            client,
            gateway,
            snapshot(
                waiting=[
                    waiter(acme, app.client_id),
                    waiter(acme, 'sp_1', kind='space', reason='memory', blocked_by=[], detail=MEMORY, since=older),
                    {**waiter(acme, 'theirs'), 'org_id': 'elsewhere'},
                ],
                revision='1',
            ),
        )
        live = (await _live(client, acme, acme.admin)).json()
        assert live['summary']['waiting'] == 2
        assert live['capacity_enforced'] is True
        memory, limit = live['waiting']
        assert (memory['producer_id'], memory['class'], memory['reason'], memory['detail']) == (
            'sp_1',
            'live',
            'memory',
            None,
        )
        assert memory['detail_text'] == 'The servers have no room for a workspace of this size right now.'
        assert (limit['producer_id'], limit['name'], limit['reason'], limit['detail_text']) == (
            app.client_id,
            'Review bot',
            'org_limit',
            None,
        )
        assert (limit['position'], limit['limit'], limit['running'], limit['blocked_by']) == (1, 2, 2, ['org_limit'])

    async def test_a_super_admin_also_sees_the_nodes_words(self, client, acme, gateway):
        await make_super_admin(acme.admin_id)
        await report(
            client,
            gateway,
            snapshot(waiting=[waiter(acme, 'sp_1', kind='space', reason='memory', blocked_by=[], detail=MEMORY)]),
        )
        [memory] = (await _live(client, acme, acme.admin)).json()['waiting']
        assert memory['detail'] == {**MEMORY, 'bound': None}
        assert memory['detail_text'] == 'The servers have no room for a workspace of this size right now.'

    async def test_a_reason_igni_does_not_know_yet_is_shown_as_sent(self, client, acme, gateway):
        await report(client, gateway, snapshot(waiting=[waiter(acme, 'a1', reason='licence_limit', **{'class': 'x'})]))
        [shown] = (await _live(client, acme, acme.admin)).json()['waiting']
        assert (shown['reason'], shown['class'], shown['detail_text']) == ('licence_limit', 'x', None)

    async def test_an_older_fleets_snapshot_lists_no_one_and_enforces_nothing(self, client, acme, gateway):
        old = {'taken_at': datetime.now(timezone.utc).isoformat(), 'interval_s': 5, 'vms': [], 'nodes': []}
        await report(client, gateway, old)
        live = (await _live(client, acme, acme.admin)).json()
        assert (live['waiting'], live['summary']['waiting'], live['capacity_enforced']) == ([], 0, False)


class TestTheServersOrganisationsList:
    async def test_it_counts_each_organisations_waiters_from_a_fresh_snapshot(self, client, acme, gateway):
        await make_super_admin(acme.admin_id)
        other = await CloudOrg(client, slug='other').create()
        listed = (await client.get('/portal/deployment/organizations', headers=acme.admin)).json()
        assert {org['slug']: org['waiting'] for org in listed} == {'acme': None, 'other': None}
        await report(client, gateway, snapshot(waiting=[waiter(acme, 'a1'), waiter(acme, 'a2', position=2)]))
        listed = (await client.get('/portal/deployment/organizations', headers=acme.admin)).json()
        assert {org['id']: org['waiting'] for org in listed} == {acme.org_id: 2, other.org_id: 0}


class TestAQueueTimeout:
    def _path(self, org_id: str, kind: str = 'app', producer_id: str = 'app_7') -> str:
        return f'/platform/orgs/{org_id}/producers/{kind}/{producer_id}/queue-timeouts'

    def _body(self, event_id: str = 'qt_1', **more: object) -> dict[str, object]:
        return {
            'event_id': event_id,
            'at': '2026-12-07T10:15:00Z',
            'class': 'live',
            'reason': 'memory',
            'waited_s': 900,
            'position': 2,
            **more,
        }

    async def test_it_is_one_system_record_on_the_producers_vm(self, client, acme, gateway):
        user_id, _ = await acme.person('ann@acme.com')
        response = await client.post(self._path(acme.org_id, 'person', user_id), json=self._body(), headers=gateway)
        assert (response.status_code, response.json()) == (202, {'event_id': 'qt_1', 'recorded': True})
        [row] = audit_rows(route='producer-vm/queue-timeout')
        assert (row['method'], row['status_code'], row['org_id']) == ('SYSTEM', 202, acme.org_id)
        assert (row['target_type'], row['target_id']) == ('person_vm', user_id)
        assert row['detail'] == {
            'event_id': 'qt_1',
            'reason': 'memory',
            'class': 'live',
            'waited_s': 900,
            'position': 2,
        }

    async def test_a_retried_report_is_recorded_once(self, client, acme, gateway):
        for recorded in (True, False):
            response = await client.post(self._path(acme.org_id), json=self._body(), headers=gateway)
            assert (response.status_code, response.json()['recorded']) == (202, recorded)
        assert len(audit_rows(route='producer-vm/queue-timeout')) == 1

    async def test_an_unknown_reason_and_class_are_kept(self, client, acme, gateway):
        body = self._body(reason='licence_limit', **{'class': 'urgent', 'spare': True})
        assert (await client.post(self._path(acme.org_id), json=body, headers=gateway)).status_code == 202
        [row] = audit_rows(route='producer-vm/queue-timeout')
        assert (row['detail']['reason'], row['detail']['class']) == ('licence_limit', 'urgent')

    async def test_an_unknown_organisation_is_404_and_only_the_gateway_reports(self, client, acme, gateway):
        assert (await client.post(self._path('nope'), json=self._body(), headers=gateway)).status_code == 404
        assert (await client.post(self._path(acme.org_id), json=self._body(), headers=acme.admin)).status_code == 401
        assert (
            await client.post(self._path(acme.org_id, 'robot'), json=self._body(), headers=gateway)
        ).status_code == 422
        assert audit_rows(route='producer-vm/queue-timeout') == []


class TestTheQueueMeters:
    def test_each_snapshot_records_who_waits_and_the_longest_wait(self):
        reader = InMemoryMetricReader()
        meters = IgniMeters()
        meters.bind(MeterProvider(metric_readers=[reader]).get_meter('test'))
        taken = datetime(2026, 12, 7, 10, 0, tzinfo=timezone.utc)

        def waits(org: str, reason: str, minutes: int) -> LiveWaiter:
            return LiveWaiter(
                org_id=org,
                kind='app',
                producer_id=f'{org}-{reason}-{minutes}',
                wake_class='live',
                reason=reason,
                position=1,
                since=taken - timedelta(minutes=minutes),
            )

        try:
            meters.cloud_snapshot(
                CloudLiveReport(
                    taken_at=taken,
                    interval_s=5,
                    waiting=[waits('o1', 'org_limit', 3), waits('o1', 'org_limit', 7), waits('o2', 'memory', 1)],
                ),
                fresh_for=timedelta(days=1),
            )
            points = {
                (metric.name, point.attributes['igni.org.id'], point.attributes['igni.queue.reason']): point.value
                for resource in reader.get_metrics_data().resource_metrics
                for scope in resource.scope_metrics
                for metric in scope.metrics
                if metric.name.startswith('igni.cloud.queue.')
                for point in metric.data.data_points
            }
        finally:
            meters.unbind()
        assert points == {
            ('igni.cloud.queue.waiting', 'o1', 'org_limit'): 2,
            ('igni.cloud.queue.waiting', 'o2', 'memory'): 1,
            ('igni.cloud.queue.oldest', 'o1', 'org_limit'): 420.0,
            ('igni.cloud.queue.oldest', 'o2', 'memory'): 60.0,
        }
