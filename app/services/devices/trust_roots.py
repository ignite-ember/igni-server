"""The vendor roots attestations must end at, read from `roots/` beside this file (see its README)."""

from __future__ import annotations

import logging
from pathlib import Path

from cryptography import x509
from cryptography.exceptions import UnsupportedAlgorithm

ROOTS = Path(__file__).with_name('roots')

logger = logging.getLogger(__name__)


class AttestationRoots:
    def __init__(self, *, google: list[x509.Certificate], apple: list[x509.Certificate]) -> None:
        self.google = google
        self.apple = apple

    @classmethod
    def bundled(cls, folder: Path = ROOTS) -> AttestationRoots:
        return cls(google=cls._read(folder / 'google'), apple=cls._read(folder / 'apple'))

    @staticmethod
    def _read(folder: Path) -> list[x509.Certificate]:
        certificates: list[x509.Certificate] = []
        for path in sorted(folder.glob('*.pem')):
            for certificate in x509.load_pem_x509_certificates(path.read_bytes()):
                try:
                    certificate.public_key()
                except UnsupportedAlgorithm:
                    # Google's ML-DSA root needs a cryptography that reads ML-DSA keys (uv.lock pins one).
                    # Without one, the other roots must still work.
                    logger.warning('Attestation root %s left out: this cryptography cannot read its key', path.name)
                    continue
                certificates.append(certificate)
        return certificates


def attestation_roots() -> AttestationRoots:
    """The bundled vendor roots; a test overrides this dependency with its own."""
    return AttestationRoots.bundled()
