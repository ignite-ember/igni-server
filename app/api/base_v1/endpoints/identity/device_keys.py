"""A person's phone keys, for the services serving their organisation and for the igni of whoever they decide for.

`GET /v1/directory/people/{user_id}/device-keys`: what a decision signed on a phone is checked against
(docs/devices.md), the person's active phones' keys as a JWK set, each with its `kid` (the key's RFC 7638
thumbprint, which a signed decision names), its `role` and its device. A revoked phone's keys are not in it, nor are
anybody's who has left the organisation. It answers for the organisation the token names, and never takes one as a
parameter.

Two kinds of caller read it:

* a registered service (a `service` token), for anyone in its organisation: DocChain, checking a decision as it is
  recorded;
* a person's own igni (their session, on their desktop or their cloud VM), checking a decision before it runs the
  call it allows (igni-core's CORE-11), for two people only: the person themselves, and the approvers their group
  names (docs/group-approvals.md), who are the only ones whose decisions on the person's asks it acts on. When the
  group names nobody, the person decides their own agent's asks, so only their own keys are readable. Anyone else
  is answered as somebody who is not a member, so the route tells a person nothing about who is in the
  organisation.

Kept by the caller for `KEYS_MAX_AGE` seconds at most: so a revoked key verifies for no longer than that after it was
revoked, at a service that keeps the answer.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import OAuth2PasswordBearer
from pydantic import BaseModel, Field

from app.db.sql.devices import DevicesDB
from app.db.sql.directory import OrgDirectoryDB
from app.db.sql.models.org_membership import ACTIVE
from app.security.producer import current_producer, require_producer
from app.security.service_caller import require_service
from app.services.auth.jwt_service import JWTService, TokenUse
from app.services.portal.group_approvals import GroupApprovalsService

router = APIRouter(prefix='/directory')

#: How long a service may keep a person's key set.
KEYS_MAX_AGE = 30


class DeviceJwk(BaseModel):
    """One active phone key, as a JWK (RFC 7517) with igni's two members beside it."""

    kty: Literal['EC'] = 'EC'
    crv: Literal['P-256'] = 'P-256'
    x: str
    y: str
    kid: str = Field(description="The key's RFC 7638 thumbprint: what a signed decision names as `device_key_id`")
    use: Literal['sig'] = 'sig'
    alg: Literal['ES256'] = 'ES256'
    role: Literal['quick', 'strong'] = Field(
        description='`quick` signs without a prompt; `strong` needs a biometric each time it signs'
    )
    device_id: str = Field(description='The phone the key is on')


class DeviceKeySet(BaseModel):
    """A person's active phone keys; empty for somebody with none, or who has left."""

    keys: list[DeviceJwk] = Field(default_factory=list)


_bearer = OAuth2PasswordBearer(tokenUrl='/v1/oauth/token', auto_error=False)


class KeyReader(BaseModel):
    """Who reads phone keys, in which organisation."""

    org_id: str
    #: The person whose own igni reads them; None for a registered service, which may read anyone's.
    person_id: str | None = None


async def require_key_reader(request: Request, token: str | None = Depends(_bearer)) -> KeyReader:
    """A registered service for one organisation, or a person's own session in one.

    Anything else is refused as a service's route refuses it (401): an app's or a space's token reads no one's keys.
    """
    tokens = JWTService()
    if tokens.verify(token or '', audience=tokens.issuer, use=TokenUse.SESSION) is None:
        service = await require_service(request, token)
        return KeyReader(org_id=service.org_id)
    # A session is always a person's: an app's and a space's tokens are of other kinds.
    person = await require_producer(await current_producer(request, token))
    return KeyReader(org_id=str(person.org_id), person_id=person.id)


_NOT_A_MEMBER = 'Not a member of this organisation'


async def _readable(reader: KeyReader, user_id: str) -> bool:
    """Whether the reader may have `user_id`'s keys: a service anyone's; a person their own and their approvers'."""
    if reader.person_id is None or user_id == reader.person_id:
        return True
    return user_id in await GroupApprovalsService().approvers_of(reader.org_id, reader.person_id)


@router.get('/people/{user_id}/device-keys', response_model=DeviceKeySet)
async def device_keys(
    user_id: str, response: Response, caller: KeyReader = Depends(require_key_reader)
) -> DeviceKeySet:
    """The person's active phone keys, oldest phone first.

    For a registered service, anyone's in its organisation. For a person's own igni, their own and those of the
    approvers their group names; anyone else's is answered as a non-member's (404).
    """
    if not await _readable(caller, user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_NOT_A_MEMBER)
    found = await OrgDirectoryDB().person(caller.org_id, user_id)
    if found is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=_NOT_A_MEMBER)
    response.headers['Cache-Control'] = f'private, max-age={KEYS_MAX_AGE}'
    _user, membership = found
    # Somebody who has left decides nothing, whatever their phone still holds.
    if str(membership.status) != ACTIVE:
        return DeviceKeySet()
    keys = await DevicesDB().active_keys(caller.org_id, user_id)
    return DeviceKeySet(
        keys=[
            DeviceJwk(x=str(key.x), y=str(key.y), kid=str(key.kid), role=key.role, device_id=str(key.device_id))
            for key in keys
        ]
    )
