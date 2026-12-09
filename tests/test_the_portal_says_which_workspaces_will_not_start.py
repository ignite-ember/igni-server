"""Which suspended workspaces will not start: the gateway's `unstartable` entries and who the portal tells.

A node installed by hand may not keep the image its suspended VMs are
bound to; the gateway counts those VMs per organisation, node and image
in its snapshot. The snapshot keeps them, a newer snapshot replaces
them and an older one does not. An organisation's admin sees their own
summed per image with no node; a super admin sees each node; a member
is refused the live view as before.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
import redis.asyncio as aioredis

from app.config import settings
from app.db.redis.cloud_live import _KEY, CloudLiveStore
from tests.cloud_world import CloudOrg, make_super_admin, platform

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


def _snapshot(*, ago: float = 0, **more: object) -> dict[str, object]:
    taken = datetime.now(timezone.utc) - timedelta(seconds=ago)
    return {'taken_at': taken.isoformat(), 'interval_s': 5, 'vms': [], 'nodes': [], **more}


def _entry(org_id: str, node_id: str, image: str, count: int) -> dict[str, object]:
    return {'org_id': org_id, 'node_id': node_id, 'image': image, 'count': count}


def _live(client, org: CloudOrg, headers: dict[str, str] | None = None):
    return client.get(f'/portal/orgs/{org.org_id}/cloud-live', headers=headers or org.admin)


async def _held() -> list[dict[str, object]]:
    snapshot = await CloudLiveStore().latest()
    return [entry.model_dump() for entry in snapshot.unstartable] if snapshot else []


class TestTheGatewaysReport:
    async def test_a_report_with_unstartable_entries_is_kept_as_sent(self, client, acme, gateway) -> None:
        entries = [_entry(acme.org_id, 'fleet-1', '0.1.17', 2), _entry(acme.org_id, 'fleet-2', '0.1.17', 1)]

        response = await client.put(_REPORT, json=_snapshot(unstartable=entries), headers=gateway)

        assert (response.status_code, response.json()['recorded']) == (200, True)
        assert await _held() == entries

    async def test_a_report_without_unstartable_means_there_are_none(self, client, acme, gateway) -> None:
        response = await client.put(_REPORT, json=_snapshot(), headers=gateway)

        assert (response.status_code, response.json()['recorded']) == (200, True)
        assert await _held() == []
        assert (await _live(client, acme)).json()['unstartable'] == []

    async def test_a_report_with_an_empty_list_means_there_are_none(self, client, acme, gateway) -> None:
        response = await client.put(_REPORT, json=_snapshot(unstartable=[]), headers=gateway)

        assert (response.status_code, response.json()['recorded']) == (200, True)
        assert (await _live(client, acme)).json()['unstartable'] == []

    async def test_a_field_the_server_does_not_know_is_still_ignored(self, client, acme, gateway) -> None:
        entries = [_entry(acme.org_id, 'fleet-1', '0.1.17', 2)]

        response = await client.put(
            _REPORT, json=_snapshot(unstartable=entries, gpu_nodes=[{'node_id': 'fleet-1', 'gpus': 2}]), headers=gateway
        )

        assert (response.status_code, response.json()['recorded']) == (200, True)
        assert await _held() == entries

    @pytest.mark.parametrize(
        'bad',
        [
            {'count': 0},
            {'count': -1},
            {'count': 1.5},
            {'org_id': ''},
            {'node_id': ''},
            {'image': ''},
            {'node_id': None},
        ],
    )
    async def test_an_entry_that_is_not_one_refuses_the_snapshot(self, client, acme, gateway, bad) -> None:
        entry = {**_entry(acme.org_id, 'fleet-1', '0.1.17', 2), **bad}

        response = await client.put(_REPORT, json=_snapshot(unstartable=[entry]), headers=gateway)

        assert response.status_code == 422

    async def test_an_entry_missing_a_field_refuses_the_snapshot(self, client, acme, gateway) -> None:
        entry = {'org_id': acme.org_id, 'node_id': 'fleet-1', 'count': 2}

        response = await client.put(_REPORT, json=_snapshot(unstartable=[entry]), headers=gateway)

        assert response.status_code == 422


class TestTheStoredSnapshot:
    async def test_the_entries_survive_the_store(self, client, acme, gateway) -> None:
        entries = [_entry(acme.org_id, 'fleet-1', '0.1.17', 2), _entry('elsewhere', 'fleet-1', '0.1.16', 5)]

        await client.put(_REPORT, json=_snapshot(unstartable=entries), headers=gateway)

        assert await _held() == entries

    async def test_a_newer_report_replaces_the_entries_and_an_older_one_does_not(
        self, client, acme, gateway
    ) -> None:
        first = [_entry(acme.org_id, 'fleet-1', '0.1.17', 2)]
        second = [_entry(acme.org_id, 'fleet-1', '0.1.17', 3), _entry(acme.org_id, 'fleet-2', '0.1.16', 1)]

        await client.put(_REPORT, json=_snapshot(ago=1, unstartable=first), headers=gateway)
        older = await client.put(_REPORT, json=_snapshot(ago=3, unstartable=second), headers=gateway)
        newer = await client.put(_REPORT, json=_snapshot(ago=0, unstartable=second), headers=gateway)

        assert (older.json()['recorded'], newer.json()['recorded']) == (False, True)
        assert await _held() == second
        assert [entry['count'] for entry in (await _live(client, acme)).json()['unstartable']] == [1, 3]

    async def test_a_newer_report_without_entries_clears_them(self, client, acme, gateway) -> None:
        entries = [_entry(acme.org_id, 'fleet-1', '0.1.17', 2)]
        await client.put(_REPORT, json=_snapshot(ago=1, unstartable=entries), headers=gateway)

        await client.put(_REPORT, json=_snapshot(ago=0), headers=gateway)

        assert await _held() == []


class TestWhoSeesThem:
    async def test_an_organisations_admin_sees_its_own_summed_per_image_and_no_node(
        self, client, acme, gateway
    ) -> None:
        globex = await CloudOrg(client, slug='globex').create()
        entries = [
            _entry(acme.org_id, 'fleet-1', '0.1.17', 2),
            _entry(acme.org_id, 'fleet-2', '0.1.17', 1),
            _entry(acme.org_id, 'fleet-1', '0.1.16', 4),
            _entry(globex.org_id, 'fleet-1', '0.1.17', 9),
        ]
        await client.put(_REPORT, json=_snapshot(unstartable=entries), headers=gateway)

        body = (await _live(client, acme)).json()

        assert body['unstartable'] == [
            {'node_id': None, 'image': '0.1.16', 'count': 4},
            {'node_id': None, 'image': '0.1.17', 'count': 3},
        ]
        assert (await _live(client, globex)).json()['unstartable'] == [
            {'node_id': None, 'image': '0.1.17', 'count': 9}
        ]

    async def test_a_super_admin_sees_each_node_and_image(self, client, acme, gateway) -> None:
        await make_super_admin(acme.admin_id)
        entries = [
            _entry(acme.org_id, 'fleet-1', '0.1.17', 2),
            _entry(acme.org_id, 'fleet-2', '0.1.17', 1),
            _entry(acme.org_id, 'fleet-1', '0.1.16', 4),
            _entry('elsewhere', 'fleet-1', '0.1.17', 9),
        ]
        await client.put(_REPORT, json=_snapshot(unstartable=entries), headers=gateway)

        body = (await _live(client, acme)).json()

        assert body['unstartable'] == [
            {'node_id': 'fleet-1', 'image': '0.1.16', 'count': 4},
            {'node_id': 'fleet-1', 'image': '0.1.17', 'count': 2},
            {'node_id': 'fleet-2', 'image': '0.1.17', 'count': 1},
        ]

    async def test_a_member_sees_nothing_of_them(self, client, acme, gateway) -> None:
        _, member = await acme.person('max@acme.com')
        await client.put(
            _REPORT, json=_snapshot(unstartable=[_entry(acme.org_id, 'fleet-1', '0.1.17', 2)]), headers=gateway
        )

        response = await _live(client, acme, headers=member)

        assert response.status_code == 403
        assert 'unstartable' not in response.json()

    async def test_with_no_snapshot_there_are_none(self, client, acme) -> None:
        assert (await _live(client, acme)).json()['unstartable'] == []
