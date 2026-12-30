"""What a native app sends and gets back while it signs in through `/v1/auth/oidc`.

igni mobile is a public client (RFC 8252): anything shipped inside an app
can be read out of it, so it holds no secret. What proves that the app
redeeming a code is the app that asked for it is PKCE (RFC 7636): the app
keeps a verifier and sends only its S256 challenge, igni server binds the
code it issues to that challenge, and the code is worth nothing without
the verifier.

Two PKCE exchanges run in one sign-in, and they are not the same one.
igni server already runs its own with the customer's identity provider
(`OidcSignInState.pkce`, a verifier that never leaves the server). The
app's runs between the app and igni server, around it.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

#: An S256 challenge is the unpadded base64url of a SHA-256 digest: 32
#: bytes, always 43 characters. Anything else is not one.
S256_CHALLENGE_PATTERN = r'^[A-Za-z0-9_-]{43}$'

#: The app's own state is echoed back, not read; this only keeps a
#: request from parking an arbitrary blob in Redis for ten minutes.
MAX_STATE_LENGTH = 1024

#: Eight certificates of at most 8 KiB, with room for their JSON.
MAX_ATTESTATION_LENGTH = 70_000


class NativeAuthorization(BaseModel):
    """A native app's side of a sign-in, kept in the OIDC state record until the callback.

    Validated before it is stored (`NativeClients.authorize`), so the
    callback can trust `redirect_uri` as one the client registered.
    """

    client_id: str = Field(min_length=1)
    redirect_uri: str = Field(min_length=1)
    code_challenge: str = Field(pattern=S256_CHALLENGE_PATTERN)
    #: The app's own state, handed back on its redirect untouched. Not
    #: the state igni server sends the identity provider, which is a key
    #: into this record.
    state: str = Field(default='', max_length=MAX_STATE_LENGTH)


class PendingNativeSignIn(BaseModel):
    """A native sign-in the identity provider has finished, waiting for the person to tap Continue.

    Kept under the ticket in the Continue page's form, sealed like the
    code (`app/db/redis/native_sign_in_codes.py`). No code exists yet:
    the tap mints it.
    """

    native: NativeAuthorization
    access_token: str


class NativeSignInCode(BaseModel):
    """What a native app's one-time code stands for, sealed in Redis until redeemed.

    The token is sealed rather than stored (F151): see
    `app/db/redis/native_sign_in_codes.py`.
    """

    client_id: str
    redirect_uri: str
    code_challenge: str
    access_token: str


class NativeTokenRequest(BaseModel):
    """The form a native app posts to `/v1/auth/oidc/token` (RFC 6749 §4.1.3, RFC 7636 §4.5).

    Every field but `grant_type` defaults to empty so that a missing one
    is refused with the OAuth error that names it, not a validation dump.
    """

    grant_type: str
    code: str = ''
    redirect_uri: str = ''
    client_id: str = ''
    code_verifier: str = ''
    #: igni mobile's attestation of itself for this sign-in, as JSON
    #: (`app/services/auth/native_attestation.py`).
    attestation: str = Field(default='', max_length=MAX_ATTESTATION_LENGTH)


class NativeTokenResponse(BaseModel):
    """The igni session the app holds from then on: the same token the portal gets."""

    access_token: str
    token_type: str = 'Bearer'
    expires_in: int
