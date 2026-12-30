"""A group lists the VM profiles its people may pick, and how many spaces they may keep (§12.9).

Besides the group's own profile, on which each of its people's default
space runs, an org admin lists the profiles they may pick for a further
space and how many spaces each may keep, the default one included. A
group nobody edited allows one space on its one profile.
"""

from __future__ import annotations

import pytest

from tests.cloud_world import CloudOrg, make_super_admin
from tests.conftest import audit_rows

pytestmark = pytest.mark.anyio

STANDARD_SHAPE = {'memory_mib': 4096, 'vcpus': 1, 'idle_before_pause_s': 60}


@pytest.fixture
async def acme(client) -> CloudOrg:
    return await CloudOrg(client).create()


async def _profile(client, org: CloudOrg, name: str, **settings: object) -> str:
    response = await client.post(
        f'/portal/orgs/{org.org_id}/vm-profiles', json={'name': name, **STANDARD_SHAPE, **settings}, headers=org.admin
    )
    assert response.status_code == 201, response.text
    return str(response.json()['id'])


def _space_profiles(org: CloudOrg, group_id: str) -> str:
    return f'/portal/orgs/{org.org_id}/groups/{group_id}/space-profiles'


async def _groups(client, org: CloudOrg) -> dict[str, dict]:
    response = await client.get(f'/portal/orgs/{org.org_id}/vm-profiles', headers=org.admin)
    assert response.status_code == 200, response.text
    return {group['id']: group for group in response.json()['groups']}


class TestAGroupNobodyEdited:
    async def test_allows_one_space_on_its_one_profile(self, client, acme):
        legal = await acme.group('Legal')
        await _profile(client, acme, 'Large')

        groups = await _groups(client, acme)

        assert {(g['max_spaces'], tuple(g['space_profile_ids'])) for g in groups.values()} == {(1, ())}
        assert legal in groups


class TestAnAdminSetsThem:
    async def test_two_more_profiles_and_three_spaces(self, client, acme):
        legal = await acme.group('Legal')
        large, docker = await _profile(client, acme, 'Large', memory_mib=8192), await _profile(
            client, acme, 'Docker', docker=True
        )

        response = await client.put(
            _space_profiles(acme, legal), json={'profile_ids': [large, docker], 'max_spaces': 3}, headers=acme.admin
        )

        assert response.status_code == 200, response.text
        assert response.json() == {
            'group_id': legal,
            'vm_profile_id': None,
            'space_profile_ids': [large, docker],
            'max_spaces': 3,
        }
        shown = (await _groups(client, acme))[legal]
        assert (sorted(shown['space_profile_ids']), shown['max_spaces']) == (sorted([large, docker]), 3)

    async def test_only_that_group_changes(self, client, acme):
        legal, sales = await acme.group('Legal'), await acme.group('Sales')
        large = await _profile(client, acme, 'Large')

        await client.put(
            _space_profiles(acme, legal), json={'profile_ids': [large], 'max_spaces': 2}, headers=acme.admin
        )

        untouched = (await _groups(client, acme))[sales]
        assert (untouched['space_profile_ids'], untouched['max_spaces']) == ([], 1)

    async def test_both_are_set_whole(self, client, acme):
        legal = await acme.group('Legal')
        large, docker = await _profile(client, acme, 'Large'), await _profile(client, acme, 'Docker')
        await client.put(
            _space_profiles(acme, legal), json={'profile_ids': [large, docker], 'max_spaces': 3}, headers=acme.admin
        )

        response = await client.put(
            _space_profiles(acme, legal), json={'profile_ids': [docker, docker], 'max_spaces': 2}, headers=acme.admin
        )

        assert response.status_code == 200, response.text
        assert (response.json()['space_profile_ids'], response.json()['max_spaces']) == ([docker], 2)
        shown = (await _groups(client, acme))[legal]
        assert (shown['space_profile_ids'], shown['max_spaces']) == ([docker], 2)

    async def test_an_empty_list_offers_only_the_groups_own(self, client, acme):
        legal = await acme.group('Legal')
        large = await _profile(client, acme, 'Large')
        await client.put(
            _space_profiles(acme, legal), json={'profile_ids': [large], 'max_spaces': 3}, headers=acme.admin
        )

        response = await client.put(_space_profiles(acme, legal), json={'max_spaces': 3}, headers=acme.admin)

        assert response.status_code == 200, response.text
        assert (await _groups(client, acme))[legal]['space_profile_ids'] == []

    async def test_it_is_audited(self, client, acme):
        legal = await acme.group('Legal')
        large = await _profile(client, acme, 'Large')

        await client.put(
            _space_profiles(acme, legal), json={'profile_ids': [large], 'max_spaces': 4}, headers=acme.admin
        )

        [row] = [row for row in audit_rows(route='/v1/portal/orgs/{org_id}/groups/{group_id}/space-profiles')]
        assert row['detail'] == {'space_profile_ids': [large], 'max_spaces': 4}
        assert (row['actor_user_id'], row['status_code']) == (acme.admin_id, 200)

    async def test_a_deleted_profile_leaves_the_list(self, client, acme):
        legal = await acme.group('Legal')
        large, docker = await _profile(client, acme, 'Large'), await _profile(client, acme, 'Docker')
        await client.put(
            _space_profiles(acme, legal), json={'profile_ids': [large, docker], 'max_spaces': 3}, headers=acme.admin
        )

        deleted = await client.delete(f'/portal/orgs/{acme.org_id}/vm-profiles/{large}', headers=acme.admin)

        assert deleted.status_code == 204, deleted.text
        assert (await _groups(client, acme))[legal]['space_profile_ids'] == [docker]


async def test_a_copy_of_a_group_keeps_its_spaces_settings(client, acme):
    legal = await acme.group('Legal')
    large = await _profile(client, acme, 'Large')
    await client.put(_space_profiles(acme, legal), json={'profile_ids': [large], 'max_spaces': 3}, headers=acme.admin)

    copy = await client.post(f'/portal/groups/{legal}/copy', json={'name': 'Legal 2'}, headers=acme.admin)

    assert copy.status_code == 201, copy.text
    copied = (await _groups(client, acme))[copy.json()['id']]
    assert (copied['space_profile_ids'], copied['max_spaces']) == ([large], 3)


class TestWhatIsRefused:
    @pytest.mark.parametrize('max_spaces', [0, 21, -1])
    async def test_a_limit_outside_one_to_twenty(self, client, acme, max_spaces):
        legal = await acme.group('Legal')

        response = await client.put(
            _space_profiles(acme, legal), json={'profile_ids': [], 'max_spaces': max_spaces}, headers=acme.admin
        )

        assert response.status_code == 422
        assert (await _groups(client, acme))[legal]['max_spaces'] == 1

    async def test_a_profile_the_organisation_does_not_have(self, client, acme):
        other = await CloudOrg(client, slug='other').create()
        theirs = await _profile(client, other, 'Theirs')
        legal = await acme.group('Legal')
        ours = await _profile(client, acme, 'Ours')

        response = await client.put(
            _space_profiles(acme, legal), json={'profile_ids': [ours, theirs], 'max_spaces': 3}, headers=acme.admin
        )

        assert response.status_code == 404
        assert response.json()['detail'] == 'VM profile not found'
        shown = (await _groups(client, acme))[legal]
        assert (shown['space_profile_ids'], shown['max_spaces']) == ([], 1)

    async def test_a_group_the_organisation_does_not_have(self, client, acme):
        response = await client.put(
            _space_profiles(acme, 'no-such-group'), json={'profile_ids': [], 'max_spaces': 2}, headers=acme.admin
        )

        assert response.status_code == 404
        assert response.json()['detail'] == 'Group not found'

    async def test_a_member_who_is_no_admin(self, client, acme):
        legal = await acme.group('Legal')
        _ada, ada = await acme.person('ada@acme.com', legal)

        response = await client.put(_space_profiles(acme, legal), json={'max_spaces': 5}, headers=ada)

        assert response.status_code == 403
        assert (await _groups(client, acme))[legal]['max_spaces'] == 1

    async def test_another_organisations_admin(self, client, acme):
        legal = await acme.group('Legal')
        other = await CloudOrg(client, slug='other').create()

        response = await client.put(_space_profiles(acme, legal), json={'max_spaces': 5}, headers=other.admin)

        assert response.status_code == 403
        assert (await _groups(client, acme))[legal]['max_spaces'] == 1

    async def test_another_organisations_group_through_ones_own(self, client, acme):
        other = await CloudOrg(client, slug='other').create()
        theirs = await other.group('Theirs')

        response = await client.put(_space_profiles(acme, theirs), json={'max_spaces': 5}, headers=acme.admin)

        assert response.status_code == 404
        assert (await _groups(client, other))[theirs]['max_spaces'] == 1


async def test_a_super_admin_sets_them_in_any_organisation(client, acme):
    legal = await acme.group('Legal')
    large = await _profile(client, acme, 'Large')
    other = await CloudOrg(client, slug='other').create()
    await make_super_admin(other.admin_id)

    response = await client.put(
        _space_profiles(acme, legal), json={'profile_ids': [large], 'max_spaces': 3}, headers=other.admin
    )

    assert response.status_code == 200, response.text
    assert (await _groups(client, acme))[legal]['max_spaces'] == 3
