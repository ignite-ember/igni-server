# Attestation roots

The roots igni server trusts when a phone registers (`docs/devices.md`),
as PEM files, one certificate each. They are public: each vendor
publishes them.

- `google/`: Google's hardware attestation roots, which Android key
  attestation chains end at. Published at
  <https://developer.android.com/privacy-and-security/security-key-attestation#root_certificate>.
  Google's software attestation root, which emulators chain to, must not
  be here.
- `apple/`: the Apple App Attestation Root CA, which App Attest's
  certificates are issued by. Published at
  <https://www.apple.com/certificateauthority/private/>.

A platform whose folder is empty refuses every attested registration from
it, saying it trusts no root.
