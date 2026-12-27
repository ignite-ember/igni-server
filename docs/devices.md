# Devices: phones that sign decisions

igni mobile registers the phone it runs on as a **device** with two P-256
signing keys, made in the phone's secure hardware:

- **quick** signs without a prompt, from the phone's first unlock on: a
  Reject, or an Allow on a low-tier ask, from a notification.
- **strong** asks for Face ID, Touch ID or a strong fingerprint each time
  it signs, and stops working when the enrolled faces or fingers change.

Each key's `kid` is its RFC 7638 thumbprint, which a signed decision
names. Only an active device's keys verify: revoking a device (the
person, from the phone or by Sign Out, or an admin, below) takes its keys
out of the person's active keys at once, and keeps the record, so a
decision it signed can still be traced to it. The phone's side is igni mobile's
`clients/web/src/mobile/device.ts`; `tests/test_a_device_binding_is_the_one_the_phone_makes.py`
pins the hashes both sides compute.

## The routes

All under `/v1/me/devices`, for a person's own signed-in session only:
not an app, a space, a cloud VM's session, or a session an API key
bought. Each POST and DELETE is audited, a refused registration with the
reason it was refused.

| Route | Answer |
| --- | --- |
| `POST /v1/me/devices/challenge` | `{"challenge", "expires_in"}`: a one-time value, good for 300 seconds, for this session's next registration. |
| `POST /v1/me/devices` | `201` and `{"id", "platform", "name", "created_at", "attested", "kids": {"quick", "strong"}}`; or a refusal, below. |
| `GET /v1/me/devices` | `{"devices": [{"id", "platform", "name", "created_at", "attested"}]}`: the person's active devices, oldest first. |
| `DELETE /v1/me/devices/{id}` | `204`; `404` for a device that is not the person's or is revoked already. |

A registration is `{"platform": "ios" | "android", "name", "challenge",
"keys": {"quick": JWK, "strong": JWK}, "attestation"}`. It spends its
challenge, which must be the same session's (the person, the
organisation and the session's `iat`). A refusal is
`{"error", "detail"}`:

| Status | `error` | When |
| --- | --- | --- |
| 409 | `challenge_unknown` | The challenge is spent, expired, unknown or another session's: ask for another. |
| 422 | `attestation_refused` | The attestation does not show a trusted phone; `detail` says what it lacks. |
| 409 | `key_registered` | One of the keys is registered already. |
| 409 | `too_many_devices` | The person has 10 active devices. |
| 403 | `no_organisation` | The person is in no organisation. |
| 503 | `revocation_list_unavailable` | The deployment checks Android phones against Google's revocation list and could not read it; the challenge is not spent. |

## Admins revoke phones, and leaving revokes them all

A lost phone, or a leaver's, is a credential still out there. An admin of
the organisation sees its phones and revokes any of them; not a member,
and not a session an API key bought. A revocation is audited with whose
phone it was (`detail.user_id`).

| Route | Answer |
| --- | --- |
| `GET /v1/portal/devices` | `{"devices": [{"id", "user_id", "platform", "name", "created_at", "attested", "security_level", "revoked_at", "revoked_by"}]}`: the organisation's active phones, oldest first. `?user_id=` for one person's, `?revoked=true` for the revoked ones too. |
| `DELETE /v1/portal/devices/{id}` | `204`; `404` for a phone that is not the organisation's or is revoked already. |

The ways a person stops being a member revoke every phone of theirs, the
way they already stop the person's sessions, VM credentials and API keys:

- an admin deactivating them (`PATCH /v1/portal/team/{id}/status`): in
  every organisation they are in, as the account is deactivated;
- the identity provider deprovisioning them over SCIM, by `active: false`
  or `DELETE /scim/v2/Users/{id}`: the same;
- an admin removing them (`DELETE /v1/portal/team/{id}`): in that
  organisation.

`revoked_by` says who: the person's id, the admin's, or
`scim:identity-provider`. Bringing a person back brings no phone back:
they register theirs again, and igni mobile offers to.

A decision signed before a revocation stays valid. The service that took
it checked the signature then and keeps its record; nothing checks it
again, and the phone's row and keys are kept, so the record still traces
to the phone. A service that kept the person's keys may accept the
revoked phone's signature for up to 30 seconds more (below).

## Services read a person's keys

A service checking a decision signed on a phone (DocChain) reads the
person's active keys with its service token, for the organisation the
token names, like the rest of the directory
([service-identity.md](service-identity.md) §7):

`GET /v1/directory/people/{user_id}/device-keys` answers a JWK set, oldest
phone first:

```json
{"keys": [{"kty": "EC", "crv": "P-256", "x": "…", "y": "…",
           "kid": "<RFC 7638 thumbprint>", "use": "sig", "alg": "ES256",
           "role": "quick", "device_id": "dev_…"}]}
```

A revoked phone's keys are not in it, and a former member's set is empty;
somebody who is not a member is a 404. A service keeps the answer at most
`Cache-Control: private, max-age=30`, so a revoked key verifies for at most
30 seconds after it was revoked, at a service that kept it. A person's
own session, an app's or a platform client's token is refused.

## What the attestation must show

What binds the keys to the registration:

- On Android each key's attestation challenge is
  `SHA-256("igni-device-v1." + challenge)`.
- On iOS App Attest's client data hash is
  `SHA-256("igni-device-v1." + challenge + "." + kid(quick) + "." + kid(strong))`.

**Android key attestation** (`{"format": "android-key", "quick": [...], "strong": [...]}`,
each key's chain, leaf first, base64url DER) is checked offline, so an
air-gapped deployment can use it. For each key: the chain ends at a Google
hardware attestation root in the `google` folder of
`app/services/devices/roots/`, matched by its key (the chain's own copy
of the root is not dated: Google's 2016 certificate for its RSA root
expired on 2026-05-24 and phones still send it), each certificate below
it in date and signed by the next, and only the leaf describes a key; the
leaf's key is the registered key; it is kept in the TEE or StrongBox, was
made there, signs with EC P-256 and carries the challenge; the bootloader
is locked and the system verified; the app that made it is
`sh.igni.mobile`, signed with a certificate in
`MOBILE_ANDROID_CERT_FINGERPRINTS`. The strong key must need a strong
biometric each time it signs.

**Google's revocation list**, of attestation certificates whose keys
leaked or whose phones' keystores had a flaw, is checked only where a
deployment asks: set `MOBILE_ANDROID_REVOCATION_LIST_URL` to
`https://android.googleapis.com/attestation/status`, or to a mirror of it
for a deployment that cannot reach Google. Unset, nothing is fetched and
the check above stays offline. Set, a chain holding a listed certificate,
revoked or suspended, is refused (`attestation_refused`, with Google's
reason). The list is read when an Android phone registers and kept for an
hour; if it cannot be read, the last list read in the past day stands in,
and with none the registration is refused with `503`
`revocation_list_unavailable`, before its challenge is spent, so the phone
can try again with it. An iPhone's registration never reads it.

**App Attest** (`{"format": "apple-app-attest", "key_id", "object"}`) is
checked as Apple's "Validating apps that connect to your server" says:
the certificates chain to the Apple App Attestation Root CA in the
`apple` folder of `app/services/devices/roots/`; the nonce is
`SHA-256(authenticatorData + clientDataHash)`; the key id is the attested
key's SHA-256; the app is `MOBILE_IOS_TEAM_ID` + `.sh.igni.mobile`; the
counter is 0; the environment is `MOBILE_APP_ATTEST_ENVIRONMENT`
(`production` unless a deployment accepts Xcode's development builds).
The attested key and its public key are kept, for assertions at the token
exchange later.

**No attestation** (`{"format": "none", "why"}`: a simulator, an emulator)
is refused unless `MOBILE_ALLOW_UNATTESTED_DEVICES=true`, a lab's switch;
the device is then registered with `attested: false`.

igni server ships with the roots Google and Apple publish: Google's
three (RSA, ECDSA and ML-DSA) and the Apple App Attestation Root CA. The
folder's `README.md` lists each with its SHA-256, and
`tests/test_the_vendor_attestation_roots.py` pins them. A root whose key
the installed `cryptography` cannot read (the ML-DSA one, below the
version `uv.lock` pins) is left out with a warning.

A platform whose roots folder is empty, or whose app identity setting is
unset, refuses every attested registration from it and says which.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `MOBILE_IOS_TEAM_ID` | empty | The Apple Team ID igni mobile for iOS is signed with. |
| `MOBILE_ANDROID_CERT_FINGERPRINTS` | `[]` | SHA-256 fingerprints of igni mobile for Android's signing certificates, as JSON. |
| `MOBILE_APP_ATTEST_ENVIRONMENT` | `production` | `development` accepts Xcode's debug builds. |
| `MOBILE_ALLOW_UNATTESTED_DEVICES` | `false` | Labs only. |
| `MOBILE_ANDROID_REVOCATION_LIST_URL` | empty | Google's revocation list of Android attestation keys, or a mirror; empty checks none and fetches nothing. |
