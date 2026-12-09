"""A profile's layer builds, as the gateway reports them, and a super admin's approval of a refused one (§12.5).

The gateway reports each finished build once (`PUT /platform/layer-builds/{layer_id}`); the
server keeps the latest per profile and serves it as `last_build`. A build refused for R5 names
the privileged paths it needed; only a super admin approves them, exactly those, audited.
"""

from __future__ import annotations

import pytest

from app.services.cloud.privileged_paths import PrivilegedPaths
from tests.cloud_world import CloudOrg, make_super_admin, platform, token_for
from tests.conftest import audit_rows
from tests.registered_service import RegisteredService

pytestmark = pytest.mark.anyio

KEY = '/etc/ssl/private/ssl-cert-snakeoil.key'
SHELL = '/etc/profile.d/corp.sh'


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def boss(client) -> dict[str, str]:
    """A super admin who is not a member of acme."""
    other = await CloudOrg(client, slug='platform').create()
    await make_super_admin(other.admin_id)
    return other.admin


async def _profile(client, acme: CloudOrg, **body: object) -> dict:
    response = await client.post(
        f'/portal/orgs/{acme.org_id}/vm-profiles', json={'name': 'Corp', **body}, headers=acme.admin
    )
    assert response.status_code == 201, response.text
    return dict(response.json())


def _report(acme: CloudOrg, profile_id: str, *, at: str = '2026-12-02T21:14:03Z', **fields: object) -> dict:
    report: dict[str, object] = {
        'layer_id': 'pkg-abc-123456789012',
        'org_id': acme.org_id,
        'profile_id': profile_id,
        'packages_version': 'abc',
        'state': 'failed',
        'at': at,
        'node': 'node-eu-1',
        'dropped': ['/etc/init.d/nginx'],
        'privileged_paths': [],
        'refused': 'R5',
        'needs_privileged': [{'path': KEY, 'package': 'ssl-cert'}, {'path': SHELL, 'package': None}],
        'reason': 'R5: the layer changes privileged paths the profile does not list',
    }
    report.update(fields)
    return report


async def _send(client, headers: dict[str, str], report: dict):
    return await client.put(f'/platform/layer-builds/{report["layer_id"]}', json=report, headers=headers)


async def _last_build(client, acme: CloudOrg, profile_id: str) -> dict | None:
    response = await client.get(f'/portal/orgs/{acme.org_id}/vm-profiles', headers=acme.admin)
    assert response.status_code == 200, response.text
    profile = next(p for p in response.json()['profiles'] if p['id'] == profile_id)
    return profile['last_build']


class TestTheReport:
    async def test_it_is_stored_and_served_as_last_build(self, client, acme) -> None:
        profile = await _profile(client, acme)
        assert await _last_build(client, acme, profile['id']) is None

        response = await _send(client, await platform(client), _report(acme, profile['id']))

        assert response.status_code == 200, response.text
        assert response.json()['recorded'] is True
        last = await _last_build(client, acme, profile['id'])
        assert last is not None
        assert last['state'] == 'failed'
        assert last['refused'] == 'R5'
        assert last['node'] == 'node-eu-1'
        assert last['needs_privileged'] == [{'path': KEY, 'package': 'ssl-cert'}, {'path': SHELL, 'package': None}]
        assert last['awaiting_approval'] == last['needs_privileged']
        assert last['reason'].startswith('R5:')

    async def test_a_build_that_is_running_is_kept_with_when_it_started_and_its_step(self, client, acme) -> None:
        """A build in progress is served as such, so the portal can say so."""
        profile = await _profile(client, acme)
        building = _report(
            acme,
            profile['id'],
            state='building',
            at='2026-12-09T10:41:00Z',
            started_at='2026-12-09T10:41:00Z',
            step='apt install',
            refused=None,
            reason=None,
        )

        response = await _send(client, await platform(client), building)

        assert response.status_code == 200, response.text
        last = await _last_build(client, acme, profile['id'])
        assert last is not None
        assert last['state'] == 'building'
        assert last['started_at'] == '2026-12-09T10:41:00Z'
        assert last['step'] == 'apt install'
        assert last['refused'] is None
        assert last['awaiting_approval'] == []

    async def test_a_finished_build_replaces_the_running_one(self, client, acme) -> None:
        """The result of a build supersedes the 'building' the portal showed while it ran."""
        profile = await _profile(client, acme)
        await _send(
            client,
            await platform(client),
            _report(acme, profile['id'], state='building', at='2026-12-09T10:41:00Z',
                    started_at='2026-12-09T10:41:00Z', step='apt install', refused=None, reason=None),
        )
        await _send(client, await platform(client), _report(acme, profile['id'], at='2026-12-09T10:45:00Z'))

        last = await _last_build(client, acme, profile['id'])
        assert last is not None
        assert last['state'] == 'failed'
        assert last['step'] is None

    async def test_reading_the_one_profile_serves_the_same_last_build(self, client, acme) -> None:
        profile = await _profile(client, acme)
        await _send(client, await platform(client), _report(acme, profile['id']))

        response = await client.get(f'/portal/orgs/{acme.org_id}/vm-profiles/{profile["id"]}', headers=acme.admin)

        assert response.status_code == 200, response.text
        last = response.json()['last_build']
        assert last is not None and last['refused'] == 'R5'
        assert last == await _last_build(client, acme, profile['id'])

    async def test_it_takes_what_fleet_sends(self, client, acme) -> None:
        """Milliseconds, no node, several packages owning a directory, and no reason for a ready build."""
        profile = await _profile(client, acme)
        gateway = await platform(client)
        refused = _report(
            acme,
            profile['id'],
            at='2026-12-02T21:14:03.123Z',
            node=None,
            needs_privileged=[{'path': '/etc/ssl/certs/', 'package': 'ca-certificates, openssl'}],
        )
        ready = _report(
            acme,
            profile['id'],
            at='2026-12-02T21:14:03.124Z',
            node=None,
            state='ready',
            refused=None,
            needs_privileged=[],
            reason=None,
        )

        assert (await _send(client, gateway, refused)).json()['recorded'] is True
        assert (await _send(client, gateway, refused)).json()['recorded'] is False
        last = await _last_build(client, acme, profile['id'])
        assert last is not None
        assert last['node'] is None
        assert last['awaiting_approval'] == [{'path': '/etc/ssl/certs/', 'package': 'ca-certificates, openssl'}]
        assert (await _send(client, gateway, ready)).json()['recorded'] is True
        last = await _last_build(client, acme, profile['id'])
        assert last is not None
        assert (last['state'], last['reason'], last['awaiting_approval']) == ('ready', None, [])

    async def test_the_latest_wins_and_an_older_one_does_not(self, client, acme) -> None:
        profile = await _profile(client, acme)
        gateway = await platform(client)
        await _send(client, gateway, _report(acme, profile['id']))

        newer = _report(
            acme, profile['id'], at='2026-12-02T22:00:00Z', layer_id='pkg-def-123456789012', state='ready', refused=None
        )
        assert (await _send(client, gateway, newer)).json()['recorded'] is True
        older = _report(acme, profile['id'], at='2026-12-01T08:00:00Z', layer_id='pkg-old-123456789012')
        assert (await _send(client, gateway, older)).json()['recorded'] is False

        last = await _last_build(client, acme, profile['id'])
        assert last is not None
        assert (last['layer_id'], last['state'], last['awaiting_approval']) == ('pkg-def-123456789012', 'ready', [])

    async def test_the_same_report_twice_changes_nothing(self, client, acme) -> None:
        profile = await _profile(client, acme)
        gateway = await platform(client)
        report = _report(acme, profile['id'])
        await _send(client, gateway, report)
        first = await _last_build(client, acme, profile['id'])

        again = await _send(client, gateway, report)

        assert again.status_code == 200
        assert again.json()['recorded'] is False
        assert await _last_build(client, acme, profile['id']) == first

    async def test_an_unknown_profile_or_organisation_is_not_kept(self, client, acme) -> None:
        gateway = await platform(client)
        no_profile = await _send(client, gateway, _report(acme, 'no-such-profile'))
        profile = await _profile(client, acme)
        no_org = await _send(
            client, gateway, {**_report(acme, profile['id']), 'org_id': '00000000-0000-0000-0000-000000000000'}
        )

        assert (no_profile.status_code, no_profile.json()['recorded']) == (200, False)
        assert (no_org.status_code, no_org.json()['recorded']) == (200, False)

    async def test_the_path_and_the_report_name_the_same_layer(self, client, acme) -> None:
        profile = await _profile(client, acme)
        report = _report(acme, profile['id'])
        response = await client.put('/platform/layer-builds/pkg-other', json=report, headers=await platform(client))

        assert response.status_code == 400

    async def test_only_a_platform_client_reports(self, client, acme) -> None:
        profile = await _profile(client, acme)
        report = _report(acme, profile['id'])
        module = RegisteredService(kind='service', name='CodeIndex')
        await module.approve(in_orgs=(acme.org_id,))
        service = await token_for(client, module, organisation=acme.org_id)

        assert (await client.put(f'/platform/layer-builds/{report["layer_id"]}', json=report)).status_code == 401
        assert (await _send(client, service, report)).status_code == 401
        assert (await _send(client, acme.admin, report)).status_code == 401
        assert await _last_build(client, acme, profile['id']) is None


class TestTheApproval:
    async def _refused(self, client, acme: CloudOrg) -> dict:
        profile = await _profile(client, acme)
        await _send(client, await platform(client), _report(acme, profile['id']))
        return profile

    def _approve(self, client, acme: CloudOrg, profile_id: str, headers: dict[str, str], paths: list[str]):
        return client.post(
            f'/portal/orgs/{acme.org_id}/vm-profiles/{profile_id}/approve-build-paths',
            json={'paths': paths},
            headers=headers,
        )

    async def test_an_org_admin_cannot_approve(self, client, acme) -> None:
        profile = await self._refused(client, acme)

        response = await self._approve(client, acme, profile['id'], acme.admin, [KEY, SHELL])

        assert response.status_code == 403
        last = await _last_build(client, acme, profile['id'])
        assert last is not None and len(last['awaiting_approval']) == 2

    async def test_a_super_admin_adds_exactly_those_paths_audited(self, client, acme, boss) -> None:
        profile = await self._refused(client, acme)

        response = await self._approve(client, acme, profile['id'], boss, [SHELL, KEY])

        assert response.status_code == 200, response.text
        assert response.json()['privileged_paths'] == [SHELL, KEY]
        assert response.json()['last_build']['awaiting_approval'] == []
        assert response.json()['version'] != profile['version']
        rows = [r for r in audit_rows(target_type='vm_profile') if r['target_id'] == profile['id']]
        changes = [r['detail']['privileged_paths'] for r in rows if 'privileged_paths' in r['detail']]
        assert changes == [{'from': [], 'to': [SHELL, KEY]}]

    async def test_other_paths_are_refused(self, client, acme, boss) -> None:
        profile = await self._refused(client, acme)

        fewer = await self._approve(client, acme, profile['id'], boss, [KEY])
        more = await self._approve(client, acme, profile['id'], boss, [KEY, SHELL, '/etc/sudoers'])

        assert (fewer.status_code, more.status_code) == (409, 409)
        assert await _last_build(client, acme, profile['id']) is not None

    async def test_nothing_waits_after_a_ready_build(self, client, acme, boss) -> None:
        profile = await _profile(client, acme)
        await _send(client, await platform(client), _report(acme, profile['id'], state='ready', refused=None))

        response = await self._approve(client, acme, profile['id'], boss, [KEY, SHELL])

        assert response.status_code == 409

    async def test_a_listed_directory_covers_a_path_under_it(self, client, acme, boss) -> None:
        listed = await client.post(
            f'/portal/orgs/{acme.org_id}/vm-profiles',
            json={'name': 'Corp', 'privileged_paths': ['/etc/profile.d/']},
            headers=boss,
        )
        assert listed.status_code == 201, listed.text
        await _send(client, await platform(client), _report(acme, listed.json()['id']))

        last = await _last_build(client, acme, listed.json()['id'])

        assert last is not None
        assert last['awaiting_approval'] == [{'path': KEY, 'package': 'ssl-cert'}]


class TestCovered:
    @pytest.mark.parametrize(
        ('path', 'listed', 'covered'),
        [
            (KEY, [KEY], True),
            (KEY, ['/etc/ssl/'], True),
            (KEY, ['/etc/ssl'], False),
            (KEY, ['/etc/profile.d/'], False),
        ],
    )
    def test_equal_or_under_a_directory(self, path, listed, covered) -> None:
        assert PrivilegedPaths.covered(path, listed) is covered


async def _assigned_app(client, acme: CloudOrg, profile_id: str) -> str:
    """An app of acme that gets the profile: the feed lists it with that profile."""
    app = await acme.app()
    response = await client.put(
        f'/portal/orgs/{acme.org_id}/apps/{app.client_id}/vm-profile',
        json={'profile_id': profile_id},
        headers=acme.admin,
    )
    assert response.status_code == 204, response.text
    return str(app.client_id)


async def _served(client, gateway: dict[str, str], app_id: str, since: str | None = None) -> tuple[list[dict], str]:
    """The feed's rows of the app after *since*, and the cursor it ended at."""
    params: dict[str, object] = {'limit': 1000}
    if since is not None:
        params['since'] = since
    response = await client.get('/platform/producers', params=params, headers=gateway)
    assert response.status_code == 200, response.text
    page = response.json()
    rows = [row for row in page['producers'] if row['producer'] == {'kind': 'app', 'id': app_id}]
    return rows, page['cursor']


def _failed(acme: CloudOrg, profile_id: str, **fields: object) -> dict:
    """A build that failed for the builder's full disk, not refused."""
    failed: dict[str, object] = {
        'refused': None,
        'needs_privileged': [],
        'dropped': [],
        'reason': "E: You don't have enough free space in /var/cache/apt/archives/.",
    }
    return _report(acme, profile_id, **{**failed, **fields})


class TestARebuild:
    """D-B5: Fleet builds a layer once per packages version; a build that failed for its node's cause is built
    again only when asked (or by Fleet's own back-off). The request reaches the gateway on the feed."""

    async def test_rebuild_of_a_failed_build_reaches_the_feed_and_moves_no_version(self, client, acme) -> None:
        profile = await _profile(client, acme, packages={'apt': ['postgresql-client']})
        app_id = await _assigned_app(client, acme, profile['id'])
        gateway = await platform(client)
        await _send(client, gateway, _failed(acme, profile['id']))
        before, cursor = await _served(client, gateway, app_id)
        assert before[-1]['layer_rebuild_at'] is None

        response = await client.post(
            f'/portal/orgs/{acme.org_id}/vm-profiles/{profile["id"]}/layer-rebuild', headers=acme.admin
        )

        assert response.status_code == 202, response.text
        asked = response.json()
        assert asked['layer_rebuild_at'] is not None
        assert (asked['version'], asked['packages_version']) == (profile['version'], profile['packages_version'])
        after, _ = await _served(client, gateway, app_id, since=cursor)
        assert len(after) == 1, 'the producer is listed again'
        assert after[0]['layer_rebuild_at'] is not None
        assert after[0]['profile_version'] == before[-1]['profile_version']
        assert after[0]['packages_version'] == before[-1]['packages_version']
        rows = [r for r in audit_rows(target_type='vm_profile') if r['target_id'] == profile['id']]
        assert any(r['method'] == 'POST' and r['route'].endswith('/layer-rebuild') for r in rows)

    async def test_only_a_failed_build_is_built_again(self, client, acme) -> None:
        profile = await _profile(client, acme)
        url = f'/portal/orgs/{acme.org_id}/vm-profiles/{profile["id"]}/layer-rebuild'
        assert (await client.post(url, headers=acme.admin)).status_code == 409, 'no build yet'
        gateway = await platform(client)
        await _send(client, gateway, _failed(acme, profile['id'], state='ready', reason=None))
        assert (await client.post(url, headers=acme.admin)).status_code == 409, 'a ready build'
        missing = f'/portal/orgs/{acme.org_id}/vm-profiles/no-such-profile/layer-rebuild'
        assert (await client.post(missing, headers=acme.admin)).status_code == 404
        other = await CloudOrg(client, slug='other').create()
        assert (await client.post(url, headers=other.admin)).status_code in (403, 404)

    async def test_saving_a_profile_whose_build_failed_asks_again_with_nothing_changed(self, client, acme) -> None:
        body = {'name': 'Corp', 'packages': {'apt': ['postgresql-client']}}
        profile = await _profile(client, acme, packages=body['packages'])
        app_id = await _assigned_app(client, acme, profile['id'])
        gateway = await platform(client)
        _, cursor = await _served(client, gateway, app_id)
        url = f'/portal/orgs/{acme.org_id}/vm-profiles/{profile["id"]}'

        saved = await client.put(url, json=body, headers=acme.admin)
        assert saved.status_code == 200, saved.text
        assert saved.json()['layer_rebuild_at'] is None, 'no build has failed'
        assert (await _served(client, gateway, app_id, since=cursor))[0] == []

        await _send(client, gateway, _failed(acme, profile['id']))
        saved = await client.put(url, json=body, headers=acme.admin)

        assert saved.status_code == 200, saved.text
        assert saved.json()['layer_rebuild_at'] is not None
        assert saved.json()['packages_version'] == profile['packages_version']
        rows, _ = await _served(client, gateway, app_id, since=cursor)
        assert [row['layer_rebuild_at'] is not None for row in rows] == [True]
