"""A person's phone keys, for the services serving their organisation: `GET /v1/directory/people/{user_id}/device-keys`.

What a service checks a decision signed on a phone against (docs/devices.md): the person's active phones' keys as a
JWK set, each with its `kid` (the key's RFC 7638 thumbprint, which a signed decision names), its `role` and its
device. A revoked phone's keys are not in it, nor are anybody's who has left the organisation. Like the rest of the
directory it answers for the organisation the service token names, and never takes one as a parameter.

Kept by the caller for `KEYS_MAX_AGE` seconds at most: so a revoked key verifies for no longer than that after it was
revoked, at a service that keeps the answer.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field

from app.db.sql.devices import DevicesDB
from app.db.sql.directory import OrgDirectoryDB
from app.db.sql.models.org_membership import ACTIVE
from app.security.service_caller import require_service, ServiceCaller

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


@router.get('/people/{user_id}/device-keys', response_model=DeviceKeySet)
async def device_keys(
    user_id: str, response: Response, caller: ServiceCaller = Depends(require_service)
) -> DeviceKeySet:
    """The person's active phone keys, oldest phone first."""
    found = await OrgDirectoryDB().person(caller.org_id, user_id)
    if found is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail='Not a member of this organisation')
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
