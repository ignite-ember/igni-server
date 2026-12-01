"""An admin creates an account with a temporary password, which its person must replace at first sign-in."""

from __future__ import annotations

import logging

import bcrypt
import pytest
from sqlalchemy import create_engine, text

from app.api.base_v1.schema.auth import _validate_password_strength
from app.services.auth.temporary_passwords import LENGTH
from tests.conftest import (
    add_invited_member,
    add_member,
    audit_rows,
    auth_header,
    create_org,
    create_user,
    make_token,
    TEST_DB_URL_SYNC,
)

pytestmark = pytest.mark.anyio

_ROUTE = '/portal/team/accounts'


def _account(email: str) -> dict | None:
    """The `users` row for `email`, read synchronously: the client runs on another loop."""
    engine = create_engine(TEST_DB_URL_SYNC)
    try:
        with engine.connect() as conn:
            row = conn.execute(text('SELECT * FROM users WHERE email = :e'), {'e': email}).mappings().first()
            return dict(row) if row else None
    finally:
        engine.dispose()


def _memberships(org_id: str, *, user_id: str | None = None, email: str | None = None) -> list[dict]:
    engine = create_engine(TEST_DB_URL_SYNC)
    try:
        with engine.connect() as conn:
            rows = conn.execute(
                text(
                    'SELECT * FROM org_memberships WHERE org_id = :o '
                    'AND (user_id = :u OR lower(invited_email) = lower(:e))'
                ),
                {'o': org_id, 'u': user_id or '', 'e': email or ''},
            ).mappings()
            return [dict(r) for r in rows]
    finally:
        engine.dispose()


@pytest.fixture
async def acme(db):
    """An organisation owning `acme.io`, its admin, and a plain member."""
    await create_user(db, user_id='admin-1', email='admin@acme.io', full_name='Ada Admin')
    await create_user(db, user_id='member-1', email='member@acme.io', full_name='Mo Member')
    org = await create_org(db, owner_user_id='admin-1', slug='acme', display_name='Acme', domains=('acme.io',))
    await add_member(db, org_id=str(org.id), user_id='member-1', role='member')
    return org


def _admin_token(org) -> dict[str, str]:
    return auth_header(make_token('admin-1', org_id=str(org.id)))


class TestWhoMayCreate:
    async def test_an_admin_creates_an_account_in_their_own_organisation(self, client, acme):
        resp = await client.post(
            _ROUTE,
            json={'email': 'new@acme.io', 'full_name': 'Nia New', 'role': 'member'},
            headers=_admin_token(acme),
        )

        assert resp.status_code == 201, resp.text
        body = resp.json()
        account = _account('new@acme.io')
        assert account is not None
        assert body['user_id'] == account['user_id']
        assert body['email'] == 'new@acme.io'
        assert body['full_name'] == 'Nia New'
        assert body['role'] == 'member'
        assert body['status'] == 'active'
        assert body['assigned_by'] == 'admin-1'
        assert body['invitation_converted'] is False
        assert account['must_change_password'] is True
        assert account['auth_provider'] == 'email'
        assert account['is_super_admin'] is False
        [member] = _memberships(str(acme.id), user_id=account['user_id'])
        assert (member['status'], member['role']) == ('active', 'member')

    async def test_the_role_asked_for_is_the_role_given(self, client, acme):
        resp = await client.post(_ROUTE, json={'email': 'boss@acme.io', 'role': 'admin'}, headers=_admin_token(acme))

        assert resp.status_code == 201, resp.text
        assert resp.json()['role'] == 'admin'
        [member] = _memberships(str(acme.id), user_id=resp.json()['user_id'])
        assert member['role'] == 'admin'

    async def test_a_member_may_not(self, client, acme):
        resp = await client.post(
            _ROUTE,
            json={'email': 'new@acme.io', 'role': 'member'},
            headers=auth_header(make_token('member-1', org_id=str(acme.id))),
        )

        assert resp.status_code == 403
        assert resp.json()['detail'] == 'Admin access required'
        assert _account('new@acme.io') is None

    async def test_nobody_signed_in_may_not(self, client, acme):
        resp = await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'member'})

        assert resp.status_code == 401
        assert _account('new@acme.io') is None

    async def test_an_admin_of_another_organisation_cannot_create_on_this_ones_domain(self, client, db, acme):
        await create_user(db, user_id='other-admin', email='admin@globex.io')
        globex = await create_org(db, owner_user_id='other-admin', slug='globex', domains=('globex.io',))

        resp = await client.post(
            _ROUTE,
            json={'email': 'new@acme.io', 'role': 'member'},
            headers=auth_header(make_token('other-admin', org_id=str(globex.id))),
        )

        assert resp.status_code == 422
        assert resp.json()['detail'] == (
            "new@acme.io is not on one of this organisation's domains (globex.io). A super admin can add a domain."
        )
        assert _account('new@acme.io') is None


class TestWhatMayBeCreated:
    async def test_an_address_off_the_organisations_domains_is_refused(self, client, acme):
        resp = await client.post(_ROUTE, json={'email': 'x@elsewhere.io', 'role': 'member'}, headers=_admin_token(acme))

        assert resp.status_code == 422
        assert resp.json()['detail'] == (
            "x@elsewhere.io is not on one of this organisation's domains (acme.io). A super admin can add a domain."
        )
        assert _account('x@elsewhere.io') is None

    async def test_an_address_that_has_an_account_is_refused(self, client, acme):
        resp = await client.post(_ROUTE, json={'email': 'Member@ACME.io', 'role': 'member'}, headers=_admin_token(acme))

        assert resp.status_code == 409
        assert resp.json()['detail'] == (
            'member@acme.io already has an account. Reset their password from their row instead.'
        )

    async def test_an_unknown_role_is_refused(self, client, acme):
        resp = await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'owner'}, headers=_admin_token(acme))

        assert resp.status_code == 422
        assert resp.json()['detail'] == 'Invalid role. Must be one of: admin, member'
        assert _account('new@acme.io') is None

    async def test_the_address_is_stored_as_people_type_it_to_sign_in(self, client, acme):
        resp = await client.post(_ROUTE, json={'email': '  New@Acme.IO ', 'role': 'member'}, headers=_admin_token(acme))

        assert resp.status_code == 201, resp.text
        assert resp.json()['email'] == 'new@acme.io'
        assert _account('new@acme.io') is not None


class TestAPendingInvitation:
    async def test_becomes_the_account_with_the_role_asked_for(self, client, db, acme):
        invite = await add_invited_member(db, org_id=str(acme.id), email='new@acme.io', role='member')

        resp = await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'admin'}, headers=_admin_token(acme))

        assert resp.status_code == 201, resp.text
        assert resp.json()['invitation_converted'] is True
        account = _account('new@acme.io')
        assert account is not None
        [member] = _memberships(str(acme.id), user_id=account['user_id'], email='new@acme.io')
        assert member['id'] == invite.id
        assert (member['user_id'], member['status'], member['role']) == (account['user_id'], 'active', 'admin')

    async def test_leaves_nothing_pending_on_the_team_page(self, client, db, acme):
        await add_invited_member(db, org_id=str(acme.id), email='new@acme.io', role='member')
        await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'member'}, headers=_admin_token(acme))

        team = (await client.get('/portal/team', headers=_admin_token(acme))).json()['members']

        rows = [m for m in team if m['email'] == 'new@acme.io']
        assert [m['status'] for m in rows] == ['active']


class TestTheTemporaryPassword:
    async def test_is_returned_once_and_signs_in(self, client, acme):
        resp = await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'member'}, headers=_admin_token(acme))
        temporary = resp.json()['temporary_password']

        assert len(temporary) == LENGTH
        assert _validate_password_strength(temporary) == temporary
        assert resp.headers['cache-control'] == 'no-store, max-age=0'

        signed_in = await client.post('/sign-in', json={'email': 'new@acme.io', 'password': temporary})
        assert signed_in.status_code == 200, signed_in.text
        assert signed_in.json()['password_change_required'] is True

        team = await client.get('/portal/team', headers=_admin_token(acme))
        assert temporary not in team.text

    async def test_is_stored_only_as_a_bcrypt_hash(self, client, acme):
        resp = await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'member'}, headers=_admin_token(acme))
        temporary = resp.json()['temporary_password']

        stored = _account('new@acme.io')['hashed_password']
        assert stored != temporary
        assert temporary not in stored
        assert bcrypt.checkpw(temporary.encode(), stored.encode())

    async def test_differs_for_every_account(self, client, acme):
        first = await client.post(_ROUTE, json={'email': 'one@acme.io', 'role': 'member'}, headers=_admin_token(acme))
        second = await client.post(_ROUTE, json={'email': 'two@acme.io', 'role': 'member'}, headers=_admin_token(acme))

        assert first.json()['temporary_password'] != second.json()['temporary_password']

    async def test_is_never_logged(self, client, acme, caplog):
        caplog.set_level(logging.DEBUG)

        resp = await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'member'}, headers=_admin_token(acme))

        assert resp.status_code == 201
        assert resp.json()['temporary_password'] not in caplog.text
        assert f"Account {resp.json()['user_id']} created in org {acme.id} by admin-1" in caplog.messages


class TestTheAuditTrail:
    async def test_records_who_created_whom_and_not_the_password(self, client, acme):
        resp = await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'admin'}, headers=_admin_token(acme))
        body = resp.json()

        [row] = audit_rows(route='/v1/portal/team/accounts')
        assert row['method'] == 'POST'
        assert row['status_code'] == 201
        assert row['actor_user_id'] == 'admin-1'
        assert row['org_id'] == str(acme.id)
        assert (row['target_type'], row['target_id']) == ('user', body['user_id'])
        assert row['detail'] == {'role': 'admin', 'invitation_converted': False}
        assert body['temporary_password'] not in str(row)

    async def test_records_a_refused_attempt_too(self, client, acme):
        await client.post(_ROUTE, json={'email': 'x@elsewhere.io', 'role': 'member'}, headers=_admin_token(acme))

        [row] = audit_rows(route='/v1/portal/team/accounts')
        assert (row['status_code'], row['actor_user_id'], row['target_id']) == (422, 'admin-1', None)


class TestTheTeamList:
    async def test_says_who_has_not_chosen_a_password_yet(self, client, acme):
        created = await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'member'}, headers=_admin_token(acme))
        assert created.json()['must_change_password'] is True

        team = (await client.get('/portal/team', headers=_admin_token(acme))).json()['members']

        flags = {m['email']: m['must_change_password'] for m in team}
        assert flags == {'admin@acme.io': False, 'member@acme.io': False, 'new@acme.io': True}

    async def test_stops_saying_so_once_they_have(self, client, acme):
        created = await client.post(_ROUTE, json={'email': 'new@acme.io', 'role': 'member'}, headers=_admin_token(acme))
        temporary = created.json()['temporary_password']
        signed_in = await client.post('/sign-in', json={'email': 'new@acme.io', 'password': temporary})
        changed = await client.post(
            '/change-password',
            json={'current_password': temporary, 'new_password': 'Ch0sen-Passw0rd!'},
            headers=auth_header(signed_in.json()['access_token']),
        )
        assert changed.status_code == 200, changed.text

        team = (await client.get('/portal/team', headers=_admin_token(acme))).json()['members']

        assert [m['must_change_password'] for m in team if m['email'] == 'new@acme.io'] == [False]
