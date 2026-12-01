"""An admin issues a member a new temporary password: their sessions end and they must choose their own."""

from __future__ import annotations

from datetime import datetime
import logging

import bcrypt
import pytest
from sqlalchemy import create_engine, text

from tests.conftest import (
    add_invited_member,
    add_member,
    audit_rows,
    auth_header,
    create_org,
    create_user,
    create_user_with_password,
    make_token,
    TEST_DB_URL_SYNC,
)

pytestmark = pytest.mark.anyio

_OLD_PASSWORD = 'Old-Passw0rd!'


def _route(user_id: str) -> str:
    return f'/portal/team/{user_id}/reset-password'


def _account(user_id: str) -> dict:
    engine = create_engine(TEST_DB_URL_SYNC)
    try:
        with engine.connect() as conn:
            return dict(conn.execute(text('SELECT * FROM users WHERE user_id = :u'), {'u': user_id}).mappings().one())
    finally:
        engine.dispose()


@pytest.fixture
async def acme(db):
    """An organisation owning `acme.io`, its admin, and a member with a password of their own."""
    await create_user(db, user_id='admin-1', email='admin@acme.io')
    await create_user_with_password(db, _OLD_PASSWORD, user_id='member-1', email='member@acme.io')
    org = await create_org(db, owner_user_id='admin-1', slug='acme', domains=('acme.io',))
    await add_member(db, org_id=str(org.id), user_id='member-1', role='member')
    return org


def _admin_token(org) -> dict[str, str]:
    return auth_header(make_token('admin-1', org_id=str(org.id)))


class TestWhoMayReset:
    async def test_an_admin_resets_a_member_of_their_organisation(self, client, acme):
        resp = await client.post(_route('member-1'), headers=_admin_token(acme))

        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert set(body) == {'user_id', 'temporary_password', 'tokens_valid_after'}
        assert body['user_id'] == 'member-1'
        account = _account('member-1')
        assert account['must_change_password'] is True
        assert bcrypt.checkpw(body['temporary_password'].encode(), account['hashed_password'].encode())
        assert body['temporary_password'] not in account['hashed_password']
        assert resp.headers['cache-control'] == 'no-store, max-age=0'

    async def test_a_member_may_not(self, client, db, acme):
        await create_user(db, user_id='member-2', email='other@acme.io')
        await add_member(db, org_id=str(acme.id), user_id='member-2', role='member')

        resp = await client.post(_route('member-1'), headers=auth_header(make_token('member-2', org_id=str(acme.id))))

        assert resp.status_code == 403
        assert resp.json()['detail'] == 'Admin access required'
        assert _account('member-1')['must_change_password'] is False

    async def test_an_admin_of_another_organisation_may_not(self, client, db, acme):
        await create_user(db, user_id='other-admin', email='admin@globex.io')
        globex = await create_org(db, owner_user_id='other-admin', slug='globex', domains=('globex.io',))

        resp = await client.post(
            _route('member-1'), headers=auth_header(make_token('other-admin', org_id=str(globex.id)))
        )

        assert resp.status_code == 404
        assert resp.json()['detail'] == 'Member not found'
        assert _account('member-1')['must_change_password'] is False

    async def test_not_their_own(self, client, acme):
        resp = await client.post(_route('admin-1'), headers=_admin_token(acme))

        assert resp.status_code == 400
        assert resp.json()['detail'] == 'Cannot reset your own password here; change it instead'
        assert _account('admin-1')['must_change_password'] is False


class TestWhomItReaches:
    async def test_not_an_invitation_nobody_has_claimed(self, client, db, acme):
        invite = await add_invited_member(db, org_id=str(acme.id), email='later@acme.io')

        resp = await client.post(_route(str(invite.user_id)), headers=_admin_token(acme))

        assert resp.status_code == 404
        assert resp.json()['detail'] == 'Member not found'

    async def test_not_somebody_whose_provider_keeps_their_password(self, client, db, acme):
        await create_user(db, user_id='sso-1', email='sso@acme.io', auth_provider='oidc')
        await add_member(db, org_id=str(acme.id), user_id='sso-1')

        resp = await client.post(_route('sso-1'), headers=_admin_token(acme))

        assert resp.status_code == 409
        assert resp.json()['detail'] == 'sso@acme.io signs in with oidc, so igni keeps no password for them.'
        assert _account('sso-1')['must_change_password'] is False


class TestWhatItEnds:
    async def test_every_session_they_hold(self, client, acme):
        before = make_token('member-1', org_id=str(acme.id))
        assert (await client.get('/portal/me', headers=auth_header(before))).status_code == 200

        resp = await client.post(_route('member-1'), headers=_admin_token(acme))

        assert resp.status_code == 200
        refused = await client.get('/portal/me', headers=auth_header(before))
        assert refused.status_code == 401
        assert refused.json()['detail'] == 'Invalid or expired token'
        watermark = datetime.fromisoformat(resp.json()['tokens_valid_after'])
        assert _account('member-1')['tokens_valid_after'] == watermark

    async def test_the_old_password(self, client, acme):
        resp = await client.post(_route('member-1'), headers=_admin_token(acme))

        old = await client.post('/sign-in', json={'email': 'member@acme.io', 'password': _OLD_PASSWORD})
        assert old.status_code == 401

        new = await client.post(
            '/sign-in', json={'email': 'member@acme.io', 'password': resp.json()['temporary_password']}
        )
        assert new.status_code == 200, new.text
        assert new.json()['password_change_required'] is True


class TestTheRecord:
    async def test_the_audit_row_names_the_member_and_not_the_password(self, client, acme):
        resp = await client.post(_route('member-1'), headers=_admin_token(acme))

        [row] = audit_rows(route='/v1/portal/team/{user_id}/reset-password')
        assert (row['method'], row['status_code']) == ('POST', 200)
        assert (row['actor_user_id'], row['org_id']) == ('admin-1', str(acme.id))
        assert (row['target_type'], row['target_id']) == ('user', 'member-1')
        assert resp.json()['temporary_password'] not in str(row)

    async def test_the_password_is_never_logged(self, client, acme, caplog):
        caplog.set_level(logging.DEBUG)

        resp = await client.post(_route('member-1'), headers=_admin_token(acme))

        assert resp.json()['temporary_password'] not in caplog.text
        assert f'Password reset for member-1 in org {acme.id} by admin-1' in caplog.messages
