"""igni mobile's code is worth an igni session only to the app that asked for it, with its verifier.

The code reaches the app on its private-use redirect,
`sh.igni.mobile:/auth/callback`, which any app can register. So the code
alone is worth nothing: `POST /v1/auth/oidc/token` trades it for the
session only with the PKCE verifier whose S256 challenge the app sent
when it started, for the client and redirect it was issued to, once
(SRV-3). The rest of the sign-in is in
`test_igni_mobile_signs_in_with_pkce.py` and
`test_igni_mobile_signs_in_only_after_a_tap.py`.

What each test pins, because each, broken, lets a caught code in:

* the verifier redeems the code, and a wrong, missing or borrowed one
  does not and spends it;
* the code redeems once, only for its client and redirect;
* a portal handoff code is not a native code.
"""

from __future__ import annotations

from urllib.parse import parse_qs, urlsplit

import pytest

from app.db.redis.auth_handoff import AuthHandoffDB
from app.services.auth.native_sign_in import NativeSignIn
from tests.igni_mobile_app import AppPkce, deploy, token_form

pytestmark = pytest.mark.anyio


@pytest.fixture
def deployment(monkeypatch):
    deploy(monkeypatch)


async def _code_for(token: str, pkce: AppPkce) -> str:
    """A code as the Continue tap mints one, for `token`, bound to `pkce`'s challenge."""
    redirect = await NativeSignIn().redirect_with_code(pkce.authorization(), token)
    return parse_qs(urlsplit(redirect).query)['code'][0]


class TestTheCodeIsWorthSomethingOnlyToTheAppThatAskedForIt:
    _TOKEN = 'the-session-the-callback-issued'

    async def _refusal(self, client, form: dict[str, str]) -> dict[str, str]:
        resp = await client.post('/auth/oidc/token', data=form)
        assert resp.status_code in (400, 401), resp.text
        assert resp.headers['cache-control'].startswith('no-store')
        return resp.json()

    async def test_the_verifier_redeems_it_for_the_session(self, client, deployment):
        pkce = AppPkce()
        resp = await client.post('/auth/oidc/token', data=token_form(await _code_for(self._TOKEN, pkce), pkce))

        assert resp.status_code == 200, resp.text
        assert resp.json() == {'access_token': self._TOKEN, 'token_type': 'Bearer', 'expires_in': 2592000}

    async def test_a_wrong_verifier_is_refused_and_spends_the_code(self, client, deployment):
        pkce = AppPkce()
        code = await _code_for(self._TOKEN, pkce)

        wrong = await self._refusal(client, token_form(code, pkce, code_verifier=AppPkce().verifier))
        assert wrong == {
            'error': 'invalid_grant',
            'error_description': 'code_verifier does not match the code challenge',
        }
        retried = await self._refusal(client, token_form(code, pkce))
        assert retried == {
            'error': 'invalid_grant',
            'error_description': 'this code is not valid; it may have expired or been used',
        }

    async def test_no_verifier_is_refused(self, client, deployment):
        pkce = AppPkce()
        body = await self._refusal(client, token_form(await _code_for(self._TOKEN, pkce), pkce, code_verifier=None))
        assert body == {
            'error': 'invalid_grant',
            'error_description': 'code_verifier does not match the code challenge',
        }

    async def test_the_challenge_itself_is_not_a_verifier(self, client, deployment):
        pkce = AppPkce()
        code = await _code_for(self._TOKEN, pkce)
        body = await self._refusal(client, token_form(code, pkce, code_verifier=pkce.challenge))
        assert body['error'] == 'invalid_grant'

    async def test_another_redirect_is_refused(self, client, deployment):
        pkce = AppPkce()
        code = await _code_for(self._TOKEN, pkce)
        body = await self._refusal(client, token_form(code, pkce, redirect_uri='sh.igni.mobile:/auth/other'))
        assert body == {
            'error': 'invalid_grant',
            'error_description': 'redirect_uri does not match the one the code was issued for',
        }

    async def test_an_unregistered_client_is_refused(self, client, deployment):
        pkce = AppPkce()
        resp = await client.post(
            '/auth/oidc/token', data=token_form(await _code_for(self._TOKEN, pkce), pkce, client_id='someone-else')
        )
        assert resp.status_code == 401
        assert resp.json() == {
            'error': 'invalid_client',
            'error_description': 'this client is not registered to sign in here',
        }

    async def test_a_code_redeems_once(self, client, deployment):
        pkce = AppPkce()
        code = await _code_for(self._TOKEN, pkce)

        first = await client.post('/auth/oidc/token', data=token_form(code, pkce))
        second = await client.post('/auth/oidc/token', data=token_form(code, pkce))

        assert (first.status_code, second.status_code) == (200, 400)
        assert second.json()['error'] == 'invalid_grant'

    async def test_a_portal_handoff_code_is_not_a_native_code(self, client, deployment):
        """The two stores are apart: the portal's code redeems without a verifier, this endpoint's never does."""
        pkce = AppPkce()
        from_portal = await AuthHandoffDB().issue(self._TOKEN)

        body = await self._refusal(client, token_form(from_portal, pkce))

        assert body == {
            'error': 'invalid_grant',
            'error_description': 'this code is not valid; it may have expired or been used',
        }

    async def test_only_the_authorization_code_grant_is_served(self, client, deployment):
        pkce = AppPkce()
        body = await self._refusal(client, token_form('x', pkce, grant_type='refresh_token'))
        assert body == {'error': 'unsupported_grant_type', 'error_description': 'grant_type must be authorization_code'}

    async def test_a_request_with_no_grant_type_is_refused(self, client, deployment):
        body = await self._refusal(client, {'code': 'x'})
        assert body == {'error': 'invalid_request', 'error_description': 'grant_type is required'}
