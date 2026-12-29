"""Android's key description (OID 1.3.6.1.4.1.11129.2.1.17), read from an attested key's certificate.

Only the fields igni server decides on are kept; the schema is Android's
`KeyDescription` (source.android.com, Key and ID attestation), whose
authorization lists are sequences of EXPLICIT context tags, any of which
may be absent.
"""

from __future__ import annotations

from pydantic import BaseModel

from app.services.devices.der import CONTEXT, Der, DerError, SEQUENCE, SET


class Tag:
    """Authorization list tags (Android's `Tag`), the ones read here."""

    PURPOSE = 1
    ALGORITHM = 2
    EC_CURVE = 10
    NO_AUTH_REQUIRED = 503
    USER_AUTH_TYPE = 504
    AUTH_TIMEOUT = 505
    ORIGIN = 702
    ROOT_OF_TRUST = 704
    ATTESTATION_APPLICATION_ID = 709


def _set(element: Der) -> list[Der]:
    if not element.is_(SET):
        raise DerError('expected a set')
    return element.children()


class RootOfTrust(BaseModel):
    device_locked: bool
    #: 0 Verified, 1 SelfSigned, 2 Unverified, 3 Failed.
    verified_boot_state: int

    @classmethod
    def parse(cls, element: Der) -> RootOfTrust:
        if not element.is_(SEQUENCE):
            raise DerError('a root of trust is a sequence')
        fields = element.children()
        if len(fields) < 3:
            raise DerError('a root of trust has a key, a lock state and a boot state')
        return cls(device_locked=fields[1].boolean(), verified_boot_state=fields[2].integer())


class AttestationApplication(BaseModel):
    """Who asked for the key: the packages of the calling uid and their signing certificates' SHA-256s."""

    packages: list[str]
    signature_digests: list[bytes]

    @classmethod
    def parse(cls, data: bytes) -> AttestationApplication:
        top = Der.parse(data)
        if not top.is_(SEQUENCE):
            raise DerError('an attestation application id is a sequence')
        fields = top.children()
        if len(fields) < 2:
            raise DerError('an attestation application id has packages and signatures')
        packages = []
        for info in _set(fields[0]):
            parts = info.children()
            if not parts:
                raise DerError('a package info names its package')
            packages.append(parts[0].octets().decode('utf-8', errors='replace'))
        return cls(packages=packages, signature_digests=[digest.octets() for digest in _set(fields[1])])


class Authorizations(BaseModel):
    purposes: list[int] = []
    algorithm: int | None = None
    ec_curve: int | None = None
    no_auth_required: bool = False
    user_auth_type: int | None = None
    auth_timeout: int | None = None
    origin: int | None = None
    root_of_trust: RootOfTrust | None = None
    application: AttestationApplication | None = None

    @classmethod
    def parse(cls, element: Der) -> Authorizations:
        if not element.is_(SEQUENCE):
            raise DerError('an authorization list is a sequence')
        found = cls()
        for tagged in element.children():
            if tagged.tag_class != CONTEXT:
                raise DerError('an authorization is a context tag')
            value = tagged.explicit()
            match tagged.number:
                case Tag.PURPOSE:
                    found.purposes = [item.integer() for item in _set(value)]
                case Tag.ALGORITHM:
                    found.algorithm = value.integer()
                case Tag.EC_CURVE:
                    found.ec_curve = value.integer()
                case Tag.NO_AUTH_REQUIRED:
                    found.no_auth_required = True
                case Tag.USER_AUTH_TYPE:
                    found.user_auth_type = value.integer()
                case Tag.AUTH_TIMEOUT:
                    found.auth_timeout = value.integer()
                case Tag.ORIGIN:
                    found.origin = value.integer()
                case Tag.ROOT_OF_TRUST:
                    found.root_of_trust = RootOfTrust.parse(value)
                case Tag.ATTESTATION_APPLICATION_ID:
                    found.application = AttestationApplication.parse(value.octets())
        return found


class KeyDescription(BaseModel):
    attestation_version: int
    #: 0 Software, 1 TrustedEnvironment, 2 StrongBox.
    attestation_security_level: int
    keymint_version: int
    keymint_security_level: int
    attestation_challenge: bytes
    software_enforced: Authorizations
    hardware_enforced: Authorizations

    @classmethod
    def parse(cls, data: bytes) -> KeyDescription:
        """Raises DerError when `data` is not a key description."""
        top = Der.parse(data)
        if not top.is_(SEQUENCE):
            raise DerError('a key description is a sequence')
        fields = top.children()
        if len(fields) < 8:
            raise DerError('a key description has eight fields')
        return cls(
            attestation_version=fields[0].integer(),
            attestation_security_level=fields[1].integer(),
            keymint_version=fields[2].integer(),
            keymint_security_level=fields[3].integer(),
            attestation_challenge=fields[4].octets(),
            software_enforced=Authorizations.parse(fields[6]),
            hardware_enforced=Authorizations.parse(fields[7]),
        )
