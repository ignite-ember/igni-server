"""`/v1/me/devices`: a phone registering its signing keys, and the person's list of phones (docs/devices.md).

The phone's side is igni mobile's `src/mobile/device.ts`; these shapes
are that file's, field for field.
"""

from __future__ import annotations

from datetime import datetime
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

#: base64url without padding, as JOSE writes it.
_B64URL = r'^[A-Za-z0-9_-]+$'
#: A P-256 coordinate: 32 bytes, 43 base64url characters.
_COORDINATE = r'^[A-Za-z0-9_-]{43}$'
#: An APNs device token, hex: 32 bytes today, and Apple says it may grow.
#: The push relay takes the same (igni-push-relay, `targets.py`).
_APNS_TOKEN = re.compile(r'^[0-9a-f]{64,200}$')
#: An FCM registration token.
_FCM_TOKEN = re.compile(r'^[A-Za-z0-9_:-]{32,4096}$')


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


class DevicePushToken(BaseModel):
    """`PUT /v1/me/devices/{id}/push`: where igni's push relay reaches this phone (igni mobile's `src/mobile/push.ts`).

    SRV-7's "relay token": the token the phone's push service issued it,
    which igni server keeps on the device and hands the relay with each push
    for one of the phone's asks.
    """

    model_config = ConfigDict(extra='forbid')

    provider: Literal['apns', 'fcm']
    token: str = Field(min_length=1, max_length=4096)
    #: Which of Apple's environments issued an APNs token: `production` for a
    #: store or MDM build, `sandbox` for one Xcode built. FCM has one.
    environment: Literal['production', 'sandbox'] = 'production'

    @model_validator(mode='after')
    def _a_token_of_its_provider(self) -> DevicePushToken:
        if self.provider == 'apns':
            self.token = self.token.lower()
            if not _APNS_TOKEN.fullmatch(self.token):
                raise ValueError('an APNs token is 64 to 200 hex characters')
        elif not _FCM_TOKEN.fullmatch(self.token):
            raise ValueError('an FCM token is 32 to 4096 letters, digits, "_", ":" or "-"')
        return self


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
    'no_organisation', 'challenge_unknown', 'attestation_refused', 'key_registered', 'too_many_devices'
]


class DeviceRefusal(BaseModel):
    """Why a registration was refused. `error` is stable; `detail` is for a person."""

    error: DeviceRefusalError
    detail: str
