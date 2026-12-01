"""An admin's action on a person names that person in the audit trail, so the activity feed can say who.

Inviting someone, moving them into or out of a group and making them a
super admin each record the person as the target (and, for a group move,
the group in the detail), rather than "someone".
"""

from __future__ import annotations

import pytest

from tests.conftest import add_member, audit_rows, auth_header, create_org, create_user, make_token


@pytest.fixture
async def acme(db) -> dict[str, str]:
    owner = await create_user(db, email='owner@acme.com', is_super_admin=True)
    org = await create_org(db, owner_user_id=str(owner.user_id), slug='acme', domains=('acme.com',))
    ada = await create_user(db, email='ada@acme.com')
    await add_member(db, str(org.id), str(ada.user_id))
    org_id = str(org.id)
    return {
        'org_id': org_id,
        'admin': auth_header(make_token(str(owner.user_id), org_id=org_id)),
        'ada': str(ada.user_id),
    }


def _row(method: str, route: str) -> dict:
    rows = [r for r in audit_rows() if r['method'] == method and r['route'] == route]
    assert rows, f'no audit row for {method} {route}'
    return rows[0]


async def test_an_invitation_names_the_invitee(client, acme) -> None:
    invited = await client.post(
        '/portal/team/invite', json={'email': 'bob@acme.com', 'role': 'member'}, headers=acme['admin']
    )
    bob = invited.json()['user_id']

    row = _row('POST', '/v1/portal/team/invite')

    assert invited.status_code == 201, invited.text
    assert (row['target_type'], row['target_id']) == ('user', bob)
    assert row['detail'] == {'person': bob, 'role': 'member'}


async def test_moving_a_person_into_a_group_names_them_and_the_group(client, acme) -> None:
    group = (await client.post('/portal/groups', json={'name': 'Legal'}, headers=acme['admin'])).json()['id']

    moved = await client.post(f'/portal/groups/{group}/members', json={'user_id': acme['ada']}, headers=acme['admin'])
    row = _row('POST', '/v1/portal/groups/{group_id}/members')

    assert moved.status_code == 200, moved.text
    assert (row['target_type'], row['target_id']) == ('user', acme['ada'])
    assert row['detail'] == {'person': acme['ada'], 'group_id': group}


async def test_taking_a_person_out_of_a_group_names_the_group_too(client, acme) -> None:
    group = (await client.post('/portal/groups', json={'name': 'Legal'}, headers=acme['admin'])).json()['id']
    await client.post(f'/portal/groups/{group}/members', json={'user_id': acme['ada']}, headers=acme['admin'])

    out = await client.delete(f'/portal/groups/{group}/members/{acme["ada"]}', headers=acme['admin'])
    row = _row('DELETE', '/v1/portal/groups/{group_id}/members/{user_id}')

    assert out.status_code == 204, out.text
    assert (row['target_type'], row['target_id']) == ('user', acme['ada'])
    assert row['detail'] == {'person': acme['ada'], 'group_id': group}


async def test_making_a_super_admin_names_the_person(client, acme) -> None:
    made = await client.post('/portal/super-admins', json={'email': 'ada@acme.com'}, headers=acme['admin'])
    row = _row('POST', '/v1/portal/super-admins')

    assert made.status_code == 200, made.text
    assert (row['target_type'], row['target_id']) == ('user', acme['ada'])
