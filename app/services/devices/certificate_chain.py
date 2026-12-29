"""A certificate chain checked up to a pinned root: each certificate signed by the next, each in date.

Attestation chains are not TLS chains — no names to match, no key usages
that mean anything — so cryptography's TLS verifier does not apply. What
matters is that the last certificate is one of the roots igni server
trusts, by public key, and that each certificate was issued by the next.

A root a chain carries is trusted by its key, not its dates: Google has
issued its RSA root's key in several certificates, and phones still send
the 2016 one, which expired on 2026-05-24. Every certificate below it
must be in date.
"""

from __future__ import annotations

from datetime import datetime, timedelta

from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from app.services.devices.errors import AttestationRefused

#: A phone's clock may be a little ahead of ours when it dates a new key.
CLOCK_SKEW = timedelta(minutes=5)


def spki(certificate: x509.Certificate) -> bytes:
    return certificate.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)


class CertificateChain:
    def __init__(self, certificates: list[x509.Certificate], *, what: str) -> None:
        self._certificates = certificates
        self._what = what

    @classmethod
    def of_der(cls, encoded: list[bytes], *, what: str) -> CertificateChain:
        try:
            return cls([x509.load_der_x509_certificate(der) for der in encoded], what=what)
        except ValueError as exc:
            raise AttestationRefused(f'a certificate in {what} does not parse') from exc

    @property
    def leaf(self) -> x509.Certificate:
        return self._certificates[0]

    @property
    def certificates(self) -> list[x509.Certificate]:
        return list(self._certificates)

    def verify(self, roots: list[x509.Certificate], *, now: datetime, root_included: bool) -> None:
        """Each certificate issued by the next, each in date, ending at a pinned root.

        `root_included`: whether the chain ends with the root itself (Android),
        which is then matched by its key and not dated, or with the
        certificate the root issued (App Attest).
        """
        if not roots:
            raise AttestationRefused(f'this server trusts no root for {self._what}')
        for child, parent in zip(self._certificates, self._certificates[1:]):
            self._issued(child, parent)
        dated = self._certificates[:-1] if root_included else self._certificates
        for certificate in dated:
            if not certificate.not_valid_before_utc - CLOCK_SKEW <= now <= certificate.not_valid_after_utc:
                raise AttestationRefused(f'a certificate in {self._what} is out of date')
        last = self._certificates[-1]
        if root_included:
            if spki(last) not in {spki(root) for root in roots}:
                raise AttestationRefused(f'{self._what} does not end at a root this server trusts')
            return
        for root in roots:
            try:
                last.verify_directly_issued_by(root)
            except (ValueError, TypeError, InvalidSignature):
                continue
            return
        raise AttestationRefused(f'{self._what} was not issued by a root this server trusts')

    def _issued(self, child: x509.Certificate, parent: x509.Certificate) -> None:
        try:
            child.verify_directly_issued_by(parent)
        except (ValueError, TypeError, InvalidSignature) as exc:
            raise AttestationRefused(f'{self._what} is broken: a certificate is not signed by the next') from exc
