"""The vendor roots igni server ships with, and how a phone's chain is matched to them.

`app/services/devices/roots/` holds what Google and Apple publish; each
file is pinned here by its SHA-256, so a root that changes, appears or
goes missing fails until this test says which. An Android chain carries
its own copy of the root, matched by its key: Google's 2016 copy of its
RSA root (`tests/fixtures/attestation/`) expired on 2026-05-24 and is
still what older phones send.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding
from cryptography.x509.oid import NameOID
import pytest

from app.services.devices import trust_roots
from app.services.devices.certificate_chain import CertificateChain
from app.services.devices.errors import AttestationRefused
from app.services.devices.trust_roots import AttestationRoots, ROOTS

FIXTURES = Path(__file__).parent / 'fixtures' / 'attestation'

#: As Google lists them under "Root certificates" and serves them at android.googleapis.com/attestation/root.
GOOGLE = {
    'google_hardware_attestation_root_rsa.pem': 'cedb1cb6dc896ae5ec797348bce9286753c2b38ee71ce0fbe34a9a1248800dfc',
    'google_key_attestation_ca1_ecdsa.pem': '6d9db4ce6c5c0b293166d08986e05774a8776ceb525d9e4329520de12ba4bcc0',
    'google_pqc_key_attestation_ca1_mldsa.pem': '186b2e7eeb8d5b6a644fb6cf26d03ffed25c803da1fb7791d798dac390c4ae28',
}
#: The Apple App Attestation Root CA, as apple.com/certificateauthority serves it.
APPLE = {'apple_app_attestation_root_ca.pem': '1cb9823ba28ba6ad2d33a006941de2ae4f513ef1d4e831b9f7e0fa7b6242c932'}
#: Google's 2016 certificate for its RSA root's key, under "Previously issued root certificates".
GOOGLE_RSA_2016 = 'c1984a3ef45c1e2a918551de10603c86f7051b2249c4891cae3230eabd0c97d5'

NOW = datetime.now(timezone.utc)


def _fingerprints(folder: str) -> dict[str, str]:
    return {
        path.name: x509.load_pem_x509_certificate(path.read_bytes()).fingerprint(hashes.SHA256()).hex()
        for path in sorted((ROOTS / folder).glob('*.pem'))
    }


def _name(common_name: str) -> x509.Name:
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)])


def _certificate(
    name: str,
    key: ec.EllipticCurvePrivateKey,
    *,
    issuer: tuple[str, ec.EllipticCurvePrivateKey] | None = None,
    expired: bool = False,
) -> x509.Certificate:
    issuer_name, issuer_key = issuer or (name, key)
    start, end = (
        (NOW - timedelta(days=3650), NOW - timedelta(days=1))
        if expired
        else (NOW - timedelta(days=1), NOW + timedelta(days=365))
    )
    return (
        x509.CertificateBuilder()
        .subject_name(_name(name))
        .issuer_name(_name(issuer_name))
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(start)
        .not_valid_after(end)
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .sign(issuer_key, hashes.SHA256())
    )


class TestTheRootsShipped:
    def test_google_s_are_the_three_it_publishes(self):
        assert _fingerprints('google') == GOOGLE

    def test_apple_s_is_the_app_attestation_root_ca(self):
        assert _fingerprints('apple') == APPLE

    @pytest.mark.parametrize('path', sorted(ROOTS.glob('*/*.pem')), ids=lambda path: path.name)
    def test_each_file_holds_one_self_signed_root_in_date(self, path):
        (root,) = x509.load_pem_x509_certificates(path.read_bytes())

        root.verify_directly_issued_by(root)
        assert root.extensions.get_extension_for_class(x509.BasicConstraints).value.ca
        assert root.not_valid_before_utc <= NOW <= root.not_valid_after_utc

    def test_the_server_reads_every_one(self):
        roots = AttestationRoots.bundled()

        assert len(roots.google) == len(GOOGLE)
        assert len(roots.apple) == len(APPLE)

    def test_google_s_software_root_which_emulators_chain_to_is_not_among_them(self):
        names = [root.subject.rfc4514_string() for root in AttestationRoots.bundled().google]

        assert not [name for name in names if 'Software' in name]


class TestAChainCarriesItsOwnRoot:
    def test_google_s_expired_2016_copy_of_its_rsa_root_is_trusted_by_its_key(self):
        carried = x509.load_pem_x509_certificate((FIXTURES / 'google_rsa_root_2016_expired.pem').read_bytes())
        assert carried.fingerprint(hashes.SHA256()).hex() == GOOGLE_RSA_2016
        assert carried.not_valid_after_utc < NOW

        CertificateChain([carried], what='the chain').verify(
            AttestationRoots.bundled().google, now=NOW, root_included=True
        )

    def test_a_carried_root_out_of_date_is_trusted_by_its_key(self):
        root_key, batch_key = ec.generate_private_key(ec.SECP256R1()), ec.generate_private_key(ec.SECP256R1())
        trusted = _certificate('Root', root_key)
        carried = _certificate('Root', root_key, expired=True)
        batch = _certificate('Batch', batch_key, issuer=('Root', root_key))

        CertificateChain([batch, carried], what='the chain').verify([trusted], now=NOW, root_included=True)

    def test_a_certificate_below_the_root_out_of_date_is_refused(self):
        root_key, batch_key = ec.generate_private_key(ec.SECP256R1()), ec.generate_private_key(ec.SECP256R1())
        root = _certificate('Root', root_key)
        batch = _certificate('Batch', batch_key, issuer=('Root', root_key), expired=True)

        with pytest.raises(AttestationRefused) as refused:
            CertificateChain([batch, root], what='the chain').verify([root], now=NOW, root_included=True)

        assert refused.value.reason == 'a certificate in the chain is out of date'

    def test_a_chain_issued_by_the_root_still_dates_its_last_certificate(self):
        """App Attest's chain ends below the root, so every certificate it carries is dated."""
        root_key, ca_key = ec.generate_private_key(ec.SECP256R1()), ec.generate_private_key(ec.SECP256R1())
        root = _certificate('Root', root_key)
        ca = _certificate('CA 1', ca_key, issuer=('Root', root_key), expired=True)

        with pytest.raises(AttestationRefused) as refused:
            CertificateChain([ca], what='the chain').verify([root], now=NOW, root_included=False)

        assert refused.value.reason == 'a certificate in the chain is out of date'


class TestARootThisCryptographyCannotRead:
    def test_it_is_left_out_with_a_warning_and_the_others_still_work(self, tmp_path, caplog):
        readable = _certificate('Readable Root', ec.generate_private_key(ec.SECP256R1()))
        unknown = _certificate('Unknown Root', ec.generate_private_key(ec.SECP256R1())).public_bytes(Encoding.DER)
        # id-ecPublicKey (1.2.840.10045.2.1) made into an algorithm no cryptography knows (….2.9).
        unknown = unknown.replace(bytes.fromhex('06072a8648ce3d0201'), bytes.fromhex('06072a8648ce3d0209'))
        (tmp_path / 'google').mkdir()
        (tmp_path / 'apple').mkdir()
        (tmp_path / 'google' / 'a_readable.pem').write_bytes(readable.public_bytes(Encoding.PEM))
        (tmp_path / 'google' / 'b_unknown.pem').write_bytes(
            x509.load_der_x509_certificate(unknown).public_bytes(Encoding.PEM)
        )

        with caplog.at_level(logging.WARNING, logger=trust_roots.__name__):
            roots = AttestationRoots.bundled(tmp_path)

        assert roots.google == [readable]
        assert [r.getMessage() for r in caplog.records if r.name == trust_roots.__name__] == [
            'Attestation root b_unknown.pem left out: this cryptography cannot read its key'
        ]
