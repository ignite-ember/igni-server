"""The live cloud view: the gateway's snapshot of the awake VMs, laid over every producer igni server knows.

Each active person and app of the organisation is one entry, awake or
asleep, in an order that never depends on state; the snapshot only says
which are awake and what each uses. An organisation's admins see their own;
a super admin any, and the nodes too. A snapshot older than three of its
intervals is stale; none at all is stale and empty of live use.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
import redis.asyncio as aioredis

from app.config import settings
from app.db.redis.cloud_live import _KEY
from app.db.sql.awake_time import AwakeTimeDB
from app.db.sql.models.producer_feed import ProducerFeedEntry
from tests.cloud_world import CloudOrg, make_super_admin, platform, shared_plane, token_for
from tests.registered_service import RegisteredService

_REPORT = '/platform/cloud-live'


@pytest.fixture(autouse=True)
async def _no_snapshot():
    """Each test starts, and leaves, with no snapshot held."""
    client = aioredis.from_url(settings.redis_url)
    await client.delete(_KEY)
    yield
    await client.delete(_KEY)
    await client.aclose()


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def gateway(client) -> dict[str, str]:
    return await platform(client)


async def _producer(org: CloudOrg, kind: str, producer_id: str, *, active: bool = True, removed: bool = False) -> None:
    async with shared_plane() as session:
        session.add(
            ProducerFeedEntry(
                org_id=org.org_id,
                producer_kind=kind,
                producer_id=producer_id,
                incarnation=f'{producer_id}-1',
                active=active,
                removed=removed,
                profile_version='v1',
                packages_version='p1',
                vm_profile={'profile_id': 'std', 'profile_name': 'Standard', 'memory_mib': 4096},
                volume_gib=20,
            )
        )
        await session.commit()


def _vm(org: CloudOrg, producer_id: str, state: str = 'working', **more: object) -> dict[str, object]:
    return {'org_id': org.org_id, 'kind': 'person', 'producer_id': producer_id, 'state': state, **more}


def _snapshot(vms: list[dict[str, object]], *, ago: float = 0, interval: int = 5, nodes=None) -> dict[str, object]:
    taken = datetime.now(timezone.utc) - timedelta(seconds=ago)
    return {'taken_at': taken.isoformat(), 'interval_s': interval, 'vms': vms, 'nodes': nodes or []}


def _live(client, org: CloudOrg, headers=None):
    return client.get(f'/portal/orgs/{org.org_id}/cloud-live', headers=headers or org.admin)


async def _people(client, org: CloudOrg) -> tuple[str, str, str]:
    """Three people with cloud workspaces: Zoe, Ada and Max, by user id."""
    ids = []
    for email in ('zoe@acme.com', 'ada@acme.com', 'max@acme.com'):
        user_id, _ = await org.person(email, full_name=email.split('@')[0].title())
        await _producer(org, 'person', user_id)
        ids.append(user_id)
    return ids[0], ids[1], ids[2]


async def test_every_producer_is_listed_asleep_or_awake_in_a_stable_order(client, acme, gateway) -> None:
    zoe, ada, max_ = await _people(client, acme)
    bot = RegisteredService(kind='app', name='Review bot', org_id=acme.org_id)
    await bot.approve()
    await _producer(acme, 'app', bot.client_id)
    await _producer(acme, 'person', 'left', active=False)
    await _producer(acme, 'person', 'erased', removed=True)

    before = (await _live(client, acme)).json()
    await client.put(
        _REPORT,
        json=_snapshot([_vm(acme, max_, cpu_pct=42.5, memory_used_mib=1500, node_id='n1'), _vm(acme, zoe, 'idle')]),
        headers=gateway,
    )
    after = (await _live(client, acme)).json()

    order = [p['producer_id'] for p in before['producers']]
    assert order == [ada, max_, zoe, bot.client_id]
    assert [p['producer_id'] for p in after['producers']] == order
    assert [p['state'] for p in before['producers']] == ['asleep'] * 4
    assert [p['state'] for p in after['producers']] == ['asleep', 'working', 'idle', 'asleep']
    working = after['producers'][1]
    assert (working['cpu_pct'], working['memory_used_mib'], working['node_id']) == (42.5, 1500, 'n1')
    assert (working['profile'], working['memory_ceiling_mib'], working['user_id']) == ('Standard', 4096, max_)
    assert after['producers'][3]['kind'] == 'app'
    assert after['producers'][3]['name'] == 'Review bot'
    assert after['producers'][3]['user_id'] is None
    assert after['summary'] == {
        'awake': 2,
        'producers_total': 4,
        'memory_used_mib': 1500,
        'memory_capacity_mib': None,
        'awake_seconds_today': 0,
        'waiting': 0,
    }
    assert after['stale'] is False


async def test_with_no_snapshot_everything_is_asleep_and_stale(client, acme) -> None:
    await _people(client, acme)

    body = (await _live(client, acme)).json()

    assert (body['reported_at'], body['stale'], body['interval_s']) == (None, True, 5)
    assert body['summary']['awake'] == 0
    assert body['summary']['producers_total'] == 3
    assert body['nodes'] == []


async def test_a_snapshot_older_than_three_intervals_is_stale(client, acme, gateway) -> None:
    await client.put(_REPORT, json=_snapshot([], ago=16, interval=5), headers=gateway)
    stale = (await _live(client, acme)).json()
    await client.put(_REPORT, json=_snapshot([], ago=14, interval=5), headers=gateway)
    fresh = (await _live(client, acme)).json()

    assert (stale['stale'], fresh['stale']) == (True, False)
    assert fresh['reported_at'] is not None


async def test_a_newer_snapshot_replaces_and_an_older_one_is_ignored(client, acme, gateway) -> None:
    _, ada, max_ = await _people(client, acme)
    newer = _snapshot([_vm(acme, ada)], ago=1)
    older = _snapshot([_vm(acme, max_)], ago=3)

    first = (await client.put(_REPORT, json=newer, headers=gateway)).json()
    late = (await client.put(_REPORT, json=older, headers=gateway)).json()
    again = (await client.put(_REPORT, json=newer, headers=gateway)).json()
    body = (await _live(client, acme)).json()

    assert (first['recorded'], late['recorded'], again['recorded']) == (True, False, False)
    assert [p['producer_id'] for p in body['producers'] if p['state'] != 'asleep'] == [ada]


async def test_a_vm_asleep_in_the_next_snapshot_goes_dark(client, acme, gateway) -> None:
    _, ada, _ = await _people(client, acme)

    await client.put(_REPORT, json=_snapshot([_vm(acme, ada)], ago=2), headers=gateway)
    await client.put(_REPORT, json=_snapshot([], ago=0), headers=gateway)

    assert (await _live(client, acme)).json()['summary']['awake'] == 0


async def test_another_organisations_vms_are_not_shown(client, acme, gateway) -> None:
    globex = await CloudOrg(client, slug='globex').create()
    await _producer(globex, 'person', 'eve')

    await client.put(_REPORT, json=_snapshot([_vm(globex, 'eve', memory_used_mib=900)]), headers=gateway)
    body = (await _live(client, acme)).json()

    assert body['producers'] == []
    assert body['summary']['memory_used_mib'] == 0


async def test_an_awake_space_and_an_awake_vm_the_feed_dropped_are_still_shown(client, acme, gateway) -> None:
    await client.put(
        _REPORT,
        json=_snapshot([{**_vm(acme, 'sp-1'), 'kind': 'space'}, _vm(acme, 'ghost', 'waking')]),
        headers=gateway,
    )

    body = (await _live(client, acme)).json()

    assert [(p['kind'], p['producer_id'], p['state']) for p in body['producers']] == [
        ('person', 'ghost', 'waking'),
        ('space', 'sp-1', 'working'),
    ]


async def test_todays_awake_time_is_in_the_summary(client, acme) -> None:
    now = datetime.now(timezone.utc)
    start = now.replace(second=0, microsecond=0) - timedelta(minutes=1)
    start = max(start, datetime.combine(now.date(), datetime.min.time(), timezone.utc))
    await AwakeTimeDB().record(
        client_id='gw', start=start, end=start + timedelta(seconds=30), seconds=[(acme.org_id, 77)]
    )

    assert (await _live(client, acme)).json()['summary']['awake_seconds_today'] == 77


class TestTraffic:
    async def test_an_awake_vm_shows_its_traffic_and_the_figures_name_it(self, client, acme, gateway) -> None:
        zoe, ada, _ = await _people(client, acme)
        rates = {
            'network_in_bytes_per_s': 2500.0,
            'network_out_bytes_per_s': 125000.0,
            'disk_read_bytes_per_s': 8192.0,
            'disk_write_bytes_per_s': 0.0,
        }
        vms = [_vm(acme, ada, **rates), _vm(acme, zoe, 'paused', **rates)]
        await client.put(_REPORT, json=_snapshot(vms), headers=gateway)

        body = (await _live(client, acme)).json()

        shown = {p['producer_id']: p for p in body['producers']}
        assert {key: shown[ada][key] for key in rates} == rates
        # Paused is asleep: no traffic shown, as no CPU or memory is.
        assert {key: shown[zoe][key] for key in rates} == dict.fromkeys(rates)
        assert body['figures'] == ['cpu', 'memory', 'network', 'disk']

    async def test_a_snapshot_from_an_older_fleet_has_no_traffic_and_the_figures_say_so(
        self, client, acme, gateway
    ) -> None:
        _, ada, _ = await _people(client, acme)
        await client.put(_REPORT, json=_snapshot([_vm(acme, ada, cpu_pct=10.0)]), headers=gateway)

        body = (await _live(client, acme)).json()

        assert body['figures'] == ['cpu', 'memory']
        assert next(p for p in body['producers'] if p['producer_id'] == ada)['network_in_bytes_per_s'] is None

    async def test_a_snapshot_from_a_newer_fleet_with_figures_igni_does_not_know_yet_is_taken(
        self, client, acme, gateway
    ) -> None:
        # What let traffic arrive before igni server read it: a field igni server does not know is ignored.
        _, ada, _ = await _people(client, acme)
        vms = [_vm(acme, ada, cpu_pct=10.0, gpu_pct=55.0)]
        nodes = [{'node_id': 'n1', 'vms': 1, 'memory_used_mib': 1, 'gpus': 2}]

        response = await client.put(_REPORT, json=_snapshot(vms, nodes=nodes), headers=gateway)

        assert (response.status_code, response.json()['recorded']) == (200, True)

    async def test_a_super_admin_sees_each_nodes_cpu_and_cpus(self, client, acme, gateway) -> None:
        await make_super_admin(acme.admin_id)
        nodes = [{'node_id': 'n1', 'vms': 0, 'memory_used_mib': 0, 'cpu_pct': 350.0, 'cpus': 16}]
        await client.put(_REPORT, json=_snapshot([], nodes=nodes), headers=gateway)

        body = (await _live(client, acme)).json()

        assert (body['nodes'][0]['cpu_pct'], body['nodes'][0]['cpus']) == (350.0, 16)
        assert body['figures'] == ['cpu', 'memory', 'network', 'disk']


_GIB = 1 << 30
_VOLUME = {
    'disk': 'volume',
    'size_bytes': 10 * _GIB,
    'used_bytes': 3 * _GIB,
    'allocated_bytes': 4 * _GIB,
    'shared': False,
}
_IMAGE = {'disk': 'image', 'size_bytes': _GIB, 'used_bytes': _GIB, 'allocated_bytes': _GIB, 'shared': True}
_DATA = {'disk': 'data', 'size_bytes': 500 * _GIB, 'used_bytes': 120 * _GIB, 'available_bytes': 300 * _GIB}


class TestDiskSpace:
    async def test_each_workspace_shows_its_disks_paused_too_and_the_figures_name_them(
        self, client, acme, gateway
    ) -> None:
        zoe, ada, max_ = await _people(client, acme)
        vms = [_vm(acme, ada, disks=[_VOLUME, _IMAGE]), _vm(acme, zoe, 'paused', disks=[_VOLUME])]
        await client.put(_REPORT, json=_snapshot(vms), headers=gateway)

        body = (await _live(client, acme)).json()

        shown = {p['producer_id']: p for p in body['producers']}
        assert shown[ada]['disks'] == [_VOLUME, _IMAGE]
        # Paused is asleep, but its disks are as they were: still shown.
        assert shown[zoe]['disks'] == [_VOLUME]
        # Asleep on disk: not on a node, nothing measured.
        assert shown[max_]['disks'] is None
        assert body['figures'] == ['cpu', 'memory', 'disk_space']

    async def test_a_disk_a_newer_fleet_names_is_taken_and_a_figure_it_could_not_measure_is_null(
        self, client, acme, gateway
    ) -> None:
        _, ada, _ = await _people(client, acme)
        disks = [{'disk': 'scratch', 'size_bytes': 5}, {'disk': 'volume', 'size_bytes': _GIB, 'used_bytes': None}]
        await client.put(_REPORT, json=_snapshot([_vm(acme, ada, disks=disks)]), headers=gateway)

        shown = next(p for p in (await _live(client, acme)).json()['producers'] if p['producer_id'] == ada)

        assert [(d['disk'], d['size_bytes'], d['used_bytes'], d['shared']) for d in shown['disks']] == [
            ('scratch', 5, None, False),
            ('volume', _GIB, None, False),
        ]

    async def test_a_snapshot_from_an_older_fleet_has_no_disks_and_the_figures_say_so(
        self, client, acme, gateway
    ) -> None:
        _, ada, _ = await _people(client, acme)
        nodes = [{'node_id': 'n1', 'vms': 1, 'memory_used_mib': 1, 'cpu_pct': 10.0, 'cpus': 4}]
        await client.put(_REPORT, json=_snapshot([_vm(acme, ada)], nodes=nodes), headers=gateway)

        body = (await _live(client, acme)).json()

        assert 'disk_space' not in body['figures']
        assert next(p for p in body['producers'] if p['producer_id'] == ada)['disks'] is None

    async def test_an_organisation_with_nothing_awake_learns_its_fleet_measures_disks_from_the_nodes(
        self, client, acme, gateway
    ) -> None:
        nodes = [{'node_id': 'n1', 'vms': 0, 'memory_used_mib': 0, 'disks': [_DATA]}]
        await client.put(_REPORT, json=_snapshot([], nodes=nodes), headers=gateway)

        body = (await _live(client, acme)).json()

        # An organisation's admin sees no nodes, yet knows the disks will be shown once a workspace wakes.
        assert (body['nodes'], 'disk_space' in body['figures']) == ([], True)

    async def test_a_super_admin_sees_each_nodes_filesystems(self, client, acme, gateway) -> None:
        await make_super_admin(acme.admin_id)
        nodes = [{'node_id': 'n1', 'vms': 0, 'memory_used_mib': 0, 'disks': [_DATA]}]
        await client.put(_REPORT, json=_snapshot([], nodes=nodes), headers=gateway)

        body = (await _live(client, acme)).json()

        assert body['nodes'][0]['disks'] == [_DATA]

    @pytest.mark.parametrize(
        'disk',
        [
            {'disk': '', 'size_bytes': 1},
            {'disk': 'x' * 33},
            {'disk': 'volume', 'used_bytes': -1},
            {'size_bytes': 1},
        ],
    )
    async def test_a_disk_that_is_not_one_refuses_the_snapshot(self, client, acme, gateway, disk) -> None:
        _, ada, _ = await _people(client, acme)

        response = await client.put(_REPORT, json=_snapshot([_vm(acme, ada, disks=[disk])]), headers=gateway)

        assert response.status_code == 422


class TestNodePackageCache:
    _CACHE = {
        'configured': True,
        'enabled': True,
        'listening': True,
        'objects': 1200,
        'bytes': 32212254720,
        'max_objects': 2000,
        'max_bytes': 107374182400,
        'hits': 4800,
        'misses': 200,
        'last_error': None,
    }

    async def test_a_super_admin_sees_what_each_nodes_package_cache_holds(self, client, acme, gateway) -> None:
        await make_super_admin(acme.admin_id)
        nodes = [
            {'node_id': 'n1', 'vms': 0, 'memory_used_mib': 0, 'package_cache': self._CACHE},
            # what a newer Fleet adds to the report is ignored, as it is anywhere else
            {'node_id': 'n2', 'vms': 0, 'memory_used_mib': 0, 'package_cache': {**self._CACHE, 'evictions': 3}},
        ]
        await client.put(_REPORT, json=_snapshot([], nodes=nodes), headers=gateway)

        body = (await _live(client, acme)).json()

        assert body['nodes'][0]['package_cache'] == self._CACHE
        assert body['nodes'][1]['package_cache'] == self._CACHE

    async def test_a_node_from_before_the_cache_has_none(self, client, acme, gateway) -> None:
        await make_super_admin(acme.admin_id)
        nodes = [
            {'node_id': 'n1', 'vms': 0, 'memory_used_mib': 0},
            {'node_id': 'n2', 'vms': 0, 'memory_used_mib': 0, 'package_cache': None},
        ]
        await client.put(_REPORT, json=_snapshot([], nodes=nodes), headers=gateway)

        body = (await _live(client, acme)).json()

        assert [n['package_cache'] for n in body['nodes']] == [None, None]

    async def test_a_cache_report_missing_a_field_is_taken_and_a_long_error_is_kept_whole(
        self, client, acme, gateway
    ) -> None:
        # A report missing a field must never refuse the whole snapshot; a verbose error is shown as it was said.
        await make_super_admin(acme.admin_id)
        error = 'the object store refused the token: ' + 'x' * 5000
        nodes = [{'node_id': 'n1', 'vms': 0, 'memory_used_mib': 0, 'package_cache': {'last_error': error}}]
        response = await client.put(_REPORT, json=_snapshot([], nodes=nodes), headers=gateway)

        body = (await _live(client, acme)).json()

        assert (response.status_code, response.json()['recorded']) == (200, True)
        assert body['nodes'][0]['package_cache'] == {
            'configured': False,
            'enabled': False,
            'listening': False,
            'objects': 0,
            'bytes': 0,
            'max_objects': 0,
            'max_bytes': 0,
            'hits': 0,
            'misses': 0,
            'last_error': error,
        }

    @pytest.mark.parametrize(
        'cache',
        [
            {'bytes': -1},
            {'objects': 'lots'},
            {'last_error': 7},
            'cache',
            [1],
        ],
    )
    async def test_a_cache_report_that_is_not_one_refuses_the_snapshot(self, client, acme, gateway, cache) -> None:
        nodes = [{'node_id': 'n1', 'vms': 0, 'memory_used_mib': 0, 'package_cache': cache}]

        response = await client.put(_REPORT, json=_snapshot([], nodes=nodes), headers=gateway)

        assert response.status_code == 422


class TestWhoSeesIt:
    async def test_a_super_admin_sees_any_organisation_and_the_nodes(self, client, acme, gateway) -> None:
        globex = await CloudOrg(client, slug='globex').create()
        await make_super_admin(acme.admin_id)
        nodes = [
            {'node_id': 'n1', 'vms': 3, 'memory_used_mib': 6000, 'memory_capacity_mib': 16384},
            {'node_id': 'n2', 'vms': 0, 'memory_used_mib': 0, 'memory_capacity_mib': 16384},
        ]
        await client.put(_REPORT, json=_snapshot([], nodes=nodes), headers=gateway)

        body = (await _live(client, globex, headers=acme.admin)).json()

        assert [n['node_id'] for n in body['nodes']] == ['n1', 'n2']
        assert body['summary']['memory_capacity_mib'] == 32768

    async def test_an_organisations_admin_sees_no_nodes(self, client, acme, gateway) -> None:
        nodes = [{'node_id': 'n1', 'vms': 1, 'memory_used_mib': 10, 'memory_capacity_mib': 100}]
        await client.put(_REPORT, json=_snapshot([], nodes=nodes), headers=gateway)

        body = (await _live(client, acme)).json()

        assert (body['nodes'], body['summary']['memory_capacity_mib']) == ([], None)

    async def test_another_organisations_admin_and_a_member_are_refused(self, client, acme) -> None:
        globex = await CloudOrg(client, slug='globex').create()
        _, member = await acme.person('max@acme.com')

        assert (await _live(client, acme, headers=globex.admin)).status_code == 403
        assert (await _live(client, acme, headers=member)).status_code == 403
        assert (await client.get(f'/portal/orgs/{acme.org_id}/cloud-live')).status_code == 401

    async def test_only_a_platform_client_sends_a_snapshot(self, client, acme) -> None:
        module = RegisteredService(kind='service', name='CodeIndex')
        await module.approve(in_orgs=(acme.org_id,))
        service = await token_for(client, module, organisation=acme.org_id)

        assert (await client.put(_REPORT, json=_snapshot([]))).status_code == 401
        assert (await client.put(_REPORT, json=_snapshot([]), headers=service)).status_code == 401
        assert (await client.put(_REPORT, json=_snapshot([]), headers=acme.admin)).status_code == 401


@pytest.mark.parametrize(
    'bad',
    [
        {'interval_s': 0},
        {'interval_s': 301},
        {'vms': [{'org_id': 'o', 'kind': 'person', 'producer_id': 'p', 'state': 'asleep'}]},
    ],
)
async def test_a_snapshot_that_is_not_one_is_refused(client, gateway, bad) -> None:
    assert (await client.put(_REPORT, json={**_snapshot([]), **bad}, headers=gateway)).status_code == 422
