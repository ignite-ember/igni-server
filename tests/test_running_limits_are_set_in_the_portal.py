"""The running limits the portal sets: the server's, an organisation's, an app's and a profile's (§11.5).

A super admin sets the server's defaults and each organisation's ceiling;
an organisation's admins set its own limit under the ceiling, and each
app's and profile's under that. A refusal is one sentence the portal shows.
Every save moves the revision the gateway polls by, and is audited with the
values it replaced. Lowering a limit rewrites nothing below it.
"""

from __future__ import annotations

import pytest

from app.db.sql.capacity_limits import CapacityLimitsDB
from tests.capacity_world import forget_capacity_state, org_path, report, snapshot, waiter
from tests.cloud_world import CloudOrg, make_super_admin, platform
from tests.conftest import audit_rows

CAPS = '/portal/capacity-caps'
CAPS_BODY = {'max_running': 20, 'count_people': False, 'default_priority': 5, 'max_wait_s': 900, 'aging_step_s': 60}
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
async def boss(client) -> dict[str, str]:
    """A super admin who is not a member of acme."""
    other = await CloudOrg(client, slug='platform').create()
    await make_super_admin(other.admin_id)
    return other.admin


@pytest.fixture
async def gateway(client) -> dict[str, str]:
    return await platform(client)


async def _ok(response) -> dict:
    assert response.status_code == 200, response.text
    return response.json()


async def _refused(response, sentence: str) -> None:
    assert response.status_code == 422, response.text
    assert response.json() == {'detail': sentence}


async def _profile(client, acme: CloudOrg) -> str:
    created = await client.post(f'/portal/orgs/{acme.org_id}/vm-profiles', json=PROFILE, headers=acme.admin)
    assert created.status_code == 201, created.text
    return str(created.json()['id'])


class TestTheServersDefaults:
    async def test_a_fresh_server_has_no_limit_priority_5_and_a_15_minute_wait(self, client, boss):
        caps = await _ok(await client.get(CAPS, headers=boss))
        assert caps['own'] == {
            'max_running': None,
            'count_people': False,
            'default_priority': 5,
            'max_wait_s': 900,
            'aging_step_s': 60,
        }
        assert caps['effective'] == {
            'max_running': None,
            'count_people': False,
            'priority': 5,
            'max_wait_s': 900,
            'aging_step_s': 60,
        }
        assert (caps['revision'], caps['supported'], caps['enforced']) == ('1', False, False)
        assert {key: caps[key] for key in CAPS_BODY} == caps['own'], 'the stored values are also flat, as the body'

    async def test_only_a_super_admin_reads_or_sets_them(self, client, acme):
        assert (await client.get(CAPS, headers=acme.admin)).status_code == 403
        assert (await client.put(CAPS, json=CAPS_BODY, headers=acme.admin)).status_code == 403

    async def test_a_save_moves_the_revision_and_is_audited_with_what_it_replaced(self, client, boss):
        saved = await _ok(await client.put(CAPS, json={**CAPS_BODY, 'max_running': 12}, headers=boss))
        assert (saved['own']['max_running'], saved['revision']) == (12, '2')
        [row] = audit_rows(target_type='platform_capacity_caps')
        assert (row['target_id'], row['method'], row['status_code']) == ('1', 'PUT', 200)
        assert row['detail'] == {
            **CAPS_BODY,
            'max_running': 12,
            'before': {
                'max_running': None,
                'count_people': False,
                'default_priority': 5,
                'max_wait_s': 900,
                'aging_step_s': 60,
            },
        }

    @pytest.mark.parametrize(
        'field, value',
        [
            ('max_running', 0),
            ('max_running', 100_001),
            ('default_priority', 0),
            ('default_priority', 10),
            ('max_wait_s', 59),
            ('max_wait_s', 3601),
            ('aging_step_s', 9),
            ('aging_step_s', 601),
        ],
    )
    async def test_a_value_out_of_its_range_is_refused(self, client, boss, field, value):
        response = await client.put(CAPS, json={**CAPS_BODY, field: value}, headers=boss)
        assert response.status_code == 422, response.text
        assert response.json()['detail'][0]['loc'] == ['body', field]
        assert await CapacityLimitsDB().revision() == 1


class TestAnOrganisation:
    async def test_its_admin_reads_its_values_and_the_servers_under_them(self, client, acme):
        org = await _ok(await client.get(org_path(acme), headers=acme.admin))
        assert org['own'] == {
            'own_max_running': None,
            'max_running': None,
            'count_people': None,
            'priority': None,
            'app_priority_min': None,
            'app_priority_max': None,
            'max_wait_s': None,
        }
        assert org['effective'] == {
            'ceiling': None,
            'max_running': None,
            'count_people': False,
            'priority': 5,
            'app_priority_min': 5,
            'app_priority_max': 5,
            'max_wait_s': 900,
        }
        assert org['server'] == {**CAPS_BODY, 'max_running': None}
        assert (org['capped_by'], org['running'], org['waiting'], org['enforced']) == (None, None, None, False)

    async def test_another_organisations_admin_is_refused(self, client, acme):
        other = await CloudOrg(client, slug='other').create()
        assert (await client.get(org_path(acme), headers=other.admin)).status_code == 403
        assert (
            await client.put(org_path(acme, '/own'), json={'own_max_running': 1}, headers=other.admin)
        ).status_code == 403

    async def test_only_a_super_admin_sets_the_ceiling_and_the_rest(self, client, acme, boss):
        body = {'max_running': 10, 'priority': 7, 'app_priority_min': 3, 'app_priority_max': 8, 'max_wait_s': 300}
        assert (await client.put(org_path(acme), json=body, headers=acme.admin)).status_code == 403
        org = await _ok(await client.put(org_path(acme), json={**body, 'count_people': True}, headers=boss))
        assert org['effective'] == {
            'ceiling': 10,
            'max_running': 10,
            'count_people': True,
            'priority': 7,
            'app_priority_min': 3,
            'app_priority_max': 8,
            'max_wait_s': 300,
        }
        [row] = audit_rows(target_type='org_capacity_quota')
        assert row['target_id'] == acme.org_id
        assert row['detail']['before'] == {
            'max_running': None,
            'count_people': None,
            'priority': None,
            'app_priority_min': None,
            'app_priority_max': None,
            'max_wait_s': None,
        }
        assert row['detail']['max_running'] == 10

    async def test_an_unknown_organisation_is_404(self, client, boss):
        assert (await client.put('/portal/orgs/nope/capacity', json={}, headers=boss)).status_code == 404

    @pytest.mark.parametrize(
        'body, sentence',
        [
            ({'app_priority_min': 3}, "Set both ends of the apps' range, or neither."),
            ({'app_priority_max': 3}, "Set both ends of the apps' range, or neither."),
            (
                {'app_priority_min': 6, 'app_priority_max': 4},
                'The lowest priority apps may choose must not be above the highest.',
            ),
            (
                {'app_priority_min': 6, 'app_priority_max': 8},
                "Apps' range must include the organisation's priority, 5.",
            ),
            (
                {'priority': 2, 'app_priority_min': 3, 'app_priority_max': 8},
                "Apps' range must include the organisation's priority, 2.",
            ),
        ],
    )
    async def test_an_apps_range_that_cannot_be_is_refused(self, client, acme, boss, body, sentence):
        await _refused(await client.put(org_path(acme), json=body, headers=boss), sentence)

    async def test_its_admin_sets_its_own_limit_under_the_ceiling(self, client, acme, boss):
        await _ok(await client.put(org_path(acme), json={'max_running': 10}, headers=boss))
        await _refused(
            await client.put(org_path(acme, '/own'), json={'own_max_running': 11}, headers=acme.admin),
            "At most 10, the limit your server's administrator set.",
        )
        org = await _ok(await client.put(org_path(acme, '/own'), json={'own_max_running': 6}, headers=acme.admin))
        assert (org['own']['own_max_running'], org['effective']['max_running'], org['own']['max_running']) == (6, 6, 10)
        [row] = audit_rows(target_type='org_capacity_own', status_code=200)
        assert (row['target_id'], row['detail']) == (
            acme.org_id,
            {'own_max_running': 6, 'before': {'own_max_running': None}},
        )

    async def test_the_servers_limit_is_the_ceiling_when_the_organisation_has_none(self, client, acme, boss):
        await _ok(await client.put(CAPS, json={**CAPS_BODY, 'max_running': 3}, headers=boss))
        await _refused(
            await client.put(org_path(acme, '/own'), json={'own_max_running': 4}, headers=acme.admin),
            "At most 3, the limit your server's administrator set.",
        )

    async def test_each_save_keeps_the_others_values(self, client, acme, boss):
        await _ok(await client.put(org_path(acme, '/own'), json={'own_max_running': 6}, headers=acme.admin))
        org = await _ok(await client.put(org_path(acme), json={'max_running': 9, 'priority': 4}, headers=boss))
        assert (org['own']['own_max_running'], org['own']['max_running'], org['own']['priority']) == (6, 9, 4)
        org = await _ok(await client.put(org_path(acme, '/own'), json={'own_max_running': None}, headers=acme.admin))
        assert (org['own']['own_max_running'], org['own']['max_running'], org['effective']['max_running']) == (
            None,
            9,
            9,
        )

    async def test_lowering_the_ceiling_keeps_the_own_limit_and_serves_it_clamped(self, client, acme, boss):
        await _ok(await client.put(org_path(acme, '/own'), json={'own_max_running': 8}, headers=acme.admin))
        org = await _ok(await client.put(org_path(acme), json={'max_running': 5}, headers=boss))
        assert (org['own']['own_max_running'], org['effective']['max_running'], org['capped_by']) == (8, 5, 'server')


class TestAnApp:
    async def test_its_admin_reads_it_with_the_organisations_limit_and_range(self, client, acme):
        app = (await acme.app()).client_id
        got = await _ok(await client.get(f'/portal/apps/{app}/capacity', headers=acme.admin))
        assert got == {
            'app_id': app,
            'own': {'max_running': None, 'priority': None},
            'effective': {'max_running': None, 'priority': 5},
            'organisation': {'max_running': None, 'priority': 5, 'app_priority_min': 5, 'app_priority_max': 5},
            'capped_by': None,
            'supported': False,
            'enforced': False,
        }

    async def test_its_limit_is_at_most_the_organisations_and_its_priority_within_the_range(self, client, acme, boss):
        await _ok(
            await client.put(
                org_path(acme), json={'max_running': 4, 'app_priority_min': 3, 'app_priority_max': 8}, headers=boss
            )
        )
        app = (await acme.app()).client_id
        path = f'/portal/apps/{app}/capacity'
        await _refused(
            await client.put(path, json={'max_running': 5}, headers=acme.admin), "At most 4, the organisation's limit."
        )
        await _refused(
            await client.put(path, json={'priority': 9}, headers=acme.admin), 'Between 3 and 8 in this organisation.'
        )
        got = await _ok(await client.put(path, json={'max_running': 2, 'priority': 8}, headers=acme.admin))
        assert (got['own'], got['effective']) == ({'max_running': 2, 'priority': 8}, {'max_running': 2, 'priority': 8})
        [row] = audit_rows(target_type='org_app_capacity', status_code=200)
        assert (row['target_id'], row['detail']) == (
            app,
            {'max_running': 2, 'priority': 8, 'before': {'max_running': None, 'priority': None}},
        )

    async def test_a_lowered_organisation_limit_keeps_the_apps_and_says_it_applies(self, client, acme, boss):
        app = (await acme.app()).client_id
        await _ok(await client.put(f'/portal/apps/{app}/capacity', json={'max_running': 6}, headers=acme.admin))
        await _ok(await client.put(org_path(acme, '/own'), json={'own_max_running': 3}, headers=acme.admin))
        got = await _ok(await client.get(f'/portal/apps/{app}/capacity', headers=acme.admin))
        assert (got['own']['max_running'], got['effective']['max_running'], got['capped_by']) == (6, 3, 'organisation')

    async def test_an_unknown_app_is_404_and_a_member_is_refused(self, client, acme):
        assert (await client.get('/portal/apps/nope/capacity', headers=acme.admin)).status_code == 404
        assert (await client.put('/portal/apps/nope/capacity', json={}, headers=acme.admin)).status_code == 404
        _, member = await acme.person('ann@acme.com')
        app = (await acme.app()).client_id
        assert (await client.get(f'/portal/apps/{app}/capacity', headers=member)).status_code == 403


class TestAProfile:
    async def test_its_limit_is_at_most_the_organisations(self, client, acme):
        profile = await _profile(client, acme)
        path = f'/portal/orgs/{acme.org_id}/vm-profiles/{profile}/capacity'
        await _ok(await client.put(org_path(acme, '/own'), json={'own_max_running': 4}, headers=acme.admin))
        await _refused(
            await client.put(path, json={'max_running': 5}, headers=acme.admin), "At most 4, the organisation's limit."
        )
        got = await _ok(await client.put(path, json={'max_running': 1}, headers=acme.admin))
        assert got == {
            'profile_id': profile,
            'own': {'max_running': 1},
            'effective': {'max_running': 1},
            'organisation': {'max_running': 4, 'count_people': False},
            'capped_by': None,
            'supported': False,
            'enforced': False,
        }
        [row] = audit_rows(target_type='vm_profile_capacity', status_code=200)
        assert (row['target_id'], row['detail']) == (profile, {'max_running': 1, 'before': {'max_running': None}})

    async def test_saving_the_profile_keeps_its_limit(self, client, acme):
        profile = await _profile(client, acme)
        path = f'/portal/orgs/{acme.org_id}/vm-profiles/{profile}/capacity'
        await _ok(await client.put(path, json={'max_running': 3}, headers=acme.admin))
        saved = await client.put(
            f'/portal/orgs/{acme.org_id}/vm-profiles/{profile}', json={**PROFILE, 'vcpus': 1}, headers=acme.admin
        )
        assert saved.status_code == 200, saved.text
        assert 'max_running' not in saved.json()
        assert (await _ok(await client.get(path, headers=acme.admin)))['own'] == {'max_running': 3}

    async def test_an_unknown_profile_is_404(self, client, acme):
        path = f'/portal/orgs/{acme.org_id}/vm-profiles/nope/capacity'
        assert (await client.get(path, headers=acme.admin)).status_code == 404
        assert (await client.put(path, json={'max_running': 1}, headers=acme.admin)).status_code == 404


class TestTheRevision:
    async def test_every_save_moves_it_by_one(self, client, acme, boss):
        app = (await acme.app()).client_id
        profile = await _profile(client, acme)
        saves = [
            client.put(CAPS, json=CAPS_BODY, headers=boss),
            client.put(org_path(acme), json={'priority': 5}, headers=boss),
            client.put(org_path(acme, '/own'), json={'own_max_running': 3}, headers=acme.admin),
            client.put(f'/portal/apps/{app}/capacity', json={'max_running': 2}, headers=acme.admin),
            client.put(f'/portal/orgs/{acme.org_id}/vm-profiles/{profile}/capacity', json={}, headers=acme.admin),
        ]
        for expected, save in enumerate(saves, start=2):
            await _ok(await save)
            assert await CapacityLimitsDB().revision() == expected

    async def test_a_refused_save_leaves_it(self, client, acme, boss):
        await client.put(org_path(acme), json={'app_priority_min': 9, 'app_priority_max': 9}, headers=boss)
        assert await CapacityLimitsDB().revision() == 1

    async def test_deleting_an_app_moves_it(self, client, acme):
        app = (await acme.app()).client_id
        assert (await client.delete(f'/portal/apps/{app}', headers=acme.admin)).status_code == 204
        assert await CapacityLimitsDB().revision() == 2

    async def test_deleting_a_profile_with_a_limit_moves_it(self, client, acme):
        plain, limited = await _profile(client, acme), None
        created = await client.post(
            f'/portal/orgs/{acme.org_id}/vm-profiles', json={**PROFILE, 'name': 'Limited'}, headers=acme.admin
        )
        limited = created.json()['id']
        await _ok(
            await client.put(
                f'/portal/orgs/{acme.org_id}/vm-profiles/{limited}/capacity',
                json={'max_running': 2},
                headers=acme.admin,
            )
        )
        assert await CapacityLimitsDB().revision() == 2
        await client.delete(f'/portal/orgs/{acme.org_id}/vm-profiles/{plain}', headers=acme.admin)
        assert await CapacityLimitsDB().revision() == 2
        await client.delete(f'/portal/orgs/{acme.org_id}/vm-profiles/{limited}', headers=acme.admin)
        assert await CapacityLimitsDB().revision() == 3


class TestWhetherTheGatewayEnforcesIt:
    async def test_a_fleet_before_0117_does_not(self, client, acme, gateway):
        await report(client, gateway, snapshot(capabilities=()))
        org = await _ok(await client.get(org_path(acme), headers=acme.admin))
        assert (org['supported'], org['enforced']) == (False, False)

    async def test_saved_is_applying_until_the_gateway_has_the_revision(self, client, acme, gateway):
        await _ok(await client.put(org_path(acme, '/own'), json={'own_max_running': 3}, headers=acme.admin))
        await report(client, gateway, snapshot(revision='1', ago=10))
        org = await _ok(await client.get(org_path(acme), headers=acme.admin))
        assert (org['supported'], org['enforced']) == (True, False)
        await report(client, gateway, snapshot(revision='2'))
        org = await _ok(await client.get(org_path(acme), headers=acme.admin))
        assert (org['supported'], org['enforced']) == (True, True)

    async def test_a_gateway_on_its_own_config_does_not_enforce_the_servers(self, client, acme, gateway):
        await report(client, gateway, snapshot(source='config', revision=None))
        org = await _ok(await client.get(org_path(acme), headers=acme.admin))
        assert (org['supported'], org['enforced']) == (True, False)


class TestWhatRunsAndWaitsNow:
    async def test_the_organisation_reads_what_its_limit_counts_and_what_waits(self, client, acme, gateway):
        vms = [
            {'org_id': acme.org_id, 'kind': 'app', 'producer_id': 'a1', 'state': 'running'},
            {'org_id': acme.org_id, 'kind': 'space', 'producer_id': 's1', 'state': 'working'},
            {'org_id': acme.org_id, 'kind': 'person', 'producer_id': 'p1', 'state': 'idle'},
            {'org_id': acme.org_id, 'kind': 'app', 'producer_id': 'a2', 'state': 'paused'},
            {'org_id': 'elsewhere', 'kind': 'app', 'producer_id': 'a3', 'state': 'running'},
        ]
        waiting = [waiter(acme, 'a4'), waiter(acme, 'a5', position=2), {**waiter(acme, 'x'), 'org_id': 'elsewhere'}]
        await report(client, gateway, snapshot(vms=vms, waiting=waiting, revision='1'))
        org = await _ok(await client.get(org_path(acme), headers=acme.admin))
        assert (org['running'], org['waiting']) == (2, 2)

    async def test_a_stale_snapshot_says_nothing(self, client, acme, gateway):
        vms = [{'org_id': acme.org_id, 'kind': 'app', 'producer_id': 'a1', 'state': 'running'}]
        await report(client, gateway, snapshot(vms=vms, ago=60))
        org = await _ok(await client.get(org_path(acme), headers=acme.admin))
        assert (org['running'], org['waiting']) == (None, None)
