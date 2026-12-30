"""igni mobile's side of its sign-in, as the tests drive it: what the app keeps, sends and reads back.

Shared by `test_igni_mobile_signs_in_with_pkce.py` and
`test_igni_mobile_signs_in_only_after_a_tap.py`.
"""

from __future__ import annotations

import base64
import hashlib
import re
import secrets
from urllib.parse import parse_qs, urlencode, urlsplit

from app.api.base_v1.schema.native_client import NativeAuthorization
from app.config import settings
from app.services.auth.native_clients import IGNI_MOBILE, IGNI_MOBILE_REDIRECT_URI

SERVER = 'https://igni.acme.test'
PORTAL = 'https://portal.acme.test'
PERSON = 'phone.person@acme.test'
REDIRECT = IGNI_MOBILE_REDIRECT_URI

_TICKET = re.compile(r'<input type="hidden" name="ticket" value="([^"]+)">')


class AppPkce:
    """The app's side of PKCE: a verifier it keeps, and the challenge it sends."""

    def __init__(self) -> None:
        self.verifier = secrets.token_urlsafe(64)
        digest = hashlib.sha256(self.verifier.encode()).digest()
        self.challenge = base64.urlsafe_b64encode(digest).rstrip(b'=').decode()

    def authorization(self, state: str = '') -> NativeAuthorization:
        """The app's request as the server stores it once checked."""
        return NativeAuthorization(
            client_id=IGNI_MOBILE, redirect_uri=REDIRECT, code_challenge=self.challenge, state=state
        )


def deploy(monkeypatch) -> None:
    """OIDC configured, on a server whose public and callback URL is `SERVER`."""
    monkeypatch.setattr(settings, 'public_base_url', SERVER)
    monkeypatch.setattr(settings, 'oidc_issuer', 'https://idp.acme.test')
    monkeypatch.setattr(settings, 'oidc_client_id', 'igni')
    monkeypatch.setattr(settings, 'oidc_client_secret', 'secret')
    monkeypatch.setattr(settings, 'oauth_redirect_base_url', SERVER)
    monkeypatch.setattr(settings, 'oauth_frontend_base_url', PORTAL)
    monkeypatch.setattr(settings, 'oidc_link_by_email', False)


def authorize_query(pkce: AppPkce, **overrides: str | None) -> str:
    """The query the app opens `/v1/auth/oidc` with; an override of `None` leaves the parameter out."""
    params: dict[str, str | None] = {
        'client_id': IGNI_MOBILE,
        'redirect_uri': REDIRECT,
        'response_type': 'code',
        'code_challenge': pkce.challenge,
        'code_challenge_method': 'S256',
        'state': 'app-state-1',
        **overrides,
    }
    return urlencode({name: value for name, value in params.items() if value is not None})


def token_form(code: str, pkce: AppPkce, **overrides: str | None) -> dict[str, str]:
    """The form the app posts to `/v1/auth/oidc/token`; an override of `None` leaves the field out."""
    form: dict[str, str | None] = {
        'grant_type': 'authorization_code',
        'code': code,
        'redirect_uri': REDIRECT,
        'client_id': IGNI_MOBILE,
        'code_verifier': pkce.verifier,
        **overrides,
    }
    return {name: value for name, value in form.items() if value is not None}


def ticket_on(page: str) -> str:
    """The ticket in the Continue page's form."""
    found = _TICKET.search(page)
    assert found, 'the Continue page carries no ticket'
    return found.group(1)


def landing(location: str) -> tuple[str, dict[str, list[str]]]:
    """Where a redirect sends the browser, without its query, and the query."""
    return location.split('?', 1)[0], parse_qs(urlsplit(location).query)
