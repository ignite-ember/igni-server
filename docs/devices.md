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
reason it was refused; a push token only when it is new or changed, since
igni sends it each time it runs.

| Route | Answer |
| --- | --- |
| `POST /v1/me/devices/challenge` | `{"challenge", "expires_in"}`: a one-time value, good for 300 seconds, for this session's next registration. |
| `POST /v1/me/devices` | `201` and `{"id", "platform", "name", "created_at", "attested", "kids": {"quick", "strong"}}`; or a refusal, below. |
| `GET /v1/me/devices` | `{"devices": [{"id", "platform", "name", "created_at", "attested"}]}`: the person's active devices, oldest first. |
| `DELETE /v1/me/devices/{id}` | `204`; `404` for a device that is not the person's or is revoked already. |
| `PUT /v1/me/devices/{id}/push` | `204`: the phone's push token is kept (see [Pushes](#pushes)); `404` where the server sends no pushes, or for a device that is not the person's or is revoked. |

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

## Who reads a person's keys

Two kinds of caller check a decision signed on a phone against the
person's active keys, for the organisation their token names:

- a service (DocChain), with its service token, like the rest of the
  directory ([service-identity.md](service-identity.md) §7), for anyone in
  that organisation;
- a person's own igni, with their session on their desktop or their cloud
  VM, before it runs the call a decision allows. It reads only the
  person's own keys and those of the approvers their group names
  ([group-approvals.md](group-approvals.md)); with nobody named, only the
  person's own. Anyone else's is answered as somebody who is not a member
  (the same 404), so the route tells a person nothing about who is in the
  organisation.

`GET /v1/directory/people/{user_id}/device-keys` answers a JWK set, oldest
phone first:

```json
{"keys": [{"kty": "EC", "crv": "P-256", "x": "…", "y": "…",
           "kid": "<RFC 7638 thumbprint>", "use": "sig", "alg": "ES256",
           "role": "quick", "device_id": "dev_…"}]}
```

A revoked phone's keys are not in it, and a former member's set is empty;
somebody who is not a member is a 404. A caller keeps the answer at most
`Cache-Control: private, max-age=30`, so a revoked key verifies for at most
30 seconds after it was revoked, at a caller that kept it. An approver
taken off the group, or who left, is no longer readable by the group's
people. An app's or a platform client's token is refused.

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
biometric each time it signs. Not checked: Google's online revocation
list of attestation keys.

**App Attest** (`{"format": "apple-app-attest", "key_id", "object"}`) is
checked as Apple's "Validating apps that connect to your server" says:
the certificates chain to the Apple App Attestation Root CA in the
`apple` folder of `app/services/devices/roots/`; the nonce is
`SHA-256(authenticatorData + clientDataHash)`; the key id is the attested
key's SHA-256; the app is `MOBILE_IOS_TEAM_ID` + `.` + `MOBILE_APP_ID`; the
counter is 0; the environment is `MOBILE_APP_ATTEST_ENVIRONMENT`
(`production` unless a deployment accepts Xcode's development builds).
The attested key and its public key are kept with the device.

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

## Sign-in

igni mobile's sign-in (SRV-3) is attested the same way, so that another app
naming igni mobile's client id gets no session. Its token request
(`POST /v1/auth/oidc/token`) carries `attestation`, as JSON:

- iOS: `{"format": "apple-app-attest", "key_id", "object"}`, from an App
  Attest key made for this sign-in, the digest below its client data hash.
- Android: `{"format": "android-key", "chain": [...]}`, the certificate chain
  of a key made for this sign-in and deleted after it, the digest below its
  attestation challenge.
- `{"format": "none", "why"}` where the phone cannot attest.

The digest is `SHA-256("igni-sign-in-v1." + code + "." + code_challenge)`,
with the one-time code and the sign-in's own PKCE challenge. A refusal is
`401 invalid_client` with the reason in `error_description`, and the code is
spent.

It is required once `MOBILE_IOS_TEAM_ID` or `MOBILE_ANDROID_CERT_FINGERPRINTS`
is set, on both platforms: with one set, phones on the other cannot sign in.
With neither set there is no app to compare with, and with
`MOBILE_ALLOW_UNATTESTED_DEVICES=true` phones need not attest; the Continue
page is then the guard. The checks are in
`app/services/auth/native_attestation.py`.

## Pushes

A phone hears of an ask while igni is open (SRV-5). To show one on a
locked phone, a push has to come from Apple or Google, which push only
for whoever signed the app. Ignite Ember hosts nothing, a push relay
included, so igni's own app gets no pushes. An organisation that wants
them builds igni mobile under its own developer accounts ("Your own
build", below) and runs **a push relay** (SRV-9, `igni-push-relay`) that
holds that app's credentials; igni server asks it to push. Off by default.

- **Turning it on.** `PUSH_RELAY_ENABLED=true`, `PUSH_RELAY_URL`, the
  relay's address, and `PUSH_RELAY_KEY`, the key the relay made for the
  deployment, which igni server sends as a bearer token; the relay keeps
  only its hash. No address is built in, and until one is set no phone is
  pushed (Helm: `mobile.pushRelay` and `secrets.pushRelayKey`). `IGNI_AIR_GAPPED=true`,
  the same switch as the client's, keeps pushes off whatever else is set.
  A server whose pushes are turned on but cannot go out (air-gapped, or no
  address or key) says so at startup.
- **The phone's token.** Once set up for approvals, igni mobile sends
  `PUT /v1/me/devices/{id}/push` with `{"provider": "apns" | "fcm",
  "token", "environment": "production" | "sandbox"}` each time igni runs:
  the token its push service issued it, and for APNs which of Apple's
  environments issued it. It is kept on the device, the token sealed as
  igni server's other credentials at rest are (`SECRET_ENCRYPTION_KEY` or
  the key service; `tools/rotate_secret_key.py` re-seals it), and opened
  only to hand it to the relay. A subject-access export says which service
  issued it and when, not the token. A server that sends
  no pushes answers `404` and keeps nothing, which the phone takes to
  mean no pushes. A revoked phone's token is forgotten with it.
- **What is sent.** When an ask waits, each approver told of it now gets
  their active phones with a token named to the relay in one call,
  `POST /v1/pushes` with `{"org", "slug", "to": [{"provider", "token",
  "environment"}]}`: the organisation's id, the ask's DocChain slug and the
  tokens, never the tool, its input, who asked or why. The relay pushes
  "An agent is waiting on you" with the two ids; the phone reads the ask
  itself before it shows more. DocChain sending the same version again
  pushes nobody twice.
- **Dead tokens.** The relay answers each phone `sent`, `gone` or
  `failed`. A `gone` token (APNs 410, FCM `UNREGISTERED`) is dropped from
  its phone, unless the phone has sent a new one since; the phone sends
  its new token the next time igni runs.
- **When it fails.** A relay that cannot be reached, refuses the key or
  answers otherwise is logged, without any token, and the ask's
  notification stands.

`tests/test_nothing_phones_home.py` allows the relay's host, as the
setting's default, and no other host of Ignite Ember's;
`tests/test_igni_reaches_nothing_outside_the_network.py` shows an ask
reaching nothing outside the network with pushes off or air-gapped, and
only the relay's host with them on.

## Your own build

An organisation can build igni mobile under its own Apple and Google
developer accounts, with an app id of its own such as `com.example.igni`:
lower-case letters and digits, in dotted parts, the same on both platforms.
Three places name it, and all three must agree:

1. `IGNI_APP_ID` in igni-app's `clients/mobile/app.xcconfig`, before the
   app is built.
2. `MOBILE_APP_ID` on igni server (Helm: `mobile.appId`), with the team id
   and signing certificates that signed the build. A deployment signs in
   and registers phones for one app: with its own id set, igni's own app no
   longer signs in there.
3. `RELAY_APNS_TOPIC` on the push relay, for pushes to iPhones.

The steps, from the app id to the MDM, are in igni-app's
`docs/mobile/OWN_BUILD.md`.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `MOBILE_APP_ID` | `sh.igni.mobile` | The app's iOS bundle id and Android package. |
| `MOBILE_IOS_TEAM_ID` | empty | The Apple Team ID igni mobile for iOS is signed with. |
| `MOBILE_ANDROID_CERT_FINGERPRINTS` | `[]` | SHA-256 fingerprints of igni mobile for Android's signing certificates, as JSON. |
| `MOBILE_APP_ATTEST_ENVIRONMENT` | `production` | `development` accepts Xcode's debug builds. |
| `MOBILE_ALLOW_UNATTESTED_DEVICES` | `false` | Labs only. |
| `PUSH_RELAY_ENABLED` | `false` | Push approvals to phones through your push relay. |
| `PUSH_RELAY_KEY` | empty | The deployment's key for your relay. A secret. |
| `PUSH_RELAY_URL` | empty | Your relay's address. Empty, no phone is pushed. |
| `IGNI_AIR_GAPPED` | `false` | Keeps pushes off, whatever else is set. |
