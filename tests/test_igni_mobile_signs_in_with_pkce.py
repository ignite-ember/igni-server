"""igni mobile signs in through the customer's identity provider, as a public client with PKCE.

The phone app cannot finish on the portal's `/login`, so it starts
`/v1/auth/oidc` itself: its client id, its private-use redirect
(`sh.igni.mobile:/auth/callback`), and the S256 challenge of a verifier
it keeps. igni server runs the sign-in with the provider exactly as it
does for the portal, then asks the person to tap Continue on its own
page, then sends a one-time code to the app's redirect, and trades that
code for an igni session only against the verifier (SRV-3; the app's
half is APP-4). The Continue page has tests of its own:
`test_igni_mobile_signs_in_only_after_a_tap.py`.

What each part pins, because each, broken, signs in somebody it should not:

* the round trip, against a real OIDC provider on loopback
  (`tests/loopback_peers.py`), ends with a session the server accepts;
* an unregistered client, or any redirect but the registered one
  character for character, is refused before anything is sent anywhere;
* a refusal after the provider's round trip reaches the app on its
  redirect.

The code itself, redeemed only with the verifier, has its own file:
`test_igni_mobile_code_redeems_only_with_its_verifier.py`.
"""

from __future__ import annotations

from urllib.parse import parse_qs, urlsplit

import pytest

from app.api.base_v1.schema.oidc import OidcSignInState
from app.config import settings
from app.services.auth.jwt_service import JWTService
from app.services.auth.native_clients import IGNI_MOBILE, NativeClients
from app.services.auth.oauth_service import OAuthService
from app.services.auth.oidc import OidcClaims, OidcClient, OidcError
from tests.conftest import auth_header
from tests.igni_mobile_app import (
    AppPkce,
    authorize_query,
    deploy,
    landing,
    PERSON,
    REDIRECT,
    SERVER,
    ticket_on,
    token_form,
)
from tests.loopback_peers import StubIdentityProvider

pytestmark = pytest.mark.anyio


@pytest.fixture
def deployment(monkeypatch):
    deploy(monkeypatch)


@pytest.fixture
def idp(monkeypatch, deployment):
    """A real OIDC provider on loopback in place of the configured one."""
    with StubIdentityProvider(email=PERSON) as provider:
        monkeypatch.setattr(settings, 'oidc_issuer', provider.url)
        monkeypatch.setattr(settings, 'oidc_client_id', StubIdentityProvider.CLIENT_ID)
        monkeypatch.setattr(settings, 'oidc_client_secret', StubIdentityProvider.CLIENT_SECRET)
        yield provider


class TestTheRoundTrip:
    async def test_the_app_gets_its_code_on_its_redirect_after_the_tap_and_an_igni_session_for_it(self, client, idp):
        pkce = AppPkce()

        start = await client.get(f'/auth/oidc?{authorize_query(pkce)}', follow_redirects=False)
        assert start.status_code == 302, start.text
        to_idp = urlsplit(start.headers['location'])
        assert f'{to_idp.scheme}://{to_idp.netloc}' == idp.url

        # The person signs in at the provider, which sends the browser back
        # to igni server's own callback with a code bound to igni's nonce.
        idp_query = parse_qs(to_idp.query)
        code = idp.will_sign_in(nonce=idp_query['nonce'][0])
        back = await client.get(
            '/auth/oidc/callback', params={'code': code, 'state': idp_query['state'][0]}, follow_redirects=False
        )
        assert back.status_code == 200, back.text
        assert 'location' not in back.headers, 'nothing goes to the app before the tap'
        assert 'Continue to igni mobile' in back.text

        tapped = await client.post(
            '/auth/mobile/continue', data={'ticket': ticket_on(back.text)}, follow_redirects=False
        )
        assert tapped.status_code == 303, tapped.text
        where, returned = landing(tapped.headers['location'])
        assert where == REDIRECT, 'not the registered redirect'
        assert returned['state'] == ['app-state-1']
        assert set(returned) == {'code', 'state'}, 'the redirect carries a code, never the token'

        exchanged = await client.post('/auth/oidc/token', data=token_form(returned['code'][0], pkce))
        assert exchanged.status_code == 200, exchanged.text
        assert exchanged.headers['cache-control'].startswith('no-store')
        body = exchanged.json()
        assert body['token_type'] == 'Bearer'
        assert body['expires_in'] == 30 * 24 * 3600

        me = await client.get('/portal/me', headers=auth_header(body['access_token']))
        assert me.status_code == 200, me.text
        assert me.json()['email'] == PERSON
        assert JWTService().decode_token(body['access_token']).user_id, 'an igni session for igni server'

    async def test_the_provider_sees_igni_servers_redirect_and_challenge_not_the_apps(self, client, idp):
        """The customer's IdP registration does not change: igni is still the client there."""
        pkce = AppPkce()

        start = await client.get(f'/auth/oidc?{authorize_query(pkce)}', follow_redirects=False)

        sent = parse_qs(urlsplit(start.headers['location']).query)
        assert sent['redirect_uri'] == [f'{SERVER}/v1/auth/oidc/callback']
        assert sent['code_challenge_method'] == ['S256']
        assert sent['code_challenge'] != [pkce.challenge]
        assert sent['state'] != ['app-state-1']
        assert 'sh.igni.mobile' not in start.headers['location']


class TestTheClient:
    def test_igni_mobile_is_registered_with_one_private_use_scheme_redirect(self):
        registered = NativeClients().get(IGNI_MOBILE)

        assert registered is not None
        assert registered.redirect_uris == ['sh.igni.mobile:/auth/callback']
        assert set(type(registered).model_fields) == {
            'client_id',
            'name',
            'redirect_uris',
        }, 'a public client: nothing secret is registered for it'

    def test_the_redirect_does_not_depend_on_the_servers_host(self, monkeypatch):
        """One redirect on every deployment: the app is built once for every customer's domain."""
        monkeypatch.setattr(settings, 'public_base_url', 'https://igni.other-customer.test')
        assert NativeClients().get(IGNI_MOBILE).redirect_uris == [REDIRECT]

    def test_no_other_client_is_registered(self):
        assert [c.client_id for c in NativeClients().all()] == [IGNI_MOBILE]


class TestAnAuthorizationRequestIsCheckedBeforeAnythingIsSent:
    """Refused with a 400 and no `Location`: nothing goes to an unchecked redirect."""

    async def _refused(self, client, query: str) -> str:
        resp = await client.get(f'/auth/oidc?{query}', follow_redirects=False)
        assert resp.status_code == 400, resp.text
        assert 'location' not in resp.headers
        return resp.json()['detail']

    async def test_an_unregistered_client_is_refused(self, client, deployment):
        detail = await self._refused(client, authorize_query(AppPkce(), client_id='someone-else'))
        assert detail == 'This application is not registered to sign in here'

    @pytest.mark.parametrize(
        'redirect_uri',
        [
            # The scheme's other spellings: RFC 8252 §7.1 has one slash, and
            # the match is on the string, not on what it might mean.
            'sh.igni.mobile://auth/callback',
            'sh.igni.mobile:///auth/callback',
            'sh.igni.mobile:auth/callback',
            'SH.IGNI.MOBILE:/auth/callback',
            'sh.igni.mobile:/auth/callback/',
            'sh.igni.mobile:/auth/callbackx',
            'sh.igni.mobile:/auth/callback?next=https://evil.example',
            'sh.igni.mobile:/auth/callback#x',
            'sh.igni.mobile:/auth/other',
            # Another app's scheme, and the HTTPS redirect of the first design.
            'sh.igni.mobile.evil:/auth/callback',
            'com.evil.app:/auth/callback',
            'https://igni.acme.test/v1/auth/mobile/callback',
            'https://evil.example/auth/callback',
            'http://127.0.0.1:8080/auth/callback',
            '',
        ],
    )
    async def test_any_redirect_but_the_registered_one_is_refused(self, client, deployment, redirect_uri):
        detail = await self._refused(client, authorize_query(AppPkce(), redirect_uri=redirect_uri))
        assert detail == 'This redirect address is not registered for this application'

    @pytest.mark.parametrize(
        ('challenge', 'method'),
        [
            (None, None),
            ('from-the-app', 'S256'),
            (AppPkce().challenge, 'plain'),
            (AppPkce().challenge, None),
            (AppPkce().challenge[:-1], 'S256'),
            (AppPkce().challenge[:-1] + '+', 'S256'),
        ],
        # Named, since a challenge is random and CI's shards must collect the same names.
        ids=['missing', 'too short', 'plain', 'no method', 'a character short', 'not base64url'],
    )
    async def test_a_missing_plain_or_malformed_challenge_is_refused(self, client, deployment, challenge, method):
        query = authorize_query(AppPkce(), code_challenge=challenge, code_challenge_method=method)
        assert await self._refused(client, query) == 'A code_challenge with code_challenge_method S256 is required'

    async def test_only_the_code_flow_is_offered(self, client, deployment):
        detail = await self._refused(client, authorize_query(AppPkce(), response_type='token'))
        assert detail == 'Only response_type=code is supported'

    async def test_an_overlong_state_is_refused(self, client, deployment):
        detail = await self._refused(client, authorize_query(AppPkce(), state='s' * 1025))
        assert detail == 'state may be at most 1024 characters'

    async def test_a_redirect_without_a_client_is_not_taken_for_the_portals_sign_in(self, client, deployment):
        detail = await self._refused(client, authorize_query(AppPkce(), client_id=None))
        assert detail == 'client_id is required with redirect_uri'


class TestARefusedSignInIsHandedBackToTheApp:
    """After the state is known good, the app's browser sheet closes with an answer, not a JSON page.

    Straight to the redirect, with no Continue page: a refusal carries
    nothing an app that only claims the scheme could use.
    """

    async def _callback(self, client, monkeypatch, outcome) -> dict[str, list[str]]:
        async def _exchange(self, *, code, nonce, code_verifier):
            if isinstance(outcome, Exception):
                raise outcome
            return outcome

        monkeypatch.setattr(OidcClient, 'exchange', _exchange)
        native = AppPkce().authorization(state='app-state-2')
        state = await OAuthService().generate_state(OidcSignInState(nonce='n-1', pkce='v' * 43, native=native))
        resp = await client.get(f'/auth/oidc/callback?code=x&state={state}', follow_redirects=False)
        assert resp.status_code == 302, resp.text
        where, query = landing(resp.headers['location'])
        assert where == REDIRECT
        return query

    async def test_a_token_the_provider_gave_that_fails_validation(self, client, deployment, monkeypatch):
        query = await self._callback(client, monkeypatch, OidcError('nonce replayed'))
        assert query == {'error': ['access_denied'], 'error_description': ['Sign-in failed'], 'state': ['app-state-2']}

    async def test_an_identity_with_no_verified_address(self, client, deployment, monkeypatch):
        query = await self._callback(
            client, monkeypatch, OidcClaims(subject='s-1', email='someone@acme.test', email_verified=False)
        )
        assert query['error'] == ['access_denied']
        assert query['error_description'] == ['Your identity provider did not supply a verified email address']
        assert 'code' not in query
