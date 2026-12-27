"""`/v1/me/devices`: a phone registering its signing keys, and the person's list of phones (docs/devices.md).

The phone's side is igni mobile's `src/mobile/device.ts`; these shapes
are that file's, field for field.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

#: base64url without padding, as JOSE writes it.
_B64URL = r'^[A-Za-z0-9_-]+$'
#: A P-256 coordinate: 32 bytes, 43 base64url characters.
_COORDINATE = r'^[A-Za-z0-9_-]{43}$'


class Jwk(BaseModel):
    """A P-256 public key as JWK. `kid`, where sent, must be its RFC 7638 thumbprint."""

    model_config = ConfigDict(extra='forbid')

    kty: Literal['EC']
    crv: Literal['P-256']
    x: str = Field(pattern=_COORDINATE)
    y: str = Field(pattern=_COORDINATE)
    kid: str | None = Field(default=None, pattern=_B64URL, max_length=64)


class DeviceKeys(BaseModel):
    model_config = ConfigDict(extra='forbid')

    #: Signs without a prompt, from the phone's first unlock on.
    quick: Jwk
    #: Asks for Face ID, Touch ID or a strong fingerprint each time it signs.
    strong: Jwk


#: A certificate, base64url DER. Android's are a few hundred bytes to 2 KiB.
_Certificate = Annotated[str, Field(pattern=_B64URL, max_length=8192)]


class AppleAppAttestation(BaseModel):
    """App Attest: the attested key's id as Apple gives it, and the attestation object, base64url CBOR."""

    model_config = ConfigDict(extra='forbid')

    format: Literal['apple-app-attest']
    key_id: str = Field(min_length=1, max_length=128)
    object: str = Field(pattern=_B64URL, max_length=16384)


class AndroidKeyAttestation(BaseModel):
    """Android key attestation: each key's certificate chain, leaf first."""

    model_config = ConfigDict(extra='forbid')

    format: Literal['android-key']
    quick: list[_Certificate] = Field(min_length=2, max_length=8)
    strong: list[_Certificate] = Field(min_length=2, max_length=8)


class NoAttestation(BaseModel):
    """The phone cannot attest (a simulator, an emulator, an old phone), and says why."""

    model_config = ConfigDict(extra='forbid')

    format: Literal['none']
    why: str = Field(default='', max_length=200)


Attestation = Annotated[AppleAppAttestation | AndroidKeyAttestation | NoAttestation, Field(discriminator='format')]


class DeviceRegistration(BaseModel):
    """`POST /v1/me/devices`."""

    model_config = ConfigDict(extra='forbid')

    platform: Literal['ios', 'android']
    name: str = Field(min_length=1, max_length=100)
    #: From `POST /v1/me/devices/challenge`, spent by this registration.
    challenge: str = Field(min_length=1, max_length=100)
    keys: DeviceKeys
    attestation: Attestation


class DeviceChallenge(BaseModel):
    """`POST /v1/me/devices/challenge`: a one-time value for this session's next registration."""

    challenge: str
    expires_in: int


class DeviceKids(BaseModel):
    quick: str
    strong: str


class DeviceRegistered(BaseModel):
    """`POST /v1/me/devices`: the new device, which the phone keeps to deregister and to name in its pushes."""

    id: str
    platform: str
    name: str
    created_at: datetime
    attested: bool
    #: Each key's `kid`, which a signed decision names.
    kids: DeviceKids


class DeviceRead(BaseModel):
    id: str
    platform: str
    name: str
    created_at: datetime
    #: False only on a deployment that lets phones that cannot attest register.
    attested: bool


class DeviceList(BaseModel):
    """`GET /v1/me/devices`: the person's phones that are not revoked, oldest first."""

    devices: list[DeviceRead]


class OrganisationDevice(BaseModel):
    """A phone as an organisation's admin sees it: whose it is, and whether and by whom it was revoked."""

    id: str
    user_id: str
    platform: str
    name: str
    created_at: datetime
    attested: bool
    #: Where its keys live as attested: `strongbox`, `tee`, `app-attest` or `unattested`.
    security_level: str
    revoked_at: datetime | None
    #: Who revoked it: the person, an admin of the organisation, or `scim:identity-provider`.
    revoked_by: str | None


class OrganisationDeviceList(BaseModel):
    """`GET /v1/portal/devices`: the organisation's phones, oldest first."""

    devices: list[OrganisationDevice]


DeviceRefusalError = Literal[
    'no_organisation',
    'challenge_unknown',
    'attestation_refused',
    'key_registered',
    'too_many_devices',
    'revocation_list_unavailable',
]


class DeviceRefusal(BaseModel):
    """Why a registration was refused. `error` is stable; `detail` is for a person."""

    error: DeviceRefusalError
    detail: str
