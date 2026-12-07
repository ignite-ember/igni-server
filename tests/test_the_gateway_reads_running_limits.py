"""The gateway reads the running limits by long poll, and a limit's change re-provisions no VM (§11.5).

`GET /v1/platform/capacity?since=<revision>&wait=<s>` answers the whole
document when the revision moved and 304 when it did not within the wait;
a save during the wait answers at once. The new limit columns of apps and
profiles are no part of a producer's profile or version: changing one
numbers no producer on the feed.
"""

from __future__ import annotations

import asyncio
import time

import pytest

from app.db.sql.producer_feed_tenant import ProducerFeedTenantDB
from app.services.cloud.producer_feed import ProducerFeed
from tests.capacity_world import forget_capacity_state, org_path
from tests.cloud_world import CloudOrg, platform

PROFILE = {
    'name': 'Big',
    'memory_mib': 4096,
    'vcpus': 2,
    'idle_before_pause_s': 600,
    'packages': {'apt': [], 'pip': [], 'npm': []},
    'setup_script': None,
}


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


class TestTheLongPoll:
    async def test_without_a_revision_it_is_the_whole_document(self, client, gateway):
        response = await client.get('/platform/capacity', headers=gateway)
        assert response.status_code == 200, response.text
        assert (response.json()['schema'], response.json()['revision']) == (1, '1')

    async def test_an_unchanged_revision_is_304_after_the_wait(self, client, gateway):
        started = time.monotonic()
        response = await client.get('/platform/capacity', params={'since': '1', 'wait': 1}, headers=gateway)
        assert (response.status_code, response.content) == (304, b'')
        assert time.monotonic() - started >= 0.9

    async def test_a_save_during_the_wait_answers_at_once(self, client, acme, gateway):
        async def save() -> None:
            await asyncio.sleep(0.3)
            response = await client.put(org_path(acme, '/own'), json={'own_max_running': 3}, headers=acme.admin)
            assert response.status_code == 200, response.text

        started = time.monotonic()
        polled, _ = await asyncio.gather(
            client.get('/platform/capacity', params={'since': '1', 'wait': 20}, headers=gateway), save()
        )
        assert polled.status_code == 200, polled.text
        assert polled.json()['revision'] == '2'
        assert polled.json()['orgs'] == [
            {'org_id': acme.org_id, 'max_running': 3, 'count_people': False, 'priority': 5, 'max_wait_s': 900}
        ]
        assert time.monotonic() - started < 10

    async def test_another_revision_is_the_whole_document_at_once(self, client, gateway):
        response = await client.get('/platform/capacity', params={'since': '7', 'wait': 20}, headers=gateway)
        assert (response.status_code, response.json()['revision']) == (200, '1')

    @pytest.mark.parametrize('since', ['abc', '-1', '1.0', ''])
    async def test_a_revision_that_is_not_digits_is_400(self, client, gateway, since):
        response = await client.get('/platform/capacity', params={'since': since}, headers=gateway)
        assert response.status_code == 400, response.text

    async def test_only_a_platform_token_reads_it(self, client, acme):
        assert (await client.get('/platform/capacity', headers=acme.admin)).status_code == 401
        assert (await client.get('/platform/capacity')).status_code == 401


class TestALimitReprovisionsNothing:
    """Each column changes and is marked by its table's trigger, and the feed finds nothing to number."""

    async def _nothing_numbered(self, org: CloudOrg) -> None:
        assert await ProducerFeedTenantDB().marks(org.org_id), 'the change marked nothing: the test proves nothing'
        assert await ProducerFeed().drain() == 0

    async def _settled(self) -> None:
        await ProducerFeed().drain()
        assert await ProducerFeed().reconcile() == 0

    async def test_an_apps_limit_and_priority(self, client, acme):
        app = (await acme.app()).client_id
        await acme.person('ada@acme.com')
        await self._settled()
        for body in ({'max_running': 2}, {'max_running': 2, 'priority': 5}, {}):
            response = await client.put(f'/portal/apps/{app}/capacity', json=body, headers=acme.admin)
            assert response.status_code == 200, response.text
            await self._nothing_numbered(acme)

    async def test_a_profiles_limit(self, client, acme):
        app = (await acme.app()).client_id
        created = await client.post(f'/portal/orgs/{acme.org_id}/vm-profiles', json=PROFILE, headers=acme.admin)
        profile = created.json()['id']
        assigned = await client.put(
            f'/portal/orgs/{acme.org_id}/apps/{app}/vm-profile', json={'profile_id': profile}, headers=acme.admin
        )
        assert assigned.status_code == 204, assigned.text
        await self._settled()
        for body in ({'max_running': 1}, {}):
            path = f'/portal/orgs/{acme.org_id}/vm-profiles/{profile}/capacity'
            response = await client.put(path, json=body, headers=acme.admin)
            assert response.status_code == 200, response.text
            await self._nothing_numbered(acme)
