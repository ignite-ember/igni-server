"""A profile's privileged paths and its pause in memory, and a paused VM counted asleep (§12.5).

`privileged_paths` names the dangerous guest paths the profile's layer may
change: only a super admin adds one, an org admin may remove one, a path
outside the dangerous set is refused, and every change is audited.
`pause_max_s` (null: 300) is how long a paused VM stays in memory, clamped
to the platform's `max_pause_s`. Both reach the gateway on the producers
feed and move the profile's version. A VM the gateway reports paused is
shown asleep.
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest
import redis.asyncio as aioredis

from app.api.base_v1.schema.vm_profiles import VmProfileSettings
from app.config import settings
from app.db.redis.cloud_live import _KEY
from app.services.cloud.privileged_paths import PrivilegedPaths
from app.services.cloud.vm_profile_versions import ProfileVersion
from tests.cloud_world import CloudOrg, make_super_admin, platform
from tests.conftest import audit_rows

pytestmark = pytest.mark.anyio

SSL = '/etc/ssl/certs/corp-ca.pem'
PROFILE_D = '/etc/profile.d/'


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def boss(client) -> dict[str, str]:
    """A super admin who is not a member of acme."""
    other = await CloudOrg(client, slug='platform').create()
    await make_super_admin(other.admin_id)
    return other.admin


def _profiles(acme: CloudOrg) -> str:
    return f'/portal/orgs/{acme.org_id}/vm-profiles'


async def _create(client, acme: CloudOrg, headers: dict[str, str], **body: object):
    return await client.post(_profiles(acme), json={'name': 'Corp', **body}, headers=headers)


async def _put(client, acme: CloudOrg, profile_id: str, headers: dict[str, str], **body: object):
    return await client.put(f'{_profiles(acme)}/{profile_id}', json={'name': 'Corp', **body}, headers=headers)


async def _served(client, acme: CloudOrg, profile_id: str) -> dict:
    """What the producers feed gives an app of acme on *profile_id*."""
    app = await acme.app()
    assigned = await client.put(
        f'/portal/orgs/{acme.org_id}/apps/{app.client_id}/vm-profile',
        json={'profile_id': profile_id},
        headers=acme.admin,
    )
    assert assigned.status_code == 204, assigned.text
    response = await client.get('/platform/producers', params={'limit': 1000}, headers=await platform(client))
    assert response.status_code == 200, response.text
    rows = [row for row in response.json()['producers'] if row['producer'] == {'kind': 'app', 'id': app.client_id}]
    return dict(rows[-1])


class TestTheDangerousSet:
    @pytest.mark.parametrize(
        'path',
        [SSL, PROFILE_D, '/etc/ld.so.preload', '/etc/sudoers', '/etc/python3.12/sitecustomize.py', '/etc/python3/'],
    )
    def test_a_path_under_it_is_listed(self, path):
        assert PrivilegedPaths.refusal(path) is None

    @pytest.mark.parametrize(
        'path', ['/etc/passwd', '/etc/ssl', '/etc/ssl/../passwd', 'etc/ssl/', '/etc/profile.d//x', '/etc/sudoers2', '/']
    )
    def test_anything_else_is_refused(self, path):
        assert PrivilegedPaths.refusal(path) is not None


class TestOnlyASuperAdminGrantsIt:
    async def test_an_org_admin_may_not_set_it(self, client, acme):
        response = await _create(client, acme, acme.admin, privileged_paths=[SSL])

        assert response.status_code == 403, response.text

    async def test_a_super_admin_sets_it_and_the_feed_carries_it(self, client, acme, boss):
        made = await _create(client, acme, boss, privileged_paths=[SSL, PROFILE_D, SSL])

        assert made.status_code == 201, made.text
        assert made.json()['privileged_paths'] == [PROFILE_D, SSL]
        served = await _served(client, acme, made.json()['id'])
        assert served['profile']['privileged_paths'] == [PROFILE_D, SSL]

    async def test_a_path_outside_the_set_is_refused(self, client, acme, boss):
        response = await _create(client, acme, boss, privileged_paths=['/etc/passwd'])

        assert response.status_code == 400, response.text
        assert '/etc/passwd' in response.json()['detail']

    async def test_an_org_admin_may_not_extend_it(self, client, acme, boss):
        made = (await _create(client, acme, boss, privileged_paths=[SSL])).json()

        response = await _put(client, acme, made['id'], acme.admin, privileged_paths=[SSL, PROFILE_D])

        assert response.status_code == 403, response.text

    async def test_an_org_admins_edit_keeps_it_and_may_remove_from_it(self, client, acme, boss):
        made = (await _create(client, acme, boss, privileged_paths=[SSL, PROFILE_D])).json()

        kept = await _put(client, acme, made['id'], acme.admin, vcpus=2)
        removed = await _put(client, acme, made['id'], acme.admin, privileged_paths=[SSL])

        assert kept.status_code == 200, kept.text
        assert kept.json()['privileged_paths'] == [PROFILE_D, SSL]
        assert removed.status_code == 200, removed.text
        assert removed.json()['privileged_paths'] == [SSL]

    async def test_a_change_moves_the_version_and_the_layers(self, client, acme, boss):
        made = (await _create(client, acme, boss)).json()

        changed = (await _put(client, acme, made['id'], boss, privileged_paths=[SSL])).json()

        assert made['privileged_paths'] == []
        assert changed['version'] != made['version']
        assert changed['packages_version'] != made['packages_version']

    async def test_every_change_is_audited_from_and_to(self, client, acme, boss):
        made = (await _create(client, acme, boss, privileged_paths=[SSL])).json()
        await _put(client, acme, made['id'], acme.admin, privileged_paths=[])
        await _put(client, acme, made['id'], acme.admin, vcpus=2)

        rows = [r for r in audit_rows(target_type='vm_profile') if r['target_id'] == made['id']]
        changes = sorted(
            (r['method'], r['detail']['privileged_paths']) for r in rows if 'privileged_paths' in r['detail']
        )

        assert len(rows) == 3
        assert changes == [('POST', {'from': [], 'to': [SSL]}), ('PUT', {'from': [SSL], 'to': []})]


class TestThePauseInMemory:
    def test_naming_none_moves_no_version(self):
        settings_ = VmProfileSettings(name='Standard')
        before = settings_.model_dump(
            mode='json', exclude={'pause_max_s', 'privileged_paths', 'egress_hosts', 'docker', 'terminal', 'files'}
        )

        assert ProfileVersion.of('p', settings_.model_copy(update={'privileged_paths': []})) == ProfileVersion.of(
            'p', settings_
        )
        assert ProfileVersion.of('p', settings_) == ProfileVersion.digest(
            {'id': 'p', **{k: v for k, v in before.items() if k not in ('internet', 'erase_after_idle_days')}}
        )

    async def test_it_is_300_seconds_by_default(self, client, acme):
        made = (await _create(client, acme, acme.admin)).json()

        assert made['pause_max_s'] is None
        assert (await _served(client, acme, made['id']))['profile']['pause_max_s'] == 300

    async def test_an_org_admin_sets_it_and_the_version_moves(self, client, acme):
        made = (await _create(client, acme, acme.admin)).json()

        changed = await _put(client, acme, made['id'], acme.admin, pause_max_s=0)

        assert changed.status_code == 200, changed.text
        assert changed.json()['version'] != made['version']
        assert (await _served(client, acme, made['id']))['profile']['pause_max_s'] == 0

    async def test_the_platform_caps_it(self, client, acme, boss):
        caps = (await client.get('/portal/vm-caps', headers=boss)).json()
        assert caps['max_pause_s'] == 3600

        over = await _create(client, acme, acme.admin, pause_max_s=3601)
        beyond = await _create(client, acme, acme.admin, pause_max_s=86401)
        made = (await _create(client, acme, acme.admin, pause_max_s=1800)).json()
        lowered = await client.put('/portal/vm-caps', json={**caps, 'max_pause_s': 120}, headers=boss)

        assert over.status_code == 400, over.text
        assert beyond.status_code == 422, beyond.text
        assert lowered.status_code == 200, lowered.text
        served = (await _served(client, acme, made['id']))['profile']
        assert served['pause_max_s'] == 120
        default = (await _create(client, acme, acme.admin, name='Plain')).json()
        assert (await _served(client, acme, default['id']))['profile']['pause_max_s'] == 120


class TestAPausedVmIsAsleep:
    @pytest.fixture(autouse=True)
    async def _no_snapshot(self):
        store = aioredis.from_url(settings.redis_url)
        await store.delete(_KEY)
        yield
        await store.delete(_KEY)
        await store.aclose()

    async def test_the_live_view_shows_it_asleep(self, client, acme):
        ada, _ = await acme.person('ada@acme.com', full_name='Ada')
        max_, _ = await acme.person('max@acme.com', full_name='Max')
        vms = [
            {
                'org_id': acme.org_id,
                'kind': 'person',
                'producer_id': ada,
                'state': 'paused',
                'node_id': 'n1',
                'memory_used_mib': 900,
            },
            {
                'org_id': acme.org_id,
                'kind': 'person',
                'producer_id': max_,
                'state': 'running',
                'cpu_pct': 30.0,
                'memory_used_mib': 500,
            },
        ]
        snapshot = {'taken_at': datetime.now(timezone.utc).isoformat(), 'interval_s': 5, 'vms': vms, 'nodes': []}

        sent = await client.put('/platform/cloud-live', json=snapshot, headers=await platform(client))
        live = (await client.get(f'/portal/orgs/{acme.org_id}/cloud-live', headers=acme.admin)).json()

        assert sent.status_code == 200, sent.text
        shown = {p['producer_id']: p for p in live['producers']}
        assert shown[ada]['state'] == 'asleep'
        assert shown[ada]['paused'] is True
        assert shown[ada]['memory_used_mib'] is None
        assert shown[max_]['state'] == 'working'
        assert live['summary']['awake'] == 1
        assert live['summary']['memory_used_mib'] == 500
