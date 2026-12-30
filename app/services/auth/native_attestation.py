"""Whether the app trading a sign-in code is igni mobile itself, as Apple's or Google's hardware says.

PKCE proves that the caller of the token request started this sign-in.
It does not say which app that is: any app can name igni mobile's client
id and register its scheme, and then only the Continue page's tap stands
in its way. So once a deployment says which app is igni's
(`MOBILE_IOS_TEAM_ID`, `MOBILE_ANDROID_CERT_FINGERPRINTS`), the token
request must also carry an attestation made for this very sign-in:

- **iOS**: App Attest, its client data hash the digest below. It names
  igni's Team ID and bundle id.
- **Android**: the certificate chain of a key igni mobile makes for this
  and then deletes, its attestation challenge the digest below. It names
  igni's package and signing certificate.

The digest is `SHA-256("igni-sign-in-v1." + code + "." + challenge)`,
`challenge` being the PKCE one the code was issued to. The code makes the
attestation fresh and good once; the challenge means that igni mobile,
handed another app's code, attests to its own challenge and not to that
app's. Its own tag keeps a registration's attestation
(`app/services/devices/binding.py`) from passing for a sign-in's, and the
other way about.

Checked offline by the verifiers that check a registration, so it works
air-gapped. Not asked for where neither setting is set, since there is no
app to compare with, nor in a lab that takes phones that cannot attest
(`MOBILE_ALLOW_UNATTESTED_DEVICES`): the Continue page is then the guard.
"""

from __future__ import annotations

import hashlib
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from app.api.base_v1.schema.devices import AppleAppAttestation, Certificate, NoAttestation
from app.config import settings
from app.services.devices.android_key_attestation import AndroidKeyVerifier
from app.services.devices.app_attest import AppAttestVerifier
from app.services.devices.errors import AttestationRefused
from app.services.devices.trust_roots import AttestationRoots

TAG = 'igni-sign-in-v1'


class AndroidSignInAttestation(BaseModel):
    """One key's certificate chain, leaf first: a sign-in has no signing keys to register yet."""

    model_config = ConfigDict(extra='forbid')

    format: Literal['android-key']
    chain: list[Certificate] = Field(min_length=2, max_length=8)


SignInAttestation = Annotated[
    AppleAppAttestation | AndroidSignInAttestation | NoAttestation, Field(discriminator='format')
]
_READ: TypeAdapter[SignInAttestation] = TypeAdapter(SignInAttestation)


class NativeAppAttestation:
    """The attestation a native sign-in's token request carries, checked."""

    def __init__(self, *, android: AndroidKeyVerifier, apple: AppAttestVerifier, required: bool) -> None:
        self._android = android
        self._apple = apple
        self._required = required

    @classmethod
    def of_settings(cls, roots: AttestationRoots) -> NativeAppAttestation:
        names_the_app = bool(settings.mobile_ios_team_id or settings.mobile_android_cert_fingerprints)
        return cls(
            android=AndroidKeyVerifier(
                roots.google,
                package=settings.mobile_app_id,
                signer_fingerprints=settings.mobile_android_cert_fingerprints,
            ),
            apple=AppAttestVerifier(
                roots.apple,
                team_id=settings.mobile_ios_team_id,
                bundle_id=settings.mobile_app_id,
                environment=settings.mobile_app_attest_environment,
            ),
            required=names_the_app and not settings.mobile_allow_unattested_devices,
        )

    @staticmethod
    def digest(code: str, code_challenge: str) -> bytes:
        """What the attestation must have been made over; igni mobile's `signInDigestOf` computes the same."""
        return hashlib.sha256(f'{TAG}.{code}.{code_challenge}'.encode()).digest()

    def check(self, attestation: str, *, code: str, code_challenge: str) -> None:
        """Raises `AttestationRefused`, saying why, unless igni mobile attested to this sign-in or needs not to."""
        if not self._required:
            return
        if not attestation:
            raise AttestationRefused('this server signs in only a copy of igni mobile that attests itself: update igni')
        try:
            read = _READ.validate_json(attestation)
        except ValidationError as exc:
            raise AttestationRefused("the app's attestation does not parse") from exc
        if isinstance(read, NoAttestation):
            why = f' ({read.why})' if read.why else ''
            raise AttestationRefused(f'this phone cannot attest igni mobile{why}, and this server asks it to')
        digest = self.digest(code, code_challenge)
        if isinstance(read, AppleAppAttestation):
            self._apple.verify(key_id=read.key_id, attestation_object=read.object, client_data_hash=digest)
        else:
            self._android.verify_app(read.chain, challenge=digest)
