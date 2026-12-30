"""The ends of a native app's sign-in that differ from the portal's.

The middle is the same: `/v1/auth/oidc` sends the person to the
customer's identity provider and `/v1/auth/oidc/callback` validates what
comes back and finds or creates the account. A native app's sign-in then
ends differently:

1. **The callback** holds the igni session under a ticket
   (`hold_for_continue`) and shows igni server's own Continue to igni
   mobile page instead of redirecting anywhere
   (`app/services/auth/native_continue_page.py`). A refusal goes
   straight to the app's redirect as `error=access_denied`
   (`redirect_with_refusal`): it carries nothing worth taking, and the
   app's browser sheet closes with an answer instead of showing JSON.
2. **The tap** posts the ticket (`continue_to_app`), which is spent, and
   only then is a one-time code minted and the browser sent to the app's
   redirect with it and the app's own state.
3. **The token request** (`exchange`) trades the code, the redirect it
   was sent to and the PKCE verifier for the session. Every one of the
   three must match, and the code is spent by the first attempt. Where
   the deployment says which app is igni's, the app must also attest that
   it is that app (`app/services/auth/native_attestation.py`).

The session is the one the portal gets from the same callback: a person's
igni session, for igni server itself, naming no organisation. The app
pins it to an organisation the way the portal's CLI page does, at
`POST /v1/cli/token`.
"""

from __future__ import annotations

import logging
from urllib.parse import urlencode

from fastapi import Depends

from app.api.base_v1.schema.native_client import (
    NativeAuthorization,
    NativeSignInCode,
    NativeTokenRequest,
    NativeTokenResponse,
    PendingNativeSignIn,
)
from app.db.redis.native_sign_in_codes import NativeSignInCodeDB, NativeSignInTicketDB
from app.services.auth.jwt_service import SESSION_LIFETIME
from app.services.auth.native_attestation import NativeAppAttestation
from app.services.auth.native_clients import NativeClients
from app.services.devices.errors import AttestationRefused
from app.services.devices.trust_roots import attestation_roots, AttestationRoots
from app.services.identity.errors import OAuthError
from app.services.identity.pkce import Pkce
from app.services.identity.token_requests import AUTHORIZATION_CODE

logger = logging.getLogger(__name__)


class NativeSignIn:
    """Holds a native app's session for the person's tap, then hands it a code, then the session for the code."""

    def __init__(
        self,
        *,
        codes: NativeSignInCodeDB | None = None,
        tickets: NativeSignInTicketDB | None = None,
        clients: NativeClients | None = None,
        attestation: NativeAppAttestation | None = None,
    ) -> None:
        self._codes = codes or NativeSignInCodeDB()
        self._tickets = tickets or NativeSignInTicketDB()
        self._clients = clients or NativeClients()
        self._attestation = attestation or NativeAppAttestation.of_settings(AttestationRoots.bundled())

    def client_name(self, native: NativeAuthorization) -> str:
        """The app's name, as the Continue page shows it."""
        client = self._clients.get(native.client_id)
        return client.name if client else native.client_id

    async def hold_for_continue(self, native: NativeAuthorization, access_token: str) -> str:
        """A ticket for the Continue page's form; nothing reaches the app until it is posted."""
        return await self._tickets.issue(PendingNativeSignIn(native=native, access_token=access_token))

    async def continue_to_app(self, ticket: str) -> str | None:
        """The app's redirect with a fresh code, for a ticket the person posted; `None` if it is spent or expired."""
        pending = await self._tickets.redeem(ticket)
        if pending is None:
            return None
        return await self.redirect_with_code(pending.native, pending.access_token)

    async def redirect_with_code(self, native: NativeAuthorization, access_token: str) -> str:
        """The app's redirect, carrying a code for `access_token` bound to the app's challenge."""
        code = await self._codes.issue(
            NativeSignInCode(
                client_id=native.client_id,
                redirect_uri=native.redirect_uri,
                code_challenge=native.code_challenge,
                access_token=access_token,
            )
        )
        return self._redirect(native, {'code': code})

    def redirect_with_refusal(self, native: NativeAuthorization, description: str) -> str:
        """The app's redirect, saying the sign-in was refused and why, in words for the person."""
        return self._redirect(native, {'error': 'access_denied', 'error_description': description})

    async def exchange(self, request: NativeTokenRequest) -> NativeTokenResponse:
        """The session a code stands for, to the app that holds its verifier. Raises `OAuthError`.

        PKCE proves the caller is the app that started this sign-in; the
        attestation, that this app is igni mobile.
        """
        if request.grant_type != AUTHORIZATION_CODE:
            raise OAuthError('unsupported_grant_type', f'grant_type must be {AUTHORIZATION_CODE}')
        client = self._clients.get(request.client_id)
        if client is None:
            raise OAuthError.invalid_client('this client is not registered to sign in here')
        # Spent before anything else is compared: a wrong verifier or a
        # wrong redirect costs the code, so nothing can be tried twice.
        pending = await self._codes.redeem(request.code)
        if pending is None or pending.client_id != client.client_id:
            raise OAuthError.invalid_grant('this code is not valid; it may have expired or been used')
        if request.redirect_uri != pending.redirect_uri:
            raise OAuthError.invalid_grant('redirect_uri does not match the one the code was issued for')
        if not Pkce.matches(request.code_verifier, pending.code_challenge):
            raise OAuthError.invalid_grant('code_verifier does not match the code challenge')
        try:
            self._attestation.check(request.attestation, code=request.code, code_challenge=pending.code_challenge)
        except AttestationRefused as refused:
            raise OAuthError.invalid_client(refused.reason) from refused
        logger.info('A native sign-in code was exchanged by %s', client.client_id)
        return NativeTokenResponse(access_token=pending.access_token, expires_in=int(SESSION_LIFETIME.total_seconds()))

    @staticmethod
    def _redirect(native: NativeAuthorization, query: dict[str, str]) -> str:
        if native.state:
            query = {**query, 'state': native.state}
        separator = '&' if '?' in native.redirect_uri else '?'
        return f'{native.redirect_uri}{separator}{urlencode(query)}'


def native_sign_in(roots: AttestationRoots = Depends(attestation_roots)) -> NativeSignIn:
    """The FastAPI dependency; tests replace it through `app.dependency_overrides`."""
    return NativeSignIn(attestation=NativeAppAttestation.of_settings(roots))
