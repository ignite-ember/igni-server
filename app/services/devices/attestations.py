"""Which check a registration's attestation goes through, by its format, and what it settles."""

from __future__ import annotations

from pydantic import BaseModel

from app.api.base_v1.schema.devices import (
    AndroidKeyAttestation,
    AppleAppAttestation,
    DeviceRegistration,
    NoAttestation,
)
from app.services.devices.android_key_attestation import AndroidKeyVerifier
from app.services.devices.app_attest import AppAttestKey, AppAttestVerifier
from app.services.devices.binding import DeviceBinding
from app.services.devices.errors import AttestationRefused

_FORMAT_OF = {'ios': 'apple-app-attest', 'android': 'android-key'}


class AttestedDevice(BaseModel):
    attested: bool
    #: `strongbox`, `tee`, `app-attest` or `unattested`.
    security_level: str
    app_attest: AppAttestKey | None = None


class Attestations:
    def __init__(
        self,
        *,
        android: AndroidKeyVerifier,
        apple: AppAttestVerifier,
        allow_unattested: bool,
    ) -> None:
        self._android = android
        self._apple = apple
        self._allow_unattested = allow_unattested

    def check(self, registration: DeviceRegistration, binding: DeviceBinding) -> AttestedDevice:
        attestation = registration.attestation
        if isinstance(attestation, NoAttestation):
            if not self._allow_unattested:
                why = f' ({attestation.why})' if attestation.why else ''
                raise AttestationRefused(
                    f'this phone cannot attest its keys{why}, and this server registers only phones that do'
                )
            return AttestedDevice(attested=False, security_level='unattested')
        if attestation.format != _FORMAT_OF[registration.platform]:
            raise AttestationRefused(f'a phone on {registration.platform} does not attest with {attestation.format}')
        if isinstance(attestation, AppleAppAttestation):
            key = self._apple.verify(
                key_id=attestation.key_id,
                attestation_object=attestation.object,
                client_data_hash=binding.client_data_hash(),
            )
            return AttestedDevice(attested=True, security_level='app-attest', app_attest=key)
        return AttestedDevice(attested=True, security_level=self._android_level(attestation, registration, binding))

    def _android_level(
        self, attestation: AndroidKeyAttestation, registration: DeviceRegistration, binding: DeviceBinding
    ) -> str:
        quick = self._android.verify(attestation.quick, jwk=registration.keys.quick, binding=binding, role='quick')
        strong = self._android.verify(attestation.strong, jwk=registration.keys.strong, binding=binding, role='strong')
        # The weaker of the two: a decision may be signed with either.
        return 'strongbox' if quick == strong == 'strongbox' else 'tee'
