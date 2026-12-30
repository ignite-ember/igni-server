"""The native apps that may sign in through `/v1/auth/oidc`: igni mobile.

A native app cannot use the portal's sign-in as it is, because the
portal finishes on its own `/login` and the app is not there. So the app
starts `/v1/auth/oidc` itself, as an OAuth client (RFC 8252), and the
code comes back to it on a redirect it registered:

* **A public client.** No secret: one shipped in an app is readable by
  anybody who unpacks it. PKCE, S256 only, is required instead: the
  code is bound to the app's challenge and redeemed only with its
  verifier.
* **A private-use URI scheme**, `sh.igni.mobile:/auth/callback` unless
  `MOBILE_APP_ID` names an organisation's own build: the app's own id,
  reversed domain style, as a scheme, with one slash (RFC 8252 §7.1).
  One redirect for iOS and Android alike, whatever host the server is
  on. An HTTPS redirect claimed as a Universal Link or App Link was the
  first design and does not fit: every customer runs igni server on its
  own domain, an Android App Link's hosts are fixed when the app is
  built, and an air-gapped tenant cannot reach an igni-run link host.
* **Exact match.** The redirect a request names must equal the one the
  client registered, character for character: no prefix, no extra
  query, no second slash (RFC 9700 §4.1).

Any app can register the same scheme, so the scheme says nothing about
who answers it. Three guards stand in for what it cannot say:

* **PKCE** covers an app that catches the redirect of igni mobile's own
  sign-in: it holds the code but not the verifier, and the code is
  spent by its first attempt.
* **A one-tap Continue to igni mobile page** covers an app that starts a
  sign-in of its own while naming igni mobile, with a challenge of its
  own (RFC 8252 §8.6). The code is minted only when the person taps
  Continue on igni server's own page (`native_continue_page.py`), so no
  app gets a session silently, even when the identity provider signs
  the person in without asking.

* **An attestation** that the app trading the code is igni's own (App
  Attest on iOS, key attestation naming igni's package and signing
  certificate on Android), on a deployment that says which app that is;
  see `native_attestation.py`.

Registered here rather than through `/v1/clients`. That registry is for
services that sign their own client assertions and wait for a super
admin's approval; an app with no key has nothing to register with. Which
build of igni mobile a deployment signs in is `MOBILE_APP_ID`: igni's own
unless the organisation builds the app itself.
"""

from __future__ import annotations

import re

from pydantic import BaseModel

from app.api.base_v1.schema.native_client import MAX_STATE_LENGTH, NativeAuthorization, S256_CHALLENGE_PATTERN
from app.config import settings

#: igni mobile's client id at `/v1/auth/oidc` and `/v1/auth/oidc/token`.
IGNI_MOBILE = 'igni-mobile'

#: Where the sign-in comes back, after the app's id as a private-use
#: scheme: a path with one slash (RFC 8252 §7.1).
CALLBACK_PATH = ':/auth/callback'

#: The only challenge method: `plain` would put the verifier in the
#: redirect, where it protects nothing.
S256 = 'S256'


class NativeClient(BaseModel):
    """A native app registered to sign in here."""

    client_id: str
    name: str
    redirect_uris: list[str]


class NativeAuthorizationRefused(Exception):
    """A native sign-in that cannot start; the message says why, for the person and the app's developer."""


class UnknownNativeClient(NativeAuthorizationRefused):
    def __init__(self) -> None:
        super().__init__('This application is not registered to sign in here')


class RedirectNotAllowed(NativeAuthorizationRefused):
    def __init__(self) -> None:
        super().__init__('This redirect address is not registered for this application')


class ChallengeRefused(NativeAuthorizationRefused):
    def __init__(self) -> None:
        super().__init__('A code_challenge with code_challenge_method S256 is required')


class ResponseTypeRefused(NativeAuthorizationRefused):
    def __init__(self) -> None:
        super().__init__('Only response_type=code is supported')


class StateTooLong(NativeAuthorizationRefused):
    def __init__(self) -> None:
        super().__init__(f'state may be at most {MAX_STATE_LENGTH} characters')


class NativeClients:
    """The registered native apps, and the rules a sign-in request from one must meet."""

    def all(self) -> list[NativeClient]:
        redirect_uri = f'{settings.mobile_app_id}{CALLBACK_PATH}'
        return [NativeClient(client_id=IGNI_MOBILE, name='igni mobile', redirect_uris=[redirect_uri])]

    def get(self, client_id: str) -> NativeClient | None:
        return next((client for client in self.all() if client.client_id == client_id), None)

    def authorize(
        self,
        *,
        client_id: str,
        redirect_uri: str,
        code_challenge: str,
        code_challenge_method: str,
        state: str,
        response_type: str = 'code',
    ) -> NativeAuthorization:
        """The request, checked: a registered client, one of its redirects exactly, and an S256 challenge.

        The client and the redirect are checked first, because until both
        are known good nothing may be sent to that redirect, not even a
        refusal (RFC 6749 §4.1.2.1).
        """
        client = self.get(client_id)
        if client is None:
            raise UnknownNativeClient()
        if redirect_uri not in client.redirect_uris:
            raise RedirectNotAllowed()
        if response_type != 'code':
            raise ResponseTypeRefused()
        if code_challenge_method != S256 or not re.fullmatch(S256_CHALLENGE_PATTERN, code_challenge):
            raise ChallengeRefused()
        if len(state) > MAX_STATE_LENGTH:
            raise StateTooLong()
        return NativeAuthorization(
            client_id=client.client_id, redirect_uri=redirect_uri, code_challenge=code_challenge, state=state
        )


__all__ = [
    'ChallengeRefused',
    'IGNI_MOBILE',
    'NativeAuthorizationRefused',
    'NativeClient',
    'NativeClients',
    'RedirectNotAllowed',
    'ResponseTypeRefused',
    'S256',
    'StateTooLong',
    'UnknownNativeClient',
]
