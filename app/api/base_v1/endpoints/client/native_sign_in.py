"""A native app's sign-in: the Continue page's tap, and the token request.

`POST /v1/auth/mobile/continue` is what the Continue to igni mobile page
posts when the person taps its button
(`app/services/auth/native_continue_page.py`). The ticket is spent, a
one-time code is minted, and the browser is sent to the app's
private-use redirect with it. Until this tap there is no code to send.

`POST /v1/auth/oidc/token` is where igni mobile trades that code, with
its PKCE verifier, for an igni session
(`app/services/auth/native_sign_in.py`). Form-encoded and answered in
RFC 6749's shapes, success and error alike, so an OAuth library on the
phone (AppAuth) can call it as it calls any token endpoint.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, Form, Request, Response, status
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from pydantic import ValidationError

from app.api.base_v1.schema.native_client import NativeTokenRequest
from app.services.auth.native_continue_page import expired_page, MOBILE_CONTINUE_PATH
from app.services.auth.native_sign_in import native_sign_in, NativeSignIn
from app.services.identity.errors import OAuthError

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post(
    '/auth/oidc/token',
    description="A native app's token request (RFC 6749 §4.1.3) with its PKCE verifier, form-encoded.",
)
async def native_token(request: Request, sign_ins: NativeSignIn = Depends(native_sign_in)) -> JSONResponse:
    form = await request.form()
    try:
        body = NativeTokenRequest.model_validate({name: str(value) for name, value in form.items()})
        issued = await sign_ins.exchange(body)
    except ValidationError:
        return OAuthError.invalid_request('grant_type is required').response()
    except OAuthError as refusal:
        logger.info('Native token request refused: %s (%s)', refusal.error, refusal.description)
        return refusal.response()
    return JSONResponse(content=issued.model_dump(), headers={'Cache-Control': 'no-store', 'Pragma': 'no-cache'})


@router.post(
    MOBILE_CONTINUE_PATH.removeprefix('/v1'),
    response_class=HTMLResponse,
    status_code=status.HTTP_303_SEE_OTHER,
    description=(
        "The Continue to igni mobile page's button: spends the ticket, mints the code and sends the browser to "
        "the app's redirect with it. A spent or expired ticket gets a page saying to sign in again."
    ),
)
async def continue_to_app(ticket: str = Form(default=''), sign_ins: NativeSignIn = Depends(native_sign_in)) -> Response:
    redirect = await sign_ins.continue_to_app(ticket)
    if redirect is None:
        logger.info('A native sign-in Continue was posted with a spent, expired or unknown ticket')
        return expired_page()
    return RedirectResponse(redirect, status_code=status.HTTP_303_SEE_OTHER, headers={'Referrer-Policy': 'no-referrer'})
