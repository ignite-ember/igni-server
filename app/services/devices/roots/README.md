# Attestation roots

The roots igni server trusts when a phone registers (`docs/devices.md`),
as PEM files, one certificate each. They are public: each vendor
publishes them. `tests/test_the_vendor_attestation_roots.py` pins each
file by its SHA-256, so a changed or added root fails the build until
the test says which.

- `google/`: Google's hardware attestation roots, which Android key
  attestation chains end at: the set Google publishes at
  <https://android.googleapis.com/attestation/root> and lists under "Root
  certificates" at
  <https://developer.android.com/privacy-and-security/security-key-attestation#root_certificate>.
  Google's software attestation root, which emulators chain to, must not
  be here.
- `apple/`: the Apple App Attestation Root CA, which App Attest's
  certificates are issued by. Published at
  <https://www.apple.com/certificateauthority/private/>.

| File | Root | SHA-256 of the certificate |
|---|---|---|
| `google/google_hardware_attestation_root_rsa.pem` | Google's RSA-4096 root (subject `serialNumber=f92009e853b6b045`), the 2022 certificate for its key | `cedb1cb6dc896ae5ec797348bce9286753c2b38ee71ce0fbe34a9a1248800dfc` |
| `google/google_key_attestation_ca1_ecdsa.pem` | Key Attestation CA1, ECDSA P-384, from 2025 | `6d9db4ce6c5c0b293166d08986e05774a8776ceb525d9e4329520de12ba4bcc0` |
| `google/google_pqc_key_attestation_ca1_mldsa.pem` | PQC Key Attestation CA1, ML-DSA-87, from 2026 | `186b2e7eeb8d5b6a644fb6cf26d03ffed25c803da1fb7791d798dac390c4ae28` |
| `apple/apple_app_attestation_root_ca.pem` | Apple App Attestation Root CA, ECDSA P-384, 2020 to 2045 | `1cb9823ba28ba6ad2d33a006941de2ae4f513ef1d4e831b9f7e0fa7b6242c932` |

Fetched on 2026-12-27. The three Google files are the three "Root
certificates" on Google's page, byte for byte. Apple prints no
fingerprint, so its file is checked only as Apple's HTTPS serves it.

An Android chain ends with its own copy of the root, which is matched by
its key, not by the certificate. Google's "Previously issued root
certificates" carry the RSA root's key too (one of them, from 2016,
expired on 2026-05-24 and phones still send it), so they need no file
here.

The ML-DSA root needs a `cryptography` that reads ML-DSA keys, which
`uv.lock` pins. With an older one that root is left out with a warning,
and the others still work.

A platform whose folder is empty refuses every attested registration from
it, saying it trusts no root.
