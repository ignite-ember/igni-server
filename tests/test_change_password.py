"""Choosing one's own password: the route a pending change leaves open, and what it ends."""

from __future__ import annotations

import bcrypt
import pytest
from sqlalchemy import create_engine, text

from tests.conftest import (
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

_TEMPORARY = 'Temp-Passw0rd!'
_CHOSEN = 'Ch0sen-Passw0rd!'
_ROUTE = '/change-password'


def _account(user_id: str) -> dict:
    engine = create_engine(TEST_DB_URL_SYNC)
    try:
        with engine.connect() as conn:
            return dict(conn.execute(text('SELECT * FROM users WHERE user_id = :u'), {'u': user_id}).mappings().one())
    finally:
        engine.dispose()


def _set_pending(user_id: str) -> None:
    engine = create_engine(TEST_DB_URL_SYNC)
    try:
        with engine.begin() as conn:
            conn.execute(text('UPDATE users SET must_change_password = true WHERE user_id = :u'), {'u': user_id})
    finally:
        engine.dispose()


@pytest.fixture
async def pending(db):
    """A member holding an admin-issued password, and the session they signed in with."""
    await create_user(db, user_id='admin-1', email='admin@acme.io')
    await create_user_with_password(db, _TEMPORARY, user_id='new-1', email='new@acme.io')
    org = await create_org(db, owner_user_id='admin-1', slug='acme', domains=('acme.io',))
    await add_member(db, org_id=str(org.id), user_id='new-1')
    _set_pending('new-1')
    return make_token('new-1', org_id=str(org.id))


async def _change(client, token: str, *, current: str = _TEMPORARY, new: str = _CHOSEN):
    return await client.post(
        _ROUTE, json={'current_password': current, 'new_password': new}, headers=auth_header(token)
    )


class TestRefusals:
    async def test_the_wrong_current_password(self, client, pending):
        resp = await _change(client, pending, current='Not-The-0ne!')

        assert resp.status_code == 403
        assert resp.json() == {'detail': 'Your current password is not right.'}
        assert _account('new-1')['must_change_password'] is True

    @pytest.mark.parametrize(
        'weak,why',
        [
            ('Sh0rt!', 'Password must be at least 8 characters'),
            ('alllower-1!', 'Password must contain at least one uppercase letter'),
            ('ALLUPPER-1!', 'Password must contain at least one lowercase letter'),
            ('No-Digits-Here!', 'Password must contain at least one digit'),
            ('NoSymbols123', 'Password must contain at least one special character'),
        ],
    )
    async def test_a_password_the_strength_rules_refuse(self, client, pending, weak, why):
        resp = await _change(client, pending, new=weak)

        assert resp.status_code == 422
        assert resp.json()['detail'][0]['msg'] == f'Value error, {why}'
        assert _account('new-1')['must_change_password'] is True

    async def test_keeping_the_temporary_password(self, client, pending):
        resp = await _change(client, pending, new=_TEMPORARY)

        assert resp.status_code == 422
        assert resp.json() == {'detail': 'Choose a password different from the one you signed in with.'}
        assert _account('new-1')['must_change_password'] is True

    async def test_nobody_signed_in(self, client, pending):
        resp = await client.post(_ROUTE, json={'current_password': _TEMPORARY, 'new_password': _CHOSEN})

        assert resp.status_code == 401
        assert _account('new-1')['must_change_password'] is True

    async def test_a_withdrawn_session(self, client, pending, db):
        engine = create_engine(TEST_DB_URL_SYNC)
        try:
            with engine.begin() as conn:
                conn.execute(
                    text("UPDATE users SET tokens_valid_after = now() + interval '1 hour' WHERE user_id = 'new-1'")
                )
        finally:
            engine.dispose()

        resp = await _change(client, pending)

        assert resp.status_code == 401
        assert resp.json() == {'detail': 'Invalid or expired token'}
        assert _account('new-1')['must_change_password'] is True


class TestSuccess:
    async def test_lifts_the_change_and_stores_only_a_hash(self, client, pending):
        resp = await _change(client, pending)

        assert resp.status_code == 200, resp.text
        account = _account('new-1')
        assert account['must_change_password'] is False
        assert bcrypt.checkpw(_CHOSEN.encode(), account['hashed_password'].encode())
        assert _CHOSEN not in account['hashed_password']

    async def test_returns_a_fresh_session_that_opens_everything(self, client, pending):
        resp = await _change(client, pending)

        body = resp.json()
        assert set(body) == {'access_token', 'token_type', 'password_change_required'}
        assert body['password_change_required'] is False
        me = await client.get('/portal/me', headers=auth_header(body['access_token']))
        assert me.status_code == 200, me.text
        assert me.json()['user_id'] == 'new-1'

    async def test_ends_every_session_signed_in_with_the_temporary_password(self, client, pending):
        """Whoever else saw the temporary password must not keep a session that now opens everything."""
        await _change(client, pending)

        old = await client.get('/portal/me', headers=auth_header(pending))
        assert (old.status_code, old.json()) == (401, {'detail': 'Invalid or expired token'})
        assert _account('new-1')['tokens_valid_after'] is not None

    async def test_signs_in_with_the_new_password_and_not_the_temporary_one(self, client, pending):
        await _change(client, pending)

        new = await client.post('/sign-in', json={'email': 'new@acme.io', 'password': _CHOSEN})
        assert new.status_code == 200, new.text
        assert new.json()['password_change_required'] is False

        old = await client.post('/sign-in', json={'email': 'new@acme.io', 'password': _TEMPORARY})
        assert old.status_code == 401

    async def test_works_for_somebody_with_no_change_pending(self, client, db):
        await create_user_with_password(db, _TEMPORARY, user_id='plain-1', email='plain@acme.io')

        resp = await _change(client, make_token('plain-1'))

        assert resp.status_code == 200, resp.text
        assert bcrypt.checkpw(_CHOSEN.encode(), _account('plain-1')['hashed_password'].encode())

    async def test_is_in_the_audit_trail_without_either_password(self, client, pending):
        await _change(client, pending)

        [row] = audit_rows(route='/v1/change-password')
        assert (row['method'], row['status_code'], row['actor_user_id']) == ('POST', 200, 'new-1')
        assert row['actor_email'] == 'new@acme.io'
        assert _TEMPORARY not in str(row)
        assert _CHOSEN not in str(row)
