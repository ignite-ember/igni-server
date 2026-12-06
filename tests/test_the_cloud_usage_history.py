"""The cloud's usage history: one live snapshot a minute kept, summed into minute and fifteen-minute points.

An organisation's admins read their own VMs per step of a bounded range;
a super admin reads the nodes too, as in the live view. A step's figure is
the VM's average over it, the minutes it was asleep counting as nothing,
beside the peak. A VM's network and disk traffic and a node's CPU are kept
the same way from a Fleet that reports them, and are null from one that
does not. The retention round deletes minute points after
`CLOUD_USAGE_FINE_HOURS` and the rest after `CLOUD_USAGE_RETENTION_DAYS`.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
import redis.asyncio as aioredis
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from app.api.base_v1.schema.cloud_live import CloudLiveReport, LiveNode, LiveVm, SnapshotReplaced
from app.config import settings
from app.db.redis.cloud_live import _KEY
from app.db.sql.cloud_usage import CloudUsageDB
from app.db.sql.models.producer_feed import ProducerFeedEntry
from app.db.sql.subject_access_created import CreatedThingsDB
from app.services.cloud.cloud_live import CloudLive
from app.services.cloud.cloud_usage import CloudUsage
from app.services.retention import Retention
from tests.cloud_world import CloudOrg, make_super_admin, platform, shared_plane

_REPORT = '/platform/cloud-live'
_RATES = ('network_in_bytes_per_s', 'network_out_bytes_per_s', 'disk_read_bytes_per_s', 'disk_write_bytes_per_s')
#: What a VM's point says of its traffic when Fleet did not report any.
_NO_TRAFFIC = {key: None for rate in _RATES for key in (rate, f'{rate}_peak')}
#: What a node's point says of its CPU when Fleet did not report it.
_NO_NODE_CPU = {'cpu_pct': None, 'cpu_pct_peak': None, 'cpus': None}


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


def _quarter_ago(quarters: int = 2) -> datetime:
    """The start of a fifteen-minute period `quarters` periods before the current one."""
    now = datetime.now(timezone.utc)
    start = now.replace(minute=now.minute - now.minute % 15, second=0, microsecond=0)
    return start - timedelta(minutes=15 * quarters)


def _vm(org: CloudOrg, producer_id: str, **more: object) -> dict[str, object]:
    return {'org_id': org.org_id, 'kind': 'person', 'producer_id': producer_id, 'state': 'running', **more}


def _snapshot(taken: datetime, vms: list[dict[str, object]], nodes=None) -> dict[str, object]:
    return {'taken_at': taken.isoformat(), 'interval_s': 5, 'vms': vms, 'nodes': nodes or []}


def _usage(client, org: CloudOrg, start: datetime, end: datetime, step: int | None = None, headers=None):
    params: dict[str, str | int] = {'from': start.isoformat(), 'to': end.isoformat()}
    if step is not None:
        params['step'] = step
    return client.get(f'/portal/orgs/{org.org_id}/cloud-usage', params=params, headers=headers or org.admin)


async def _rows(resolution: int) -> list[tuple[str, datetime]]:
    async with shared_plane() as session:
        result = await session.execute(
            text('SELECT producer_id, bucket_start FROM cloud_vm_usage WHERE resolution_s = :r ORDER BY bucket_start'),
            {'r': resolution},
        )
        return [(row[0], row[1]) for row in result]


async def test_the_first_snapshot_of_each_minute_is_kept_and_the_rest_are_not(client, acme, gateway) -> None:
    start = _quarter_ago()
    for second, memory in ((0, 1000), (20, 9000), (40, 9000)):
        taken = start + timedelta(seconds=second)
        await client.put(_REPORT, json=_snapshot(taken, [_vm(acme, 'ada', memory_used_mib=memory)]), headers=gateway)
    await client.put(
        _REPORT,
        json=_snapshot(start + timedelta(minutes=1, seconds=2), [_vm(acme, 'ada', memory_used_mib=3000)]),
        headers=gateway,
    )

    body = (await _usage(client, acme, start, start + timedelta(minutes=2), step=60)).json()

    assert [p['memory_mib'] for p in body['vms'][0]['points']] == [1000.0, 3000.0]
    assert body['times'] == [
        start.isoformat().replace('+00:00', 'Z'),
        (start + timedelta(minutes=1)).isoformat().replace('+00:00', 'Z'),
    ]
    assert (body['step_s'], body['resolution_s'], body['figures']) == (60, 60, ['cpu', 'memory'])


async def test_a_fifteen_minute_point_averages_over_every_minute_asleep_ones_as_nothing(client, acme, gateway) -> None:
    user_id, _ = await acme.person('ada@acme.com', full_name='Ada')
    start = _quarter_ago()
    for minute in range(15):
        vms = [_vm(acme, user_id, memory_used_mib=1500, cpu_pct=60.0, node_id='n1')] if minute == 0 else []
        nodes = [
            {'node_id': 'n1', 'vms': 1 if minute == 0 else 0, 'memory_used_mib': 3000, 'memory_capacity_mib': 16384}
        ]
        await client.put(_REPORT, json=_snapshot(start + timedelta(minutes=minute), vms, nodes), headers=gateway)

    body = (await _usage(client, acme, start, start + timedelta(minutes=15), step=900)).json()

    assert body['resolution_s'] == 900
    assert body['vms'] == [
        {
            'org_id': acme.org_id,
            'kind': 'person',
            'producer_id': user_id,
            'name': user_id,
            'points': [
                {
                    'at': start.isoformat().replace('+00:00', 'Z'),
                    'cpu_pct': 4.0,
                    'cpu_pct_peak': 60.0,
                    'memory_mib': 100.0,
                    'memory_mib_peak': 1500,
                    'node_id': 'n1',
                    **_NO_TRAFFIC,
                }
            ],
        }
    ]
    assert body['nodes'] == []


async def test_a_series_is_named_like_the_live_view_and_sorted_by_kind_then_name(client, acme, gateway) -> None:
    ada, _ = await acme.person('ada@acme.com', full_name='Ada')
    zoe, _ = await acme.person('zoe@acme.com', full_name='Zoe')
    async with shared_plane() as session:
        for producer_id in (ada, zoe):
            session.add(
                ProducerFeedEntry(
                    org_id=acme.org_id,
                    producer_kind='person',
                    producer_id=producer_id,
                    incarnation=f'{producer_id}-1',
                    active=True,
                    removed=False,
                    profile_version='v1',
                    packages_version='p1',
                    vm_profile={'profile_id': 'std', 'profile_name': 'Standard', 'memory_mib': 4096},
                    volume_gib=20,
                )
            )
        await session.commit()
    start = _quarter_ago()
    vms = [{**_vm(acme, 'sp-1'), 'kind': 'space'}, _vm(acme, zoe), _vm(acme, ada)]
    await client.put(_REPORT, json=_snapshot(start, vms), headers=gateway)

    body = (await _usage(client, acme, start, start + timedelta(minutes=1), step=60)).json()

    assert [(s['kind'], s['name']) for s in body['vms']] == [('person', 'Ada'), ('person', 'Zoe'), ('space', 'sp-1')]


class TestTraffic:
    async def test_a_vms_traffic_averages_over_every_minute_and_peaks_and_figures_name_it(
        self, client, acme, gateway
    ) -> None:
        start = _quarter_ago()
        rates = [
            {'network_in_bytes_per_s': 3000.0, 'network_out_bytes_per_s': 600.0,
             'disk_read_bytes_per_s': 1500.0, 'disk_write_bytes_per_s': 0.0},
            {'network_in_bytes_per_s': 1500.0, 'network_out_bytes_per_s': 900.0,
             'disk_read_bytes_per_s': 0.0, 'disk_write_bytes_per_s': 300.0},
        ]  # fmt: skip
        for minute in range(15):
            vms = [_vm(acme, 'ada', memory_used_mib=100, **rates[minute])] if minute < 2 else []
            await client.put(_REPORT, json=_snapshot(start + timedelta(minutes=minute), vms), headers=gateway)

        body = (await _usage(client, acme, start, start + timedelta(minutes=15), step=900)).json()

        (point,) = body['vms'][0]['points']
        # Two awake minutes of fifteen: their sum over fifteen, asleep minutes counting as nothing.
        assert {key: point[key] for key in _NO_TRAFFIC} == {
            'network_in_bytes_per_s': 300.0,
            'network_in_bytes_per_s_peak': 3000.0,
            'network_out_bytes_per_s': 100.0,
            'network_out_bytes_per_s_peak': 900.0,
            'disk_read_bytes_per_s': 100.0,
            'disk_read_bytes_per_s_peak': 1500.0,
            'disk_write_bytes_per_s': 20.0,
            'disk_write_bytes_per_s_peak': 300.0,
        }
        assert body['figures'] == ['cpu', 'memory', 'network', 'disk']

    async def test_an_older_fleet_reports_no_traffic_and_the_figures_say_so(self, client, acme, gateway) -> None:
        start = _quarter_ago()
        await client.put(_REPORT, json=_snapshot(start, [_vm(acme, 'ada', memory_used_mib=100)]), headers=gateway)

        body = (await _usage(client, acme, start, start + timedelta(minutes=1), step=60)).json()

        assert body['figures'] == ['cpu', 'memory']
        assert {key: body['vms'][0]['points'][0][key] for key in _NO_TRAFFIC} == _NO_TRAFFIC

    async def test_a_minute_from_an_older_fleet_counts_as_nothing_beside_one_that_reports(
        self, client, acme, gateway
    ) -> None:
        # Fleet upgraded mid-period: the minute before reported no traffic, the one after did.
        start = _quarter_ago()
        await client.put(_REPORT, json=_snapshot(start, [_vm(acme, 'ada')]), headers=gateway)
        await client.put(
            _REPORT,
            json=_snapshot(start + timedelta(minutes=1), [_vm(acme, 'ada', network_in_bytes_per_s=900.0)]),
            headers=gateway,
        )

        body = (await _usage(client, acme, start, start + timedelta(minutes=15), step=900)).json()

        (point,) = body['vms'][0]['points']
        assert (point['network_in_bytes_per_s'], point['network_in_bytes_per_s_peak']) == (450.0, 900.0)
        assert point['disk_read_bytes_per_s'] is None
        assert body['figures'] == ['cpu', 'memory', 'network']

    async def test_a_super_admin_reads_each_nodes_cpu_against_its_cpus(self, client, acme, gateway) -> None:
        await make_super_admin(acme.admin_id)
        start = _quarter_ago()
        for minute, cpu in ((0, 400.0), (1, 800.0), (2, None)):
            node = {'node_id': 'n1', 'vms': 0, 'memory_used_mib': 1, 'memory_capacity_mib': 16384, 'cpus': 16}
            if cpu is not None:
                node['cpu_pct'] = cpu
            await client.put(_REPORT, json=_snapshot(start + timedelta(minutes=minute), [], [node]), headers=gateway)

        fine = (await _usage(client, acme, start, start + timedelta(minutes=3), step=60)).json()
        coarse = (await _usage(client, acme, start, start + timedelta(minutes=15), step=900)).json()

        cpu = [(p['cpu_pct'], p['cpu_pct_peak'], p['cpus']) for p in fine['nodes'][0]['points']]
        assert cpu == [(400.0, 400.0, 16), (800.0, 800.0, 16), (None, None, 16)]
        assert [(p['cpu_pct'], p['cpu_pct_peak']) for p in coarse['nodes'][0]['points']] == [(400.0, 800.0)]
        # No VM of the organisation in the range, but the Fleet that sends the node's CPU sends traffic too.
        assert fine['figures'] == ['cpu', 'memory', 'network', 'disk']

    async def test_an_admin_never_reads_the_nodes_cpu_or_learns_of_it(self, client, acme, gateway) -> None:
        start = _quarter_ago()
        nodes = [{'node_id': 'n1', 'vms': 0, 'memory_used_mib': 1, 'cpu_pct': 100.0, 'cpus': 8}]
        await client.put(_REPORT, json=_snapshot(start, [_vm(acme, 'ada')], nodes), headers=gateway)

        body = (await _usage(client, acme, start, start + timedelta(minutes=1), step=60)).json()

        assert (body['nodes'], body['figures']) == ([], ['cpu', 'memory'])

    @pytest.mark.parametrize(
        'bad', [{'network_in_bytes_per_s': -1.0}, {'disk_write_bytes_per_s': 'fast'}]
    )
    async def test_a_rate_that_is_not_one_is_refused(self, client, acme, gateway, bad) -> None:
        response = await client.put(_REPORT, json=_snapshot(_quarter_ago(), [_vm(acme, 'ada', **bad)]), headers=gateway)

        assert response.status_code == 422


class TestWhoSeesWhat:
    async def test_an_organisations_admin_sees_only_its_own_vms_and_no_nodes(self, client, acme, gateway) -> None:
        globex = await CloudOrg(client, slug='globex').create()
        start = _quarter_ago()
        nodes = [{'node_id': 'n1', 'vms': 2, 'memory_used_mib': 3000, 'memory_capacity_mib': 16384}]
        vms = [_vm(acme, 'ada', memory_used_mib=1000), _vm(globex, 'eve', memory_used_mib=2000)]
        await client.put(_REPORT, json=_snapshot(start, vms, nodes), headers=gateway)

        mine = (await _usage(client, acme, start, start + timedelta(minutes=1), step=60)).json()
        theirs = (await _usage(client, globex, start, start + timedelta(minutes=1), step=60)).json()

        assert [(s['org_id'], s['producer_id']) for s in mine['vms']] == [(acme.org_id, 'ada')]
        assert [(s['org_id'], s['producer_id']) for s in theirs['vms']] == [(globex.org_id, 'eve')]
        assert (mine['nodes'], theirs['nodes']) == ([], [])

    async def test_a_super_admin_sees_any_organisations_vms_and_every_node(self, client, acme, gateway) -> None:
        globex = await CloudOrg(client, slug='globex').create()
        await make_super_admin(acme.admin_id)
        start = _quarter_ago()
        nodes = [
            {'node_id': 'n2', 'vms': 0, 'memory_used_mib': 0, 'memory_capacity_mib': 8192},
            {'node_id': 'n1', 'vms': 1, 'memory_used_mib': 2000, 'memory_capacity_mib': 16384},
        ]
        await client.put(
            _REPORT, json=_snapshot(start, [_vm(globex, 'eve', memory_used_mib=2000)], nodes), headers=gateway
        )

        body = (await _usage(client, globex, start, start + timedelta(minutes=1), step=60, headers=acme.admin)).json()

        assert [s['producer_id'] for s in body['vms']] == ['eve']
        assert body['nodes'] == [
            {
                'node_id': 'n1',
                'points': [
                    {
                        'at': start.isoformat().replace('+00:00', 'Z'),
                        'vms': 1.0,
                        'memory_used_mib': 2000.0,
                        'memory_used_mib_peak': 2000,
                        'memory_capacity_mib': 16384,
                        **_NO_NODE_CPU,
                    }
                ],
            },
            {
                'node_id': 'n2',
                'points': [
                    {
                        'at': start.isoformat().replace('+00:00', 'Z'),
                        'vms': 0.0,
                        'memory_used_mib': 0.0,
                        'memory_used_mib_peak': 0,
                        'memory_capacity_mib': 8192,
                        **_NO_NODE_CPU,
                    }
                ],
            },
        ]

    async def test_another_organisations_admin_a_member_and_nobody_are_refused(self, client, acme) -> None:
        globex = await CloudOrg(client, slug='globex').create()
        _, member = await acme.person('max@acme.com')
        start = _quarter_ago()
        end = start + timedelta(hours=1)

        assert (await _usage(client, acme, start, end, headers=globex.admin)).status_code == 403
        assert (await _usage(client, acme, start, end, headers=member)).status_code == 403
        assert (await client.get(f'/portal/orgs/{acme.org_id}/cloud-usage')).status_code == 401

    async def test_a_vm_of_an_organisation_igni_does_not_know_is_not_kept(self, client, acme, gateway) -> None:
        start = _quarter_ago()
        vms = [_vm(acme, 'ada'), {'org_id': 'no-such-org', 'kind': 'person', 'producer_id': 'x', 'state': 'running'}]

        await client.put(_REPORT, json=_snapshot(start, vms), headers=gateway)

        assert [producer for producer, _ in await _rows(60)] == ['ada']


class TestTheRange:
    @pytest.mark.parametrize(
        ('hours_back', 'hours', 'step', 'detail'),
        [
            (2, -1, None, '`to` must be after `from`'),
            (24 * 31, 24 * 31, None, 'a range is at most 30 days, as long as the history is kept'),
            (2, 1, 120, '`step` is one of 60, 300, 900, 1800, 3600, 7200, 21600, 86400 seconds'),
            (30, 25, 60, 'at most 1440 points: ask for a longer step'),
            (60, 1, 60, 'points under 900 seconds are kept 48 hours: ask for a step of 900 or more'),
        ],
    )
    async def test_a_range_that_cannot_be_read_is_refused_and_says_why(
        self, client, acme, hours_back, hours, step, detail
    ) -> None:
        start = datetime.now(timezone.utc) - timedelta(hours=hours_back)

        response = await _usage(client, acme, start, start + timedelta(hours=hours), step=step)

        assert (response.status_code, response.json()['detail']) == (422, detail)

    @pytest.mark.parametrize(('hours', 'step'), [(1, 60), (6, 60), (24, 300), (24 * 7, 1800), (24 * 30, 7200)])
    async def test_with_no_step_one_is_chosen_for_at_most_360_points(self, client, acme, hours, step) -> None:
        end = datetime.now(timezone.utc)

        body = (await _usage(client, acme, end - timedelta(hours=hours), end)).json()

        assert body['step_s'] == step
        assert len(body['times']) <= 361

    async def test_with_nothing_asked_the_last_day_is_read(self, client, acme) -> None:
        body = (await client.get(f'/portal/orgs/{acme.org_id}/cloud-usage', headers=acme.admin)).json()

        span = datetime.fromisoformat(body['end']) - datetime.fromisoformat(body['start'])
        assert (body['step_s'], body['vms'], timedelta(hours=24) <= span < timedelta(hours=24, minutes=5)) == (
            300,
            [],
            True,
        )


class TestRetention:
    async def test_minute_points_go_after_their_hours_and_the_rest_after_their_days(self, acme) -> None:
        now = datetime.now(timezone.utc)
        db = CloudUsageDB()
        for age in (timedelta(hours=1), timedelta(days=3), timedelta(days=40)):
            vm = LiveVm(org_id=acme.org_id, kind='person', producer_id=f'age-{age.days}', state='running')
            node = LiveNode(node_id='n1', vms=1, memory_used_mib=1)
            await db.record(taken_at=now - age, vms=[vm], nodes=[node])

        removed = (await Retention(first_run_delay_seconds=0).run_once()).cloud_usage

        assert [producer for producer, _ in await _rows(60)] == ['age-0']
        assert [producer for producer, _ in await _rows(900)] == ['age-3', 'age-0']
        # Minute and fifteen-minute rows of the three tables: two old minutes, one old quarter, each in three.
        assert removed == 9

    async def test_the_windows_are_settings(self, acme) -> None:
        now = datetime.now(timezone.utc)
        vm = LiveVm(org_id=acme.org_id, kind='person', producer_id='ada', state='running')
        await CloudUsageDB().record(taken_at=now - timedelta(hours=2), vms=[vm], nodes=[])

        await CloudUsage(fine_hours=lambda: 1, retention_days=lambda: 30).prune(now=now)

        assert (await _rows(60), [p for p, _ in await _rows(900)]) == ([], ['ada'])


async def test_a_person_gets_their_vms_history_in_a_subject_access_export(acme) -> None:
    now = datetime.now(timezone.utc)
    vms = [
        LiveVm(
            org_id=acme.org_id,
            kind='person',
            producer_id='ada',
            state='running',
            memory_used_mib=512,
            network_out_bytes_per_s=2048.0,
        ),
        LiveVm(org_id=acme.org_id, kind='person', producer_id='zoe', state='running', memory_used_mib=256),
    ]
    await CloudUsageDB().record(taken_at=now, vms=vms, nodes=[])

    rows = (await CreatedThingsDB().things_they_created(org_id=acme.org_id, user_id='ada')).vm_usage

    assert [
        (row.producer_id, row.resolution_s, row.memory_used_mib_max, row.network_out_bytes_per_s_max) for row in rows
    ] == [
        ('ada', 60, 512, 2048.0),
        ('ada', 900, 512, 2048.0),
    ]


class _NewMinuteStore:
    async def replace(self, snapshot: CloudLiveReport) -> SnapshotReplaced:
        return SnapshotReplaced(recorded=True, new_minute=True)


class _BrokenHistory(CloudUsage):
    async def record(self, snapshot: CloudLiveReport) -> int:
        raise OperationalError('INSERT', {}, Exception('the database is away'))


async def test_the_live_view_keeps_its_snapshot_when_the_history_cannot_be_written() -> None:
    snapshot = CloudLiveReport(taken_at=datetime.now(timezone.utc), interval_s=5)

    ack = await CloudLive(store=_NewMinuteStore(), usage=_BrokenHistory()).report(snapshot)  # type: ignore[arg-type]

    assert ack.recorded is True
