"""While an admin-issued password is unchanged, a session opens exactly one route: changing it.

Enforced in `Subjects.require_existing_user`, which every authenticated
request passes, so the sweep below walks the live router rather than a
list: a route added tomorrow is covered the day it is added.
"""

from __future__ import annotations

import asyncio
import uuid

import pytest
from sqlalchemy import create_engine, text

from app.api.base_v1.schema.auth import PasswordChangeRequired
from app.services.auth.otp_service import OTPService
from tests.conftest import add_member, auth_header, create_org, create_user_with_password, make_token, TEST_DB_URL_SYNC
from tests.test_a_deleted_user_cannot_come_back import _fill, _user_authenticated_routes, _VALID_REQUESTS

pytestmark = pytest.mark.anyio

_ABSOLUTE = 'http://test'
_TEMPORARY = 'Temp-Passw0rd!'
_REFUSAL = {'code': 'password_change_required', 'message': 'Choose a new password before you continue.'}

#: A route that has not answered by then is streaming to a session it admitted.
_ADMITTED_AFTER_SECONDS = 10

#: The one route a pending change leaves open.
_OPEN = ('POST', '/v1/change-password')


def _set_pending(user_id: str, pending: bool) -> None:
    engine = create_engine(TEST_DB_URL_SYNC)
    try:
        with engine.begin() as conn:
            conn.execute(
                text('UPDATE users SET must_change_password = :p WHERE user_id = :u'), {'p': pending, 'u': user_id}
            )
    finally:
        engine.dispose()


def _make_super_admin(user_id: str) -> None:
    """So the deployment-wide routes reach their session check too, rather than refusing a non-super-admin."""
    engine = create_engine(TEST_DB_URL_SYNC)
    try:
        with engine.begin() as conn:
            conn.execute(text('UPDATE users SET is_super_admin = true WHERE user_id = :u'), {'u': user_id})
    finally:
        engine.dispose()


@pytest.fixture
async def pending(db):
    """A member of an organisation, signed in, holding an admin-issued password."""
    user_id = f'pending-{uuid.uuid4().hex[:8]}'
    await create_user_with_password(db, _TEMPORARY, user_id=user_id, email='new@acme.io')
    _make_super_admin(user_id)
    await create_user_with_password(db, 'Adm1n-Passw0rd!', user_id='admin-1', email='admin@acme.io')
    org = await create_org(db, owner_user_id='admin-1', slug='acme', domains=('acme.io',))
    await add_member(db, org_id=str(org.id), user_id=user_id)
    _set_pending(user_id, True)
    return {'user_id': user_id, 'org_id': str(org.id), 'token': make_token(user_id, org_id=str(org.id))}


def _refusal_in(body: dict) -> bool:
    """The refusal, in FastAPI's shape or kept beside an SDK's error envelope."""
    return body.get('detail') == _REFUSAL or _REFUSAL['code'] in str(body)


class TestTheSweep:
    async def _answers(self, client, token: str) -> dict[tuple[str, str], tuple[int, dict | list | str]]:
        """Every user-authenticated route but the open one, asked with `token`."""
        answers: dict[tuple[str, str], tuple[int, dict | list | str]] = {}
        for method, path in _user_authenticated_routes():
            if (method, path) == _OPEN:
                continue
            request = _VALID_REQUESTS.get((method, path), {})
            try:
                response = await asyncio.wait_for(
                    client.request(
                        method,
                        _ABSOLUTE + _fill(path),
                        headers=auth_header(token),
                        json=request.get('json', {}),
                        params=request.get('params'),
                    ),
                    timeout=_ADMITTED_AFTER_SECONDS,
                )
            except TimeoutError:
                # Still answering: a stream that admitted the session.
                answers[(method, path)] = (200, 'still streaming')
                continue
            try:
                body = response.json()
            except ValueError:
                body = response.text
            answers[(method, path)] = (response.status_code, body)
        return answers

    async def test_every_route_that_admits_a_session_refuses_one_pending_a_change(self, client, pending):
        """Walked from the live router, so a route added later is covered the day it is added.

        A 401 is a route that takes no person's session at all (a platform's, a service's): the
        token is valid, so `Subjects` would have answered 403 had the route asked it.
        """
        assert _OPEN in _user_authenticated_routes()
        refused = await self._answers(client, pending['token'])

        wrong = [
            f'{method} {path} -> {status} {str(body)[:120]}'
            for (method, path), (status, body) in sorted(refused.items())
            if status != 401 and not (status == 403 and isinstance(body, dict) and _refusal_in(body))
        ]

        assert not wrong, (
            'these did not answer 403 password_change_required to a session whose password must be '
            'changed first:\n  ' + '\n  '.join(wrong) + '\n\nEvery route that trusts a user token must '
            'resolve it through `app.security.subject.Subjects.require_existing_user`.'
        )
        assert sum(1 for status, _ in refused.values() if status == 403) > 100

    async def test_a_super_admins_routes_say_why_rather_than_signing_them_out(self, client, pending):
        response = await client.get('/portal/clients', headers=auth_header(pending['token']))

        assert (response.status_code, response.json()) == (403, {'detail': _REFUSAL})

    async def test_the_refusal_is_the_documented_contract(self, client, pending):
        response = await client.get('/portal/me', headers=auth_header(pending['token']))

        assert response.status_code == 403
        assert response.json() == {'detail': _REFUSAL}
        assert PasswordChangeRequired().model_dump() == _REFUSAL

    async def test_the_cli_token_the_desktop_app_signs_in_with_is_refused(self, client, pending):
        response = await client.post(
            '/cli/token', json={'org_id': pending['org_id']}, headers=auth_header(pending['token'])
        )

        assert response.status_code == 403
        assert response.json() == {'detail': _REFUSAL}

    async def test_the_chat_path_is_refused(self, client, pending):
        response = await client.post(
            '/chat/completions',
            json={'model': 'any-model', 'messages': [{'role': 'user', 'content': 'hi'}]},
            headers=auth_header(pending['token']),
        )

        assert response.status_code == 403
        assert response.json()['detail'] == _REFUSAL

    async def test_the_control_once_changed_the_same_session_is_not_refused(self, client, pending):
        _set_pending(pending['user_id'], False)

        response = await client.get('/portal/me', headers=auth_header(pending['token']))

        assert response.status_code == 200, response.text


class TestSigningInSaysSo:
    async def test_a_password_sign_in_succeeds_and_reports_the_change(self, client, pending):
        response = await client.post('/sign-in', json={'email': 'new@acme.io', 'password': _TEMPORARY})

        assert response.status_code == 200, response.text
        assert set(response.json()) == {'access_token', 'token_type', 'password_change_required'}
        assert response.json()['password_change_required'] is True

    async def test_a_code_sign_in_reports_it_too(self, client, pending, monkeypatch):
        async def accept(self, purpose, email, code):
            return None

        monkeypatch.setattr(OTPService, '_require_code', accept)

        response = await client.post('/sign-in-with-code', json={'email': 'new@acme.io', 'code': '123456'})

        assert response.status_code == 200, response.text
        assert response.json()['password_change_required'] is True
        token = response.json()['access_token']
        refused = await client.get('/portal/me', headers=auth_header(token))
        assert (refused.status_code, refused.json()) == (403, {'detail': _REFUSAL})

    async def test_an_ordinary_sign_in_reports_no_change(self, client, pending):
        response = await client.post('/sign-in', json={'email': 'admin@acme.io', 'password': 'Adm1n-Passw0rd!'})

        assert response.status_code == 200, response.text
        assert response.json()['password_change_required'] is False
