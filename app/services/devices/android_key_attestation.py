"""Android key attestation, checked offline: what an attested key's certificate chain must show.

It checks without asking Google, so an air-gapped deployment can use it
(Play Integrity's verdicts decode through Google's servers). For each of
the phone's two keys:

- the chain ends at a Google attestation root this server trusts, each
  certificate signed by the next, and only the leaf describes a key;
- the leaf's key is the key the phone registers;
- the key lives in the phone's TEE or StrongBox, was made there, signs
  with EC P-256, and carries this registration's challenge;
- the phone's bootloader is locked and it booted a verified system;
- the app that asked for it is igni mobile, signed with a certificate
  this deployment names (`MOBILE_ANDROID_CERT_FINGERPRINTS`);
- the strong key cannot be used without a strong biometric, each time;
- where the deployment reads Google's revocation list
  (`MOBILE_ANDROID_REVOCATION_LIST_URL`, `revocation_list.py`), no
  certificate in the chain is on it.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timezone

from cryptography import x509
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from app.api.base_v1.schema.devices import Jwk
from app.services.devices.android_key_description import Authorizations, KeyDescription
from app.services.devices.binding import b64url_decode, DeviceBinding
from app.services.devices.certificate_chain import CertificateChain
from app.services.devices.der import DerError
from app.services.devices.errors import AttestationRefused

KEY_DESCRIPTION = x509.ObjectIdentifier('1.3.6.1.4.1.11129.2.1.17')
#: igni mobile's Android package.
PACKAGE = 'sh.igni.mobile'

_SECURITY_LEVELS = {1: 'tee', 2: 'strongbox'}
_PURPOSE_SIGN = 2
_ALGORITHM_EC = 3
_CURVE_P256 = 1
_ORIGIN_GENERATED = 0
_BOOT_VERIFIED = 0
#: `HardwareAuthenticatorType.FINGERPRINT`: a strong biometric.
_AUTH_BIOMETRIC = 2


class AndroidKeyVerifier:
    def __init__(
        self,
        roots: list[x509.Certificate],
        *,
        signer_fingerprints: list[str],
        now: datetime | None = None,
    ) -> None:
        self._roots = roots
        self._signers = {fingerprint.replace(':', '').upper() for fingerprint in signer_fingerprints}
        self._now = now

    def verify(
        self,
        chain: list[str],
        *,
        jwk: Jwk,
        binding: DeviceBinding,
        role: str,
        revoked: Mapping[int, str] | None = None,
    ) -> str:
        """Where the key lives (`tee` or `strongbox`); AttestationRefused saying why not.

        `revoked` is Google's revocation list, where the deployment reads it:
        each listed certificate's serial number, and why it is listed.
        """
        what = f"the {role} key's attestation"
        if not self._signers:
            raise AttestationRefused(
                'this server names no signing certificate for igni mobile on Android (MOBILE_ANDROID_CERT_FINGERPRINTS)'
            )
        certificates = CertificateChain.of_der([b64url_decode(der) for der in chain], what=what)
        certificates.verify(self._roots, now=self._now or datetime.now(timezone.utc), root_included=True)
        self._not_revoked(certificates, revoked or {}, what=what)
        description = self._description(certificates, what=what)
        self._same_key(certificates.leaf, jwk, what=what)
        level = self._in_hardware(description, what=what)
        if description.attestation_challenge != binding.attestation_challenge():
            raise AttestationRefused(f'{what} is not for this registration: its challenge differs')
        hardware = description.hardware_enforced
        self._a_signing_key(hardware, what=what)
        self._verified_boot(hardware, what=what)
        self._igni_mobile(description, what=what)
        if role == 'strong':
            self._biometric_each_time(hardware, what=what)
        return level

    @staticmethod
    def _not_revoked(chain: CertificateChain, revoked: Mapping[int, str], *, what: str) -> None:
        for certificate in chain.certificates:
            if certificate.serial_number in revoked:
                raise AttestationRefused(
                    f"a certificate in {what} is on Google's revocation list ({revoked[certificate.serial_number]})"
                )

    @staticmethod
    def _description(chain: CertificateChain, *, what: str) -> KeyDescription:
        found = []
        for certificate in chain.certificates:
            try:
                found.append(certificate.extensions.get_extension_for_oid(KEY_DESCRIPTION))
            except x509.ExtensionNotFound:
                continue
        leaf_has_it = chain.leaf.extensions.get_extension_for_oid(KEY_DESCRIPTION) if found else None
        if len(found) != 1 or leaf_has_it is None:
            raise AttestationRefused(f'{what} must describe one key, in its first certificate')
        value = leaf_has_it.value
        if not isinstance(value, x509.UnrecognizedExtension):
            raise AttestationRefused(f'{what} has a key description this server cannot read')
        try:
            return KeyDescription.parse(value.value)
        except DerError as exc:
            raise AttestationRefused(f"{what}'s key description does not parse") from exc

    @staticmethod
    def _same_key(leaf: x509.Certificate, jwk: Jwk, *, what: str) -> None:
        registered = DeviceBinding.public_key(jwk).public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
        attested = leaf.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
        if registered != attested:
            raise AttestationRefused(f'{what} is for another key')

    @staticmethod
    def _in_hardware(description: KeyDescription, *, what: str) -> str:
        level = description.attestation_security_level
        if level not in _SECURITY_LEVELS or description.keymint_security_level != level:
            raise AttestationRefused(f"{what} shows a key kept in software, not in the phone's secure hardware")
        return _SECURITY_LEVELS[level]

    @staticmethod
    def _a_signing_key(hardware: Authorizations, *, what: str) -> None:
        if (
            hardware.algorithm != _ALGORITHM_EC
            or hardware.ec_curve != _CURVE_P256
            or _PURPOSE_SIGN not in hardware.purposes
        ):
            raise AttestationRefused(f'{what} is not for an EC P-256 signing key')
        if hardware.origin != _ORIGIN_GENERATED:
            raise AttestationRefused(f'{what} shows a key brought into the phone, not made there')

    @staticmethod
    def _verified_boot(hardware: Authorizations, *, what: str) -> None:
        trust = hardware.root_of_trust
        if trust is None or not trust.device_locked or trust.verified_boot_state != _BOOT_VERIFIED:
            raise AttestationRefused(
                f"{what} shows a phone whose bootloader is unlocked, or that did not boot a verified system"
            )

    def _igni_mobile(self, description: KeyDescription, *, what: str) -> None:
        application = description.software_enforced.application or description.hardware_enforced.application
        if application is None or PACKAGE not in application.packages:
            raise AttestationRefused(f'{what} is for a key another app made, not igni mobile')
        if not any(digest.hex().upper() in self._signers for digest in application.signature_digests):
            raise AttestationRefused(f'{what} is from a copy of igni mobile signed by someone else')

    @staticmethod
    def _biometric_each_time(hardware: Authorizations, *, what: str) -> None:
        if (
            hardware.no_auth_required
            or hardware.user_auth_type is None
            or not hardware.user_auth_type & _AUTH_BIOMETRIC
            or hardware.auth_timeout
        ):
            raise AttestationRefused(f'{what} shows a key that signs without a strong biometric each time')
