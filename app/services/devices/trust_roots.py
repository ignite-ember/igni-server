"""The vendor roots attestations must end at, read from `roots/` beside this file (see its README)."""

from __future__ import annotations

from pathlib import Path

from cryptography import x509

ROOTS = Path(__file__).with_name('roots')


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
            certificates.extend(x509.load_pem_x509_certificates(path.read_bytes()))
        return certificates
