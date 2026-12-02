"""The limits on an agent's turn: the super admin's defaults, an organisation's own, and what igni gets.

Four limits — `max_tool_calls`, `max_turn_seconds`, `max_turn_tokens`
(0: no ceiling) and `detect_loops`. An organisation's value replaces the
server's, field by field; its unset value is the server's, the server's
unset value igni's default. What an organisation's sessions run under
reaches igni as the group pack's `run-limits` settings entry, which igni
merges into its `limits` block.
"""

from __future__ import annotations

import json

import jwt
import pytest

from tests.cloud_world import CloudOrg, make_super_admin
from tests.conftest import audit_rows

pytestmark = pytest.mark.anyio

DEFAULTS = {'max_tool_calls': 40, 'max_turn_seconds': 300, 'max_turn_tokens': 0, 'detect_loops': True}
UNSET = {'max_tool_calls': None, 'max_turn_seconds': None, 'max_turn_tokens': None, 'detect_loops': None}


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


@pytest.fixture
async def boss(acme) -> CloudOrg:
    """Acme, whose admin is also the super admin."""
    await make_super_admin(acme.admin_id)
    return acme


def _quota(org: CloudOrg) -> str:
    return f'/portal/orgs/{org.org_id}/run-quota'


def _limits_entry(pack: dict) -> dict:
    entry = pack['entries'][-1]
    assert (entry['kind'], entry['entry_name'], entry['content_type']) == ('settings', 'run-limits', 'json')
    return dict(json.loads(entry['content'])['limits'])


class TestNothingSet:
    async def test_the_defaults_are_igni_cores(self, client, acme):
        caps = (await client.get('/portal/run-caps', headers=acme.admin)).json()
        quota = (await client.get(_quota(acme), headers=acme.admin)).json()

        assert {k: caps[k] for k in UNSET} == UNSET
        assert caps['effective'] == DEFAULTS
        assert (caps['updated_by'], caps['updated_at']) == (None, None)
        assert {k: quota[k] for k in UNSET} == UNSET
        assert quota['effective'] == DEFAULTS
        assert quota['defaults']['effective'] == DEFAULTS


class TestThePlatformsCaps:
    async def test_only_the_super_admin_sets_them_and_anybody_signed_in_reads_them(self, client, acme):
        refused = await client.put('/portal/run-caps', json={'max_tool_calls': 5}, headers=acme.admin)
        _, member = await acme.person('ada@acme.com')

        assert refused.status_code == 403
        assert (await client.get('/portal/run-caps', headers=member)).json()['max_tool_calls'] is None

    async def test_set_values_replace_the_defaults_and_say_who_set_them(self, client, boss):
        response = await client.put(
            '/portal/run-caps', json={'max_tool_calls': 25, 'max_turn_tokens': 50_000}, headers=boss.admin
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert (body['max_tool_calls'], body['max_turn_seconds'], body['max_turn_tokens']) == (25, None, 50_000)
        assert body['effective'] == {**DEFAULTS, 'max_tool_calls': 25, 'max_turn_tokens': 50_000}
        assert body['updated_by'] == 'admin@acme.com'
        assert body['updated_at'] is not None

    @pytest.mark.parametrize(
        'body',
        [{'max_tool_calls': 0}, {'max_turn_seconds': 0}, {'max_turn_tokens': -1}],
        ids=['no-calls', 'no-time', 'negative-tokens'],
    )
    async def test_a_value_that_could_never_run_a_turn_is_refused(self, client, boss, body):
        assert (await client.put('/portal/run-caps', json=body, headers=boss.admin)).status_code == 422


class TestAnOrganisationsOwn:
    async def test_it_inherits_what_it_leaves_unset(self, client, boss):
        await client.put('/portal/run-caps', json={'max_tool_calls': 30, 'max_turn_seconds': 600}, headers=boss.admin)

        saved = await client.put(_quota(boss), json={'max_turn_seconds': 120}, headers=boss.admin)

        assert saved.status_code == 200, saved.text
        body = saved.json()
        assert (body['max_tool_calls'], body['max_turn_seconds']) == (None, 120)
        assert body['effective'] == {**DEFAULTS, 'max_tool_calls': 30, 'max_turn_seconds': 120}
        assert body['defaults']['effective']['max_turn_seconds'] == 600
        assert body['updated_by'] == 'admin@acme.com'

    async def test_an_org_admin_sets_it_and_a_member_does_not(self, client, acme):
        _, member = await acme.person('ada@acme.com')

        own = await client.put(_quota(acme), json={'max_tool_calls': 10}, headers=acme.admin)
        theirs = await client.put(_quota(acme), json={'max_tool_calls': 5}, headers=member)

        assert own.status_code == 200, own.text
        assert theirs.status_code == 403
        assert (await client.get(_quota(acme), headers=acme.admin)).json()['effective']['max_tool_calls'] == 10

    async def test_clearing_a_value_inherits_it_again(self, client, acme):
        await client.put(_quota(acme), json={'max_tool_calls': 10}, headers=acme.admin)

        cleared = await client.put(_quota(acme), json={}, headers=acme.admin)

        assert cleared.json()['effective'] == DEFAULTS


class TestTheServersValueIsOnlyTheDefault:
    @pytest.mark.parametrize(
        ('body', 'field', 'value'),
        [
            ({'max_tool_calls': 41}, 'max_tool_calls', 41),
            ({'max_turn_seconds': 301}, 'max_turn_seconds', 301),
            ({'detect_loops': False}, 'detect_loops', False),
        ],
        ids=['calls', 'seconds', 'loops'],
    )
    async def test_above_the_default_is_accepted(self, client, acme, body, field, value):
        saved = await client.put(_quota(acme), json=body, headers=acme.admin)

        assert saved.status_code == 200, saved.text
        assert (await client.get(_quota(acme), headers=acme.admin)).json()['effective'] == {**DEFAULTS, field: value}

    async def test_an_organisation_may_raise_or_lift_a_server_token_cap(self, client, boss):
        await client.put('/portal/run-caps', json={'max_turn_tokens': 1000}, headers=boss.admin)

        above = await client.put(_quota(boss), json={'max_turn_tokens': 1001}, headers=boss.admin)
        lifted = await client.put(_quota(boss), json={'max_turn_tokens': 0}, headers=boss.admin)

        assert (above.status_code, lifted.status_code) == (200, 200)
        assert above.json()['effective']['max_turn_tokens'] == 1001
        assert lifted.json()['effective']['max_turn_tokens'] == 0

    async def test_with_no_server_token_cap_an_organisation_may_set_one(self, client, acme):
        saved = await client.put(_quota(acme), json={'max_turn_tokens': 20_000}, headers=acme.admin)

        assert saved.json()['effective']['max_turn_tokens'] == 20_000

    async def test_an_organisation_may_turn_off_loop_detection_the_server_keeps_on(self, client, boss):
        await client.put('/portal/run-caps', json={'detect_loops': True}, headers=boss.admin)

        off = await client.put(_quota(boss), json={'detect_loops': False}, headers=boss.admin)

        assert off.status_code == 200, off.text
        assert off.json()['effective']['detect_loops'] is False

    async def test_an_organisation_may_be_stricter_than_the_server(self, client, boss):
        await client.put('/portal/run-caps', json={'max_tool_calls': 100, 'detect_loops': False}, headers=boss.admin)

        saved = await client.put(_quota(boss), json={'max_tool_calls': 8, 'detect_loops': True}, headers=boss.admin)

        assert (saved.json()['effective']['max_tool_calls'], saved.json()['effective']['detect_loops']) == (8, True)

    async def test_a_server_change_leaves_an_organisations_own_values_alone(self, client, boss):
        await client.put(_quota(boss), json={'max_tool_calls': 30, 'max_turn_seconds': 200}, headers=boss.admin)

        await client.put(
            '/portal/run-caps',
            json={'max_tool_calls': 12, 'max_turn_seconds': 60, 'max_turn_tokens': 500},
            headers=boss.admin,
        )
        body = (await client.get(_quota(boss), headers=boss.admin)).json()

        assert (body['max_tool_calls'], body['max_turn_seconds']) == (30, 200)
        assert body['effective'] == {**DEFAULTS, 'max_tool_calls': 30, 'max_turn_seconds': 200, 'max_turn_tokens': 500}

    @pytest.mark.parametrize(
        'body',
        [{'max_tool_calls': 0}, {'max_turn_seconds': 0}, {'max_turn_tokens': -1}],
        ids=['no-calls', 'no-time', 'negative-tokens'],
    )
    async def test_the_field_bounds_still_hold(self, client, acme, body):
        assert (await client.put(_quota(acme), json=body, headers=acme.admin)).status_code == 422


class TestTheAuditTrail:
    async def test_setting_the_caps_is_recorded_with_what_was_set(self, client, boss):
        await client.put('/portal/run-caps', json={'max_tool_calls': 25}, headers=boss.admin)

        rows = [r for r in audit_rows(actor_user_id=boss.admin_id) if r['route'] == '/v1/portal/run-caps']

        assert len(rows) == 1
        assert (rows[0]['method'], rows[0]['status_code']) == ('PUT', 200)
        assert (rows[0]['target_type'], rows[0]['target_id']) == ('platform_run_caps', '1')
        assert rows[0]['detail'] == {**UNSET, 'max_tool_calls': 25}

    async def test_setting_an_organisations_own_is_recorded_against_it(self, client, acme):
        await client.put(_quota(acme), json={'max_turn_seconds': 90}, headers=acme.admin)

        rows = [r for r in audit_rows(actor_user_id=acme.admin_id) if r['route'].endswith('/run-quota')]

        assert len(rows) == 1
        assert (rows[0]['target_type'], rows[0]['target_id']) == ('organization', acme.org_id)
        assert rows[0]['detail'] == {**UNSET, 'max_turn_seconds': 90}

    async def test_a_refused_change_is_recorded_as_refused(self, client, acme):
        await client.put('/portal/run-caps', json={'max_tool_calls': 5}, headers=acme.admin)
        await client.put(_quota(acme), json={'max_tool_calls': 0}, headers=acme.admin)

        statuses = {r['route'].rsplit('/', 1)[-1]: r['status_code'] for r in audit_rows(actor_user_id=acme.admin_id)}

        assert (statuses['run-caps'], statuses['run-quota']) == (403, 422)


class TestTheSessionGetsThem:
    async def test_the_pack_carries_the_effective_limits_last_and_signed(self, client, boss):
        group = await boss.group('Legal')
        _, session = await boss.person('ada@acme.com', group)
        await client.put('/portal/run-caps', json={'max_tool_calls': 30}, headers=boss.admin)
        await client.put(_quota(boss), json={'max_turn_tokens': 8000}, headers=boss.admin)

        body = (await client.get('/portal/me/group/pack', headers=session)).json()
        claims = jwt.decode(body['signed_pack'], options={'verify_signature': False})

        expected = {**DEFAULTS, 'max_tool_calls': 30, 'max_turn_tokens': 8000}
        assert _limits_entry(body) == expected
        assert _limits_entry(claims['policy']) == expected

    async def test_an_organisations_value_above_the_server_default_reaches_the_pack(self, client, boss):
        _, session = await boss.person('ada@acme.com', await boss.group('Legal'))
        await client.put('/portal/run-caps', json={'max_tool_calls': 30, 'max_turn_tokens': 1000}, headers=boss.admin)
        await client.put(
            _quota(boss), json={'max_tool_calls': 120, 'max_turn_tokens': 0, 'detect_loops': False}, headers=boss.admin
        )

        body = (await client.get('/portal/me/group/pack', headers=session)).json()
        claims = jwt.decode(body['signed_pack'], options={'verify_signature': False})

        expected = {**DEFAULTS, 'max_tool_calls': 120, 'max_turn_tokens': 0, 'detect_loops': False}
        assert _limits_entry(body) == expected
        assert _limits_entry(claims['policy']) == expected

    async def test_with_nothing_set_the_pack_carries_the_defaults(self, client, acme):
        _, session = await acme.person('ada@acme.com', await acme.group('Legal'))

        body = (await client.get('/portal/me/group/pack', headers=session)).json()

        assert _limits_entry(body) == DEFAULTS

    async def test_a_change_of_limits_is_a_new_pack(self, client, acme):
        _, session = await acme.person('ada@acme.com', await acme.group('Legal'))
        etag = (await client.get('/portal/me/group/pack', headers=session)).headers['etag']
        unchanged = await client.get('/portal/me/group/pack', headers={**session, 'If-None-Match': etag})

        await client.put(_quota(acme), json={'max_tool_calls': 7}, headers=acme.admin)
        changed = await client.get('/portal/me/group/pack', headers={**session, 'If-None-Match': etag})

        assert unchanged.status_code == 304
        assert changed.status_code == 200
        assert _limits_entry(changed.json())['max_tool_calls'] == 7

    async def test_a_groups_own_limits_setting_comes_before_and_so_loses(self, client, acme):
        group = await acme.group('Legal')
        _, session = await acme.person('ada@acme.com', group)
        written = await client.post(
            f'/portal/groups/{group}/entries',
            json={
                'kind': 'settings',
                'entry_name': 'loose',
                'content': json.dumps({'limits': {'max_tool_calls': 500}}),
                'content_type': 'json',
            },
            headers=acme.admin,
        )
        assert written.status_code in (200, 201), written.text

        pack = (await client.get('/portal/me/group/pack', headers=session)).json()
        names = [e['entry_name'] for e in pack['entries']]

        assert names.index('loose') < names.index('run-limits') == len(names) - 1
