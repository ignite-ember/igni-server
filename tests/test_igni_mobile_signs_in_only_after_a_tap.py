"""igni mobile gets its code only after the person taps Continue on igni server's own page.

Any app can register igni mobile's scheme, `sh.igni.mobile:`, or start a
sign-in of its own while naming igni mobile. PKCE keeps the first from
redeeming a code it catches; it does nothing against the second, which
has a verifier of its own. If the callback sent the code straight to the
scheme, an identity provider that signs the person in without asking
would hand that app a session with nobody seeing anything
(RFC 8252 §8.6). So the callback shows a Continue to igni mobile page,
and the code is minted only when its button is posted (SRV-3).

What each test pins, because each, broken, lets a session out unseen:

* the callback answers with the page and sends nothing to the app, and
  no code exists until the tap;
* the page runs no script and cannot be framed, so nothing but a person
  submits it;
* the ticket in its form is spent by the tap and expires, and is no code.
"""

from __future__ import annotations

import re

import pytest
import redis.asyncio as aioredis

from app.api.base_v1.schema.oidc import OidcSignInState
from app.config import settings
from app.db.redis.keys import key
from app.db.redis.native_sign_in_codes import NativeSignInCodeDB, TICKET_TTL_SECONDS
from app.db.redis.sealed import digest
from app.services.auth.native_continue_page import continue_page
from app.services.auth.oauth_service import OAuthService
from app.services.auth.oidc import OidcClaims, OidcClient
from tests.igni_mobile_app import AppPkce, deploy, landing, REDIRECT, SERVER, ticket_on, token_form

pytestmark = pytest.mark.anyio

PERSON = 'tap.person@acme.test'

_CSP = (
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' sh.igni.mobile:; "
    "frame-ancestors 'none'; base-uri 'none'"
)


@pytest.fixture
def deployment(monkeypatch):
    deploy(monkeypatch)


@pytest.fixture
def silent_provider(monkeypatch, deployment):
    """An identity provider that signs `PERSON` in without asking, as one with an open session does."""

    async def _exchange(self, *, code, nonce, code_verifier):
        return OidcClaims(subject='s-tap', email=PERSON, email_verified=True)

    monkeypatch.setattr(OidcClient, 'exchange', _exchange)


@pytest.fixture
def minted(monkeypatch) -> list[str]:
    """Every code minted, in order."""
    codes: list[str] = []
    issue = NativeSignInCodeDB.issue

    async def _issue(self, record):
        code = await issue(self, record)
        codes.append(code)
        return code

    monkeypatch.setattr(NativeSignInCodeDB, 'issue', _issue)
    return codes


async def _callback(client, pkce: AppPkce):
    """The browser back from the provider at igni server's callback, for a sign-in igni mobile started."""
    state = await OAuthService().generate_state(
        OidcSignInState(nonce='n-tap', pkce='v' * 43, native=pkce.authorization(state='app-state-3'))
    )
    return await client.get(f'/auth/oidc/callback?code=x&state={state}', follow_redirects=False)


async def _tap(client, ticket: str):
    return await client.post('/auth/mobile/continue', data={'ticket': ticket}, follow_redirects=False)


class TestTheCallbackAsksFirst:
    async def test_the_callback_shows_igni_servers_page_and_sends_nothing_to_the_app(
        self, client, silent_provider, minted
    ):
        page = await _callback(client, AppPkce())

        assert page.status_code == 200, page.text
        assert page.headers['content-type'].startswith('text/html')
        assert 'location' not in page.headers
        assert 'sh.igni.mobile' not in page.text, 'the page does not link to the app'
        assert minted == [], 'no code exists before the tap'

    async def test_the_page_names_the_account_and_the_app(self, client, silent_provider):
        page = await _callback(client, AppPkce())

        assert f'You are signed in as <span class="account">{PERSON}</span>.' in page.text
        assert '<button type="submit">Continue to igni mobile</button>' in page.text
        assert 'If you did not just open igni mobile to sign in, close this page instead.' in page.text

    async def test_the_page_runs_no_script_and_cannot_be_framed(self, client, silent_provider):
        page = await _callback(client, AppPkce())

        assert page.headers['content-security-policy'] == _CSP
        assert page.headers['x-frame-options'] == 'DENY'
        assert page.headers['referrer-policy'] == 'no-referrer'
        assert page.headers['cache-control'].startswith('no-store')
        assert '<script' not in page.text.lower()
        assert not re.search(r'\son[a-z]+\s*=', page.text, re.IGNORECASE), 'no inline event handlers'

    async def test_its_one_form_posts_the_ticket_back_to_igni_server(self, client, silent_provider):
        page = await _callback(client, AppPkce())

        assert page.text.count('<form') == 1
        assert f'<form method="post" action="{SERVER}/v1/auth/mobile/continue">' in page.text
        assert ticket_on(page.text)


class TestTheTapHandsTheSignInToTheApp:
    async def test_the_tap_mints_a_code_and_sends_it_with_the_apps_state_to_its_redirect(
        self, client, silent_provider, minted
    ):
        pkce = AppPkce()
        page = await _callback(client, pkce)

        tapped = await _tap(client, ticket_on(page.text))

        assert tapped.status_code == 303, tapped.text
        where, query = landing(tapped.headers['location'])
        assert where == REDIRECT
        assert query == {'code': minted, 'state': ['app-state-3']}
        exchanged = await client.post('/auth/oidc/token', data=token_form(minted[0], pkce))
        assert exchanged.status_code == 200, exchanged.text

    async def test_a_ticket_is_spent_by_its_tap(self, client, silent_provider, minted):
        ticket = ticket_on((await _callback(client, AppPkce())).text)

        first = await _tap(client, ticket)
        second = await _tap(client, ticket)

        assert (first.status_code, second.status_code) == (303, 400)
        assert 'location' not in second.headers
        assert '<h1>This sign-in has expired</h1>' in second.text
        assert len(minted) == 1, 'one tap, one code'

    @pytest.mark.parametrize('ticket', ['', 'made-up-ticket'])
    async def test_an_unknown_or_missing_ticket_gets_the_expired_page(self, client, deployment, ticket, minted):
        resp = await _tap(client, ticket)

        assert resp.status_code == 400
        assert 'location' not in resp.headers
        assert '<h1>This sign-in has expired</h1>' in resp.text
        assert resp.headers['x-frame-options'] == 'DENY'
        assert minted == []

    async def test_a_ticket_expires_within_minutes(self, client, silent_provider):
        ticket = ticket_on((await _callback(client, AppPkce())).text)

        redis = aioredis.from_url(settings.redis_url, decode_responses=True)
        try:
            ttl = await redis.ttl(key('native_sign_in_ticket', digest(ticket)))
        finally:
            await redis.aclose()

        assert 0 < ttl <= TICKET_TTL_SECONDS == 300


class TestATicketIsNoCode:
    async def test_a_ticket_is_not_redeemed_at_the_token_endpoint(self, client, silent_provider):
        pkce = AppPkce()
        ticket = ticket_on((await _callback(client, pkce)).text)

        resp = await client.post('/auth/oidc/token', data=token_form(ticket, pkce))

        assert resp.status_code == 400
        assert resp.json() == {
            'error': 'invalid_grant',
            'error_description': 'this code is not valid; it may have expired or been used',
        }

    async def test_a_code_is_not_a_ticket(self, client, silent_provider, minted):
        await _tap(client, ticket_on((await _callback(client, AppPkce())).text))

        resp = await _tap(client, minted[0])

        assert resp.status_code == 400
        assert len(minted) == 1


class TestThePageItself:
    def test_the_account_name_is_escaped(self, deployment):
        page = continue_page(
            native=AppPkce().authorization(),
            client_name='igni mobile',
            email='"><script>alert(1)</script>@acme.test',
            ticket='t-1',
        )

        body = page.body.decode()
        assert '<script>' not in body
        assert '&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;@acme.test' in body
