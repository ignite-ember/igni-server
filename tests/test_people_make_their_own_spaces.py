"""People make, rename and delete their own spaces (`docs/service-identity.md` §17.6).

A person's default space is the VM they always had: `person:<id>`, on their
group's own profile, never deleted. A group that lists further profiles and
raises `max_spaces` (§12.9) lets its people make more, each `space:<id>` on
a profile they pick. `/v1/me/cloud` lists them, the default first; a
refusal carries a token and a sentence the app can show.
"""

from __future__ import annotations

import asyncio

import pytest

from app.db.sql.subject_access_created import CreatedThingsDB
from app.services.auth.jwt_service import JWTService
from tests.cloud_world import CloudOrg
from tests.conftest import audit_rows, auth_header

pytestmark = pytest.mark.anyio


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


async def _profile(client, org: CloudOrg, name: str, **fields: object) -> str:
    body = {'name': name, 'memory_mib': 4096, 'vcpus': 1, 'idle_before_pause_s': 60, **fields}
    response = await client.post(f'/portal/orgs/{org.org_id}/vm-profiles', json=body, headers=org.admin)
    assert response.status_code == 201, response.text
    return str(response.json()['id'])


async def _allow(client, org: CloudOrg, group_id: str, profile_ids: list[str], max_spaces: int) -> None:
    response = await client.put(
        f'/portal/orgs/{org.org_id}/groups/{group_id}/space-profiles',
        json={'profile_ids': profile_ids, 'max_spaces': max_spaces},
        headers=org.admin,
    )
    assert response.status_code == 200, response.text


async def _spaces(client, session: dict[str, str]) -> list[dict]:
    response = await client.get('/me/cloud', headers=session)
    assert response.status_code == 200, response.text
    return list(response.json()['spaces'])


async def _make(client, session: dict[str, str], name: str, profile_id: str):
    return await client.post('/me/spaces', json={'name': name, 'profile_id': profile_id}, headers=session)


async def _standard(client, org: CloudOrg) -> dict:
    """The organisation's default profile, which a group with none of its own runs on."""
    overview = (await client.get(f'/portal/orgs/{org.org_id}/vm-profiles', headers=org.admin)).json()
    return next(p for p in overview['profiles'] if p['is_default'])


@pytest.fixture
async def legal(client, acme) -> dict:
    """Legal, on the organisation's default; it lists Large and Docker, and three spaces each. Ada is in it."""
    group = await acme.group('Legal')
    large = await _profile(client, acme, 'Large', memory_mib=8192, vcpus=4)
    docker = await _profile(client, acme, 'Docker box', docker=True, terminal=True)
    await _allow(client, acme, group, [large, docker], 3)
    ada, session = await acme.person('ada@acme.com', group)
    return {'group': group, 'large': large, 'docker': docker, 'ada': ada, 'session': session}


class TestTheDefaultSpace:
    async def test_a_person_in_a_group_nobody_edited_has_one_space_on_its_profile(self, client, acme):
        sales = await acme.group('Sales')
        max_id, session = await acme.person('max@acme.com', sales)
        standard = await _standard(client, acme)

        [default] = await _spaces(client, session)

        assert {k: default[k] for k in ('name', 'is_default', 'producer', 'profile', 'profile_note')} == {
            'name': 'Default',
            'is_default': True,
            'producer': f'person:{max_id}',
            'profile': {'id': standard['id'], 'name': standard['name']},
            'profile_note': None,
        }
        offered = (await client.get('/me/vm-profiles', headers=session)).json()
        assert (offered['max_spaces'], offered['spaces'], [p['id'] for p in offered['profiles']]) == (
            1,
            1,
            [standard['id']],
        )

    async def test_reading_twice_keeps_one_default(self, client, legal):
        first = await _spaces(client, legal['session'])
        again = await _spaces(client, legal['session'])

        assert [s['id'] for s in first] == [s['id'] for s in again]
        assert len(first) == 1

    async def test_two_first_reads_at_once_make_one_default(self, client, legal):
        both = await asyncio.gather(*(_spaces(client, legal['session']) for _ in range(4)))

        assert len({space['id'] for spaces in both for space in spaces}) == 1

    async def test_a_group_nobody_edited_refuses_a_second_with_a_reason_to_show(self, client, acme):
        sales = await acme.group('Sales')
        _, session = await acme.person('max@acme.com', sales)
        standard = await _standard(client, acme)

        refused = await _make(client, session, 'Second', standard['id'])

        assert refused.status_code == 409
        assert refused.json() == {
            'error': 'space_limit',
            'detail': 'Your group gives each person one space, your default one. Ask an admin for more.',
        }

    async def test_it_may_be_renamed_but_keeps_its_profile_and_is_never_deleted(self, client, legal):
        [default] = await _spaces(client, legal['session'])

        renamed = await client.patch(f'/me/spaces/{default["id"]}', json={'name': 'Main'}, headers=legal['session'])
        moved = await client.patch(
            f'/me/spaces/{default["id"]}', json={'profile_id': legal['large']}, headers=legal['session']
        )
        deleted = await client.delete(f'/me/spaces/{default["id"]}', headers=legal['session'])

        assert renamed.status_code == 200, renamed.text
        assert (renamed.json()['name'], renamed.json()['producer']) == ('Main', f'person:{legal["ada"]}')
        assert (moved.status_code, moved.json()['error']) == (409, 'default_space_profile')
        assert moved.json()['detail'].startswith("Your default space runs on your group's profile")
        assert (deleted.status_code, deleted.json()['error']) == (409, 'default_space_kept')
        assert [s['name'] for s in await _spaces(client, legal['session'])] == ['Main']

    async def test_it_follows_the_groups_profile(self, client, acme, legal):
        await client.put(
            f'/portal/orgs/{acme.org_id}/groups/{legal["group"]}/vm-profile',
            json={'profile_id': legal['large']},
            headers=acme.admin,
        )

        [default] = await _spaces(client, legal['session'])

        assert default['profile'] == {'id': legal['large'], 'name': 'Large'}


class TestASecondSpace:
    async def test_made_on_another_profile_seen_renamed_and_deleted(self, client, legal):
        """The ticket's "Done when", end to end."""
        made = await _make(client, legal['session'], 'Builds', legal['docker'])
        assert made.status_code == 201, made.text
        space = made.json()

        default, second = await _spaces(client, legal['session'])
        assert default['is_default'] and not second['is_default']
        assert second == space
        assert (second['name'], second['producer'], second['profile']) == (
            'Builds',
            f'space:{space["id"]}',
            {'id': legal['docker'], 'name': 'Docker box'},
        )

        renamed = await client.patch(f'/me/spaces/{space["id"]}', json={'name': 'CI'}, headers=legal['session'])
        assert renamed.status_code == 200, renamed.text
        assert [s['name'] for s in await _spaces(client, legal['session'])] == ['Default', 'CI']

        deleted = await client.delete(f'/me/spaces/{space["id"]}', headers=legal['session'])
        assert deleted.status_code == 204, deleted.text
        assert [s['id'] for s in await _spaces(client, legal['session'])] == [default['id']]

    async def test_the_new_space_form_offers_the_groups_own_first_then_the_listed(self, client, acme, legal):
        standard = await _standard(client, acme)
        await _make(client, legal['session'], 'Builds', legal['docker'])

        offered = (await client.get('/me/vm-profiles', headers=legal['session'])).json()

        assert (offered['group'], offered['max_spaces'], offered['spaces']) == (
            {'id': legal['group'], 'name': 'Legal'},
            3,
            2,
        )
        assert [(p['id'], p['is_group_profile']) for p in offered['profiles']] == [
            (standard['id'], True),
            (legal['large'], False),
            (legal['docker'], False),
        ]
        large, docker = offered['profiles'][1], offered['profiles'][2]
        assert (large['memory_mib'], large['vcpus'], large['docker'], large['terminal']) == (8192, 4, False, False)
        assert (docker['docker'], docker['terminal']) == (True, True)

    async def test_its_profile_may_be_repicked_among_those_offered(self, client, acme, legal):
        space = (await _make(client, legal['session'], 'Builds', legal['docker'])).json()
        standard = await _standard(client, acme)

        moved = await client.patch(
            f'/me/spaces/{space["id"]}', json={'profile_id': legal['large']}, headers=legal['session']
        )
        own = await client.patch(
            f'/me/spaces/{space["id"]}', json={'profile_id': standard['id']}, headers=legal['session']
        )

        assert moved.json()['profile'] == {'id': legal['large'], 'name': 'Large'}
        assert own.json()['profile'] == {'id': standard['id'], 'name': standard['name']}

    async def test_a_name_is_trimmed(self, client, legal):
        made = await _make(client, legal['session'], '  Builds  ', legal['large'])

        assert made.json()['name'] == 'Builds'


class TestWhatIsRefused:
    async def test_one_over_the_limit_with_a_reason_to_show(self, client, legal):
        for name in ('One', 'Two'):
            assert (await _make(client, legal['session'], name, legal['large'])).status_code == 201

        refused = await _make(client, legal['session'], 'Three', legal['large'])

        assert refused.status_code == 409
        assert refused.json() == {
            'error': 'space_limit',
            'detail': (
                'Your group lets each person keep 3 spaces, your default one included, and you have that many. '
                'Delete one to make another.'
            ),
        }
        assert len(await _spaces(client, legal['session'])) == 3

    async def test_making_several_at_once_never_passes_the_limit(self, client, legal):
        made = await asyncio.gather(*(_make(client, legal['session'], f'Space {n}', legal['large']) for n in range(6)))

        assert sorted(r.status_code for r in made) == [201, 201, 409, 409, 409, 409]
        assert len(await _spaces(client, legal['session'])) == 3

    async def test_a_profile_the_group_does_not_offer(self, client, acme, legal):
        unlisted = await _profile(client, acme, 'Unlisted')
        space = (await _make(client, legal['session'], 'Builds', legal['large'])).json()

        refused = await _make(client, legal['session'], 'Other', unlisted)
        moved = await client.patch(f'/me/spaces/{space["id"]}', json={'profile_id': unlisted}, headers=legal['session'])

        assert (refused.status_code, refused.json()) == (
            409,
            {'error': 'profile_not_offered', 'detail': 'Your group does not offer that profile for a space.'},
        )
        assert (moved.status_code, moved.json()['error']) == (409, 'profile_not_offered')

    async def test_another_organisations_profile(self, client, legal):
        globex = await CloudOrg(client, 'globex').create()
        theirs = await _profile(client, globex, 'Theirs')

        refused = await _make(client, legal['session'], 'Builds', theirs)

        assert (refused.status_code, refused.json()['error']) == (409, 'profile_not_offered')

    async def test_a_name_they_already_use_whatever_its_case(self, client, legal):
        space = (await _make(client, legal['session'], 'Builds', legal['large'])).json()

        again = await _make(client, legal['session'], 'bUILDS', legal['docker'])
        other = (await _make(client, legal['session'], 'Other', legal['large'])).json()
        rename = await client.patch(f'/me/spaces/{other["id"]}', json={'name': 'default'}, headers=legal['session'])
        own_case = await client.patch(f'/me/spaces/{space["id"]}', json={'name': 'BUILDS'}, headers=legal['session'])

        assert (again.status_code, again.json()) == (
            409,
            {'error': 'space_name_taken', 'detail': 'You already have a space called bUILDS.'},
        )
        assert (rename.status_code, rename.json()['error']) == (409, 'space_name_taken')
        # Its own name in another case is no clash.
        assert (own_case.status_code, own_case.json()['name']) == (200, 'BUILDS')

    async def test_somebody_else_may_use_the_same_name(self, client, acme, legal):
        _, max_session = await acme.person('max@acme.com', legal['group'])
        await _make(client, legal['session'], 'Builds', legal['large'])

        assert (await _make(client, max_session, 'Builds', legal['large'])).status_code == 201

    @pytest.mark.parametrize('name', ['', '   ', 'x' * 65, 'tab\there'])
    async def test_a_name_that_is_empty_too_long_or_holds_control_characters(self, client, legal, name):
        assert (await _make(client, legal['session'], name, legal['large'])).status_code == 422

    async def test_a_change_with_nothing_in_it(self, client, legal):
        space = (await _make(client, legal['session'], 'Builds', legal['large'])).json()

        assert (await client.patch(f'/me/spaces/{space["id"]}', json={}, headers=legal['session'])).status_code == 422

    async def test_a_group_that_runs_igni_only_on_computers_makes_no_cloud_space(self, client, acme, legal):
        await client.patch(f'/portal/groups/{legal["group"]}', json={'mode': 'local'}, headers=acme.admin)

        refused = await _make(client, legal['session'], 'Builds', legal['large'])

        assert (refused.status_code, refused.json()['error']) == (409, 'group_local_only')

    async def test_somebody_elses_space_is_not_found(self, client, acme, legal):
        _, max_session = await acme.person('max@acme.com', legal['group'])
        theirs = (await _make(client, max_session, 'Mine', legal['large'])).json()

        renamed = await client.patch(f'/me/spaces/{theirs["id"]}', json={'name': 'Taken'}, headers=legal['session'])
        deleted = await client.delete(f'/me/spaces/{theirs["id"]}', headers=legal['session'])

        assert (renamed.status_code, renamed.json()['error']) == (404, 'space_not_found')
        assert (deleted.status_code, deleted.json()['error']) == (404, 'space_not_found')
        assert [s['name'] for s in await _spaces(client, max_session)] == ['Default', 'Mine']

    async def test_an_apps_space_is_not_theirs_either(self, client, acme, legal):
        app = await acme.app()
        space = (await client.put(f'/apps/{app.client_id}/spaces/cust-1', headers=await acme.app_token(app))).json()

        refused = await client.delete(f'/me/spaces/{space["space_id"]}', headers=legal['session'])

        assert refused.status_code == 404

    async def test_only_a_persons_own_session_asks(self, client, acme, legal):
        app = await acme.app()
        vms = auth_header(JWTService().create_token(legal['ada'], org_id=acme.org_id, incarnation='membership-1'))

        for headers in (await acme.app_token(app), vms):
            assert (await client.get('/me/vm-profiles', headers=headers)).status_code == 403
            assert (await _make(client, headers, 'Builds', legal['large'])).status_code == 403
        assert (await client.post('/me/spaces', json={'name': 'x', 'profile_id': 'y'})).status_code == 401


class TestAProfileNoLongerOffered:
    async def test_the_space_runs_on_the_groups_own_and_says_why(self, client, acme, legal):
        space = (await _make(client, legal['session'], 'Big', legal['large'])).json()
        standard = await _standard(client, acme)

        await _allow(client, acme, legal['group'], [legal['docker']], 3)

        [_, shown] = await _spaces(client, legal['session'])
        assert shown['id'] == space['id']
        assert shown['profile'] == {'id': standard['id'], 'name': standard['name']}
        assert shown['profile_note'] == (
            f'Large is no longer offered to your group, so this space runs on {standard["name"]} from its next start.'
        )
        # And it takes no new space.
        assert (await _make(client, legal['session'], 'Bigger', legal['large'])).json()[
            'error'
        ] == 'profile_not_offered'

    async def test_offered_again_it_runs_on_it_again(self, client, acme, legal):
        await _make(client, legal['session'], 'Big', legal['large'])
        await _allow(client, acme, legal['group'], [], 3)
        await _allow(client, acme, legal['group'], [legal['large']], 3)

        [_, shown] = await _spaces(client, legal['session'])

        assert (shown['profile']['id'], shown['profile_note']) == (legal['large'], None)

    async def test_a_deleted_profile_leaves_the_space_on_the_groups_own(self, client, acme, legal):
        await _make(client, legal['session'], 'Big', legal['large'])
        standard = await _standard(client, acme)

        deleted = await client.delete(f'/portal/orgs/{acme.org_id}/vm-profiles/{legal["large"]}', headers=acme.admin)

        assert deleted.status_code == 204, deleted.text
        [_, shown] = await _spaces(client, legal['session'])
        assert shown['profile'] == {'id': standard['id'], 'name': standard['name']}
        assert shown['profile_note'] == f'The profile this space was on was deleted, so it runs on {standard["name"]}.'


class TestTheRecord:
    async def test_making_renaming_and_deleting_are_audited(self, client, legal):
        space = (await _make(client, legal['session'], 'Builds', legal['large'])).json()
        await client.patch(
            f'/me/spaces/{space["id"]}', json={'name': 'CI', 'profile_id': legal['docker']}, headers=legal['session']
        )
        await client.delete(f'/me/spaces/{space["id"]}', headers=legal['session'])

        rows = {row['method']: row for row in audit_rows(target_id=space['id'])}

        assert rows['POST']['detail'] == {'space_name': 'Builds', 'profile_id': legal['large']}
        assert rows['PATCH']['detail'] == {
            'space_name': {'from': 'Builds', 'to': 'CI'},
            'profile_id': {'from': legal['large'], 'to': legal['docker']},
        }
        assert rows['DELETE']['detail'] == {'space_name': 'CI', 'profile_id': legal['docker']}
        assert {row['target_type'] for row in rows.values()} == {'space'}

    async def test_the_cloud_answer_changes_its_etag_when_a_space_is_made(self, client, legal):
        before = await client.get('/me/cloud', headers=legal['session'])
        await _make(client, legal['session'], 'Builds', legal['large'])

        after = await client.get('/me/cloud', headers={**legal['session'], 'If-None-Match': before.headers['etag']})

        assert after.status_code == 200
        assert after.headers['etag'] != before.headers['etag']


class TestTheirData:
    async def test_their_export_lists_their_spaces(self, client, acme, legal):
        space = (await _make(client, legal['session'], 'Builds', legal['large'])).json()
        _, max_session = await acme.person('max@acme.com', legal['group'])
        await _make(client, max_session, 'Not hers', legal['large'])

        created = await CreatedThingsDB().things_they_created(org_id=acme.org_id, user_id=legal['ada'])

        assert sorted((s.name, s.vm_profile_id, s.is_default) for s in created.spaces) == [
            ('Builds', legal['large'], False),
            ('Default', None, True),
        ]
        assert space['id'] in {s.id for s in created.spaces}

    async def test_deleting_their_account_deletes_their_spaces(self, client, acme, legal):
        await _make(client, legal['session'], 'Builds', legal['large'])

        deleted = await client.delete('/portal/me', headers=legal['session'])

        assert deleted.status_code == 200, deleted.text
        created = await CreatedThingsDB().things_they_created(org_id=acme.org_id, user_id=legal['ada'])
        assert created.spaces == []

    async def test_erasing_them_deletes_their_spaces(self, client, acme, legal):
        await _make(client, legal['session'], 'Builds', legal['large'])

        erased = await client.post('/portal/erasure', json={'email': 'ada@acme.com'}, headers=acme.admin)

        assert erased.status_code == 200, erased.text
        created = await CreatedThingsDB().things_they_created(org_id=acme.org_id, user_id=legal['ada'])
        assert created.spaces == []
