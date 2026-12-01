"""Who is calling, when any approved client calls igni for itself: the Fleet gateway or a paid module.

The gateway is a `platform` client; CodeIndex and Artifacts call with their
`client_credentials` token (`service`, or an `app` token per organisation).
The client is looked up on every call, so an unapproved or revoked one is
refused at once.
"""

from __future__ import annotations

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from pydantic import BaseModel

from app.middlewares.request_audit import RequestAudit
from app.services.auth.jwt_service import JWTService, TokenUse
from app.services.identity.registry import ClientRegistry

_bearer = OAuth2PasswordBearer(tokenUrl='/v1/oauth/token', auto_error=False)

#: The token kinds accepted, and the registered client kind each must belong to.
_READERS = ((TokenUse.PLATFORM, 'platform'), (TokenUse.SERVICE, 'service'), (TokenUse.APP, 'app'))


class RegisteredCaller(BaseModel):
    """An approved client and the kind of client it is: `platform`, `service` or `app`."""

    client_id: str
    kind: str


async def require_registered_client(request: Request, token: str | None = Depends(_bearer)) -> RegisteredCaller:
    """Any approved platform, service or app client; 401 for anything else."""
    tokens = JWTService()
    registry = ClientRegistry()
    for use, kind in _READERS:
        payload = tokens.verify(token or '', audience=tokens.issuer, use=use)
        if payload is None:
            continue
        client = await registry.approved(payload.sub, kind=kind)
        if client is not None:
            RequestAudit.of(request).attribute_to(user_id=f'client:{client.client_id}')
            return RegisteredCaller(client_id=client.client_id, kind=kind)
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail='An approved platform, service or app client is required',
        headers={'WWW-Authenticate': 'Bearer'},
    )
