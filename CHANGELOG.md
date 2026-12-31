# Changelog

Notable changes to igni server, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html); while the major
version is 0, a minor version may change an interface, and its entry says so.

The version is the one in `pyproject.toml`, which `/version`, the Helm
chart's `appVersion` and the release image tags all read
(`tests/test_one_version_number.py`). [docs/RELEASING.md](docs/RELEASING.md)
is how a release is cut.

Security fixes are listed under **Security** with their advisory or CVE
identifier. [SECURITY.md](SECURITY.md) is how to report one.

## [Unreleased]

### Added

- **Sealed secrets** (`docs/service-identity.md` §17.5): a secret a service may use in a function and nobody can read
  back. No VM gets it, and a VM does not fall back to a normal one it replaces. Each names the services that may use it
  and the exact systems it may be used with. New secrets on the portal are sealed unless the person says otherwise;
  over the API a `PUT` without `sealed` stores a normal one, as before.
- **The organisation has secrets of its own**, the earliest level: every cloud VM gets the normal ones. On the portal
  they are under Cloud workspaces › Secrets.
- **An admin can lock a secret** of the organisation, a VM profile or a group, so that no level below replaces it, and
  let a group or a VM profile **take sealed secrets only**.
- **Functions** (`docs/service-identity.md` §23): a service whose extension asks for the new grant `functions` uploads
  small programs for one organisation, which Fleet is to run with sealed secrets. Each package is checked before it is
  kept. On the service's page an admin sees what every function reaches, gives further addresses, and stops them all.
  Running them needs a Fleet that does; until then a package stays `uploaded`.

### Security

- A malformed request to store a secret is refused without repeating it. The 422 quoted the body, and so the value, back
  to whoever sent it.

### Changed

- **Spaces never count towards the licence.** `app_vms` is how many apps may exist at a time; no space takes a place
  under it, an app's or a person's. The field keeps its name and existing licences stay valid. Fleet enforces the
  number, so this takes effect with the Fleet release after 0.2.3. The optional space limits of the deployment, the
  organisation and the group are as they were: none unless an admin sets one.
- **An app with very many spaces is read in pages**: when it is deleted, and when a change of its own reaches the
  producers feed.

## [0.21.0] - 2026-12-30

**People can keep further cloud spaces**, and **an agent's ask can be decided on a phone**, signed there where a group
requires it. Both are off until an admin turns them on for a group. The offline bundle carries **Fleet 0.2.3** (was
0.2.1). **Upgrade Fleet's node agents, then its gateway, to 0.2.3 first**: further spaces and asks decided elsewhere
need igni 1.0.32 in the VM, which its image carries. Asks decided on a phone also need a DocChain with signed
decisions; the bundle's 0.4.1 has none. The chart is 0.10.0: the app's id, signers and push relay under `mobile`.

### Added

- **Admins see and erase the spaces people make, and a removed person's go with them** (SRV-13,
  `docs/service-identity.md` §17.8). `GET /v1/portal/orgs/{org_id}/spaces` lists every further space with its owner,
  profile and last use; `DELETE /v1/portal/orgs/{org_id}/spaces/{space_id}` erases one as its person could, audited
  with whose it was. Cloud workspaces has a **People's spaces** tab for both. Removing somebody from the organisation
  now removes their spaces from the producers feed with their own VM, kept for the same retention and under the same
  legal hold (they were left inactive); a discard (`POST …/members/{user_id}/discard`) covers them, and
  `GET …/erasures` names a space's `owner`. Deactivation, by an admin or over SCIM, still only suspends them.
- **A decision on an ask from a person's further space wakes that space** (SRV-6, `docs/docchain-decisions.md`).
  DocChain's watch event names the ask and its person, not where it was raised, so the decision used to wake the
  person's desktop or default VM while the run waited in the space. igni in a further space now records each ask it
  publishes, with the space's own session (`PUT /v1/me/docchain-asks/{slug}`, `204`; `403` for any other session;
  `409 ask_recorded_elsewhere` when another space recorded it first), and the decision's `approval_decided` item goes
  to `space:<id>`. A decision for anybody else, on an ask no space recorded, or after the space is deleted wakes the
  person as before. A further space now has its person's extensions for service items, which until now gave it none.
  Not audited (bookkeeping, as a push token); in the person's subject-access export, through their space; kept 31 days
  and dropped with its space. `write_default_seed_migration.py` now follows a migration that joins two heads. Tenant
  migration `t0068_docchain_ask_spaces`; `t0067` and shared-plane `0056` only join the approvals and spaces chains.
- **A person's further spaces reach Fleet, and their VMs work as the person.** The producers feed lists each as
  `space:<id>` with `owner: {"kind": "person", "id"}`, on the profile it runs on, active by its person's standing
  and group mode, under their legal hold. A `vm-sign-in` naming `space` issues that space's VM credential; it buys
  the person's session carrying `space`, `space_name` and the space's id as `inc`, so igni in the space gets the
  person's group pack (with the space's own `workspace`), approvals and secrets, and every audited request it makes
  records `{"space_id"}`. `POST /v1/platform/orgs/{org_id}/producers/space/{space_id}/sign-in-wanted` (and
  `.../scheduled-sign-in/check`) tells the person their space's runs wait, naming it. Signing out, removal and
  deactivation revoke the spaces' credentials too; a person sees and revokes them among their own. The export
  includes the spaces' VM records. Shared-plane migration 0055 (`producer_feed.owner_user_id`) and tenant migration
  t0064 (a group's listed profiles mark spaces). The contract Fleet and igni-core build on is
  `docs/service-identity.md` §17.7.
- **People make, rename and delete their own spaces.** A person's cloud VM becomes their default space (still
  `person:<id>`, on their group's profile, never deleted); `POST /v1/me/spaces`, `PATCH /v1/me/spaces/{id}` and
  `DELETE /v1/me/spaces/{id}` make further ones (`space:<id>`) on a profile their group offers, within its
  `max_spaces`. `GET /v1/me/vm-profiles` is the new-space form's list, and `GET /v1/me/cloud` adds `spaces`, the
  default first. A refusal is `{"error", "detail"}` the app can show (`space_limit`, `profile_not_offered`,
  `space_name_taken`, …). Audited; in the subject-access export; deleted with the account or on erasure. A space
  whose profile the group stops offering runs on the group's own and says why. Tenant migration t0063.
- **A group lists the VM profiles its people may pick for a further space, and how many spaces they may keep.**
  `PUT /v1/portal/orgs/{org_id}/groups/{group_id}/space-profiles` sets both, whole, and the VM profile assignments
  page shows and edits them per group. `max_spaces` counts each person's default space (their VM until now) and
  starts at 1, so no group gains a space until an admin raises it; a group's own profile is always one they may
  pick. Audited; copying a group copies both. Tenant migration t0062 (`org_group_vm_profiles`,
  `org_groups.max_spaces`).
- **Phones register as devices with attested signing keys** (`/v1/me/devices`, [docs/devices.md](docs/devices.md)):
  igni mobile registers a quick and a strong P-256 key against a one-time challenge, attested by App Attest on iOS or
  by Android key attestation, which is checked offline. A phone that cannot attest is refused unless
  `MOBILE_ALLOW_UNATTESTED_DEVICES` is set; revoking a device takes its keys out of the person's active keys. Each
  registration, refusal and revocation is audited; a subject access request returns the person's phones and their keys'
  `kid`s, and the records of processing list them. New settings: `MOBILE_IOS_TEAM_ID`,
  `MOBILE_ANDROID_CERT_FINGERPRINTS`, `MOBILE_APP_ATTEST_ENVIRONMENT`. Tenant migration `t0064_devices`.
- **Services, and a person's own igni, read phone keys** (`GET /v1/directory/people/{user_id}/device-keys`,
  [docs/devices.md](docs/devices.md)): a person's active phone keys as a JWK set, each with its `kid` and `role`, for
  checking a decision signed on a phone. A service reads anyone's in its organisation. A person's own session, on their
  desktop or cloud VM, reads only their own keys and those of the approvers their group names; anyone else's is
  answered as a non-member's. Kept by the caller for at most 30 seconds.
- **The vendors' attestation roots ship with igni server** (`app/services/devices/roots/`): Google's three hardware
  attestation roots (RSA, ECDSA P-384 and ML-DSA-87) and the Apple App Attestation Root CA, each pinned by its SHA-256
  in `tests/test_the_vendor_attestation_roots.py`, so real phones register attested. An Android chain's own copy of
  its root is matched by key and no longer dated, since Google's 2016 certificate for its RSA root expired on
  2026-05-24 and older phones still send it. A root the installed `cryptography` cannot read is left out with a warning.
- **Admins revoke phones, and leaving revokes them all** (`/v1/portal/devices`, [docs/devices.md](docs/devices.md)): an
  org admin lists the organisation's phones, or one person's, revoked ones on request with who revoked each, and revokes
  any of them. Deactivation, by an admin or over SCIM, and removal from the organisation revoke every phone of the
  person's, so nothing they sign on one verifies from then on; decisions signed before stay valid. A person brought back
  registers their phone again.
- **A group's approval settings reach its people's igni.** An org admin sets a group's tier rules, the tier from which a
  decision has to be signed on a phone, the DocChain project requests go to and who decides them: the **Approvals**
  section of the group's **General** tab, or `GET` and `PUT /v1/portal/groups/{group_id}/approvals`, audited. Each
  person in the group gets them in their signed pack as `approvals`, with mode `ask`; a group without settings leaves
  the pack, its signature and its ETag as they were. Tenant migration t0063 adds `org_groups.approvals` and
  `org_group_approvers` ([docs/group-approvals.md](docs/group-approvals.md)).
- **Approval pushes go through a push relay the customer runs, where the operator opts in** (`PUT /v1/me/devices/{id}/push`,
  [docs/devices.md](docs/devices.md), "Pushes"): igni mobile gives its push token, and when an ask waits, each
  approver's phones are pushed through that relay, which is sent the organisation's id, the ask's slug
  and the phones' tokens and nothing else. A token the relay reports gone is dropped; a revoked phone's is forgotten.
  Off by default: `PUSH_RELAY_ENABLED` with the `PUSH_RELAY_URL` and `PUSH_RELAY_KEY` of the relay turns it on,
  and `IGNI_AIR_GAPPED` keeps it off whatever else is set; off, the route answers 404, which the phone takes to mean no
  pushes, and nothing leaves the network. No relay address is built in, so the code names no Ignite Ember host and
  pushes stay off until an operator sets one. A push token is audited when new or changed, by provider only. It is
  stored sealed, as the other credentials at rest are, and the key rotation tool re-seals it; a subject-access export
  says which service issued it and when, not the token. The supplier register, the DPIA, the records of processing and
  the network diagram name Apple and Google, through the relay, as recipients the customer can choose. Tenant migrations `t0065_device_push` and
  `t0066_push_token_sealed`, which drops any token stored before it was sealed; the phone gives it again.
- **An organisation can run its own build of igni mobile** ([docs/devices.md](docs/devices.md), "Your own build").
  `MOBILE_APP_ID` (Helm: `mobile.appId`) names the app that signs in and registers phones, `sh.igni.mobile` unless set.
  Pushes need it: Apple and Google push only for whoever signed the app, and Ignite Ember hosts no relay, so igni's
  own app gets none. The chart also sets the relay: `mobile.pushRelay` and `secrets.pushRelayKey`.
- **A person's igni writes its asks as their agent, so the person can decide on them.** With `actor=agent`, a person's
  token exchange returns their agent's own token for the service: an app's kind of token for `agent-<user id>`, naming
  the person in `agent_of`. DocChain then records the agent as the writer and the person as whom it acts for, and the
  person may approve what their agent asked when the group names no approvers; the agent never approves its own ask. A
  person's revocation now also revokes their agent's token ([docs/service-identity.md](docs/service-identity.md) §9.3).
- **igni mobile signs in through your identity provider** (SRV-3). The phone app is a registered public client,
  `igni-mobile`, with PKCE (S256) required and no secret. It starts `/v1/auth/oidc` with its client id, its redirect
  `sh.igni.mobile:/auth/callback` and its challenge. After the usual round trip with your provider, igni server shows
  its own *Continue to igni mobile* page instead of returning to the portal; the person's tap sends a one-time code to
  the app's redirect, and the app trades it with its verifier at `POST /v1/auth/oidc/token` for an igni session. Only
  that redirect is accepted, character for character, and a wrong verifier spends the code. The tap keeps another app
  that registers the same scheme from getting a session silently when your provider signs people in without asking
  (RFC 8252 §8.6). Nothing changes at your identity provider, and nothing needs setting. Also new:
  `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`, which name the app for later app links
  once `MOBILE_IOS_TEAM_ID` and `MOBILE_ANDROID_CERT_FINGERPRINTS` are set (Helm: `mobile.iosTeamId`,
  `mobile.androidCertFingerprints`), each answering 404 until set. Setting either also makes a sign-in carry the
  phone's attestation that the app is igni's own, App Attest or Android key attestation over that sign-in's code and
  challenge, checked offline ([docs/devices.md](docs/devices.md)); set both, or phones on the other cannot sign in.

## [0.20.0] - 2026-12-24

**Stored secrets can be kept under your own key service**, **a VM profile says whether people get a terminal and the
files**, **Docker runs only where a profile allows it**, and scheduled starts held back by the awake allowance are
shown. The offline bundle carries **Fleet 0.2.1** (was 0.2.0) and **DocChain 0.4.1** (was 0.4.0). **Upgrade Fleet's
node agents, then its gateway, to 0.2.1 first**: an older node is told nothing and runs Docker in every VM. The
terminal and files need igni 1.0.31 in the VM, which Fleet 0.2.1's image carries. 0.19.1 was never published; its
change is here. The chart stays 0.9.0.

### Added

- **Stored secrets can be kept under a key in your own key service**: Vault or OpenBao Transit, AWS KMS, Google Cloud
  KMS or Azure Key Vault (`SECRET_KMS_PROVIDER`). Each secret is encrypted with its own data key, which the service
  wraps; the secret never leaves the server. `SECRET_ENCRYPTION_KEY` is still required. `tools/rotate_secret_key.py
  --apply` moves the stored rows, and `--to-local --apply` moves them back. Off by default.
- **A scheduled start held back by the awake-time allowance is shown, not lost.** Fleet reports a sleeping
  workspace's scheduled wake it did not make because the organisation's awake time was used up (`wake_refused`).
  igni server keeps it once per workspace and time, and the Usage page lists it under "Scheduled starts held back".
  It is never counted among the workspaces stopped unexpectedly. `GET /v1/vm/events` answers it as `refused_wakes`.
- **A VM profile says whether people may use a terminal and the files in their workspace.** Two switches on the
  Behaviour tab, `terminal` (off in a new profile) and `files` (on), given to groups and apps like the rest of the
  profile:
  - igni enforces them inside the VM for every client, at the workspace's next policy poll, without a restart.
    Needs igni 1.0.31 in the VM; an older igni ignores both;
  - an app or an extension asks for a terminal the way it asks for the internet, and the admin sees it on the request;
  - the group and app pages say what their people or users have; both are in the audit trail;
  - t0060 keeps the terminal on for the default profile and for every profile a group has. `files` is on everywhere;
  - `PUT` of a profile replaces it whole, as before: a client that leaves `terminal` out turns it off.

### Fixed

- **A part of an hour is shown in the awake-time messages**: an allowance of an hour and a half read as 1 hour, and a
  shorter one as 0.

### Security

- **Docker is off in an app's and a space's workspace unless its profile turns it on.** Docker is root inside the
  VM, so an app's or an end user's commands could reach igni there through it. A VM profile's new `docker` (the
  Behaviour tab's "Docker in app workspaces", with a warning, audited) decides; a person's workspace runs it as
  before. The producers feed carries the decision, resolved for each producer, and Fleet 0.2.1 enforces it. t0059
  keeps it on for every existing profile whose setup script mentions Docker, so an app built on Docker keeps
  working; **any other app that runs Docker loses it at its next start until an org admin turns it on.**
- **An app's users get a terminal only from a profile given to that app**, never from the organisation's default or a
  group's profile. Until now a host connected to an app's workspace could open one in any app. **An app that offers
  its users a terminal loses it until an org admin gives the app a profile with Terminal on.** So does an app whose
  back end runs commands with the SDK's `session.run_shell()`: igni refuses both.

## [0.19.0] - 2026-12-23

**The audit trail is a hash chain**, **the awake allowance is enforced**, a secret shows the jobs that use it, a VM
profile can narrow its internet to named hosts, and an app chooses the modes its users may pick. The offline bundle
carries **Fleet 0.2.0** (was 0.1.22), whose workspaces run commands as an unprivileged user. **Upgrade Fleet's node
agents and gateway to 0.2.0 first.** The chart stays 0.9.0.

### Added

- **A tamper-evident audit trail:**
  - every trail is a SHA-256 hash chain (`seq`, `prev_hash`, `hash`), and existing events are chained in order;
  - retention keeps a permanent checkpoint where it cuts;
  - `GET /v1/portal/audit-events/verify` and *Activity › Verify the trail* report the first break;
  - the export carries the chain fields (`docs/AUDIT_CHAIN.md`).
- **An enforced awake allowance:**
  - an organisation's own allowance below its ceiling (`PUT /v1/portal/orgs/{org_id}/vm-quota/own`), and a server
    default (`/v1/portal/awake-allowance`);
  - notices at 80% and 100%;
  - `GET /v1/platform/awake-quota`, which Fleet 0.2.0's gateway reads to refuse new wakes.
- **A secret's jobs:** `PUT /v1/me/secrets/uses` takes a cloud VM's report of which jobs name which secrets, names
  only. Each secret shows "Used by…", removing a named one warns, and a person's own reports appear in their
  data-access export.
- **A VM profile's `egress_hosts`:** host names (with `*.` for a domain) and ports, validated, carried in the
  producers feed, and edited as rows with port chips.
- **The modes an app's users may pick:** Ask always; Strict, Plan, Accept edits and Auto switched on per app, with
  Auto off by default. They're carried in the app's signed claim (`user_modes`), and igni-core 1.0.30 enforces them.

### Changed

- **Fleet 0.2.0** in the offline bundle: commands run as an unprivileged user, the awake-time quota is refused at the
  gateway, a volume can be restored in place, and a profile's internet can be narrowed to its hosts.
- **The licence pages** count DocChain as DocChain does: writers and each app count, and reads never do.
- **The restore drill** chains its audit events and checks the chain survives a restore.

### Migrations

- **Shared database:** `0053` (audit chain) and `0054` (enforced allowance).
- **Each organisation's database:** `t0055`, `t0056`, `t0057`, `t0058`.

## [0.18.0] - 2026-12-22

**Artifacts is DocChain**, ids included. The extension is `igni.docchain`, its tools `docchain_*`, the licence module
`docchain`, the images `igni-docchain` and `igni-docchain-embedder`, the dashboard "igni · DocChain" and its metrics
`igni.docchain.*`. **A licence that names `artifacts` is not read as DocChain: reissue it before upgrading.**

The offline bundle carries **DocChain 0.4.0** (was Artifacts 0.1.8), **CodeIndex 0.1.4** (was 0.1.2) and **Fleet
0.1.22** (was 0.1.21): each reads a licence that names `docchain`, and refuses one that names a module it does not know.
DocChain's migrate step runs its own migrations on start, as any DocChain release does. The chart is **0.9.0**.

### Changed

- **DocChain 0.4.0** in the offline bundle (Artifacts 0.2.0's changes included):
  - deleting a document marks it and keeps every version; undelete brings it back, and a purge removes it for good
    only from the end of a chain;
  - lists and counts over what a reader may see look documents up by id, and a reader who may see many has that set
    kept, never read stale: at 1,000,000 documents a list of a 20,000-document reader went from 1.5 s to about 0.2 s;
  - carrying rules grant creating, deleting and a type's own actions; a rule may name a person field; an app may ask
    whether a person may act; a type may keep its documents' owners to its rules; an app may keep a project so that
    only it changes the project's types and rules;
  - unique field values among what is not deleted, library re-releases that pin the exact version, due events that
    name their moment, late watch moments, and approvals matched by group;
  - an app is never a seat; typed metadata and weighted typed relations; documents open to the whole organisation;
    the organisation graph on more than one Neo4j replica.
- **The chart's DocChain dashboard and alert rules** are renamed with the module (`igni-docchain.json`,
  `igni.docchain.*` metrics).
- **A service pages through the organisation's members.** `GET /identity/directory/members` takes `role=` (only the
  members with that role) and `after=` (the last address of the previous page), in address order; with SDK 0.9.0's
  `every_member()` a service sees an organisation past its first 500 members.

### Fixed

- **The offline bundle job's skopeo fallback** pins an `-immutable` image quay keeps, so a release no longer fails when
  quay deletes the image behind a nightly-rebuilt tag.

## [0.17.1] - 2026-12-15

Nothing to migrate. The offline bundle is unchanged (Fleet 0.1.21, Artifacts 0.1.8, CodeIndex 0.1.2), and the chart
stays 0.8.0.

### Fixed

- **A service that stops reporting now raises its alert.** `IgniServerSilent` and `IgniArtifactsEmbedderSilent`
  could never fire with the collector configuration in `observability/`. Its span-metrics connector kept every series
  it built for ever, so a stopped service never lost its `target_info`. The span metrics now expire after five
  minutes; a stopped service's `target_info` is gone about fifteen minutes after it stops. If you run your own
  collector from this configuration, add `metrics_expiration: 5m` to its `span_metrics` connector.

## [0.17.0] - 2026-12-15

Nothing to migrate. An app, or one of its spaces, can call a paid module's service with its own token, and Artifacts
reports to your own Grafana. The offline bundle carries **Artifacts 0.1.8** (was 0.1.7); Fleet stays 0.1.21,
CodeIndex 0.1.2. The chart is **0.8.0**.

### Changed

- **An app reaches a module service only with that service switched on for the app.** igni's token exchange refuses
  an app's or a space's token for a service (`invalid_target`) unless the organisation's admin has switched the
  service on for that app (*Apps › the app › Extensions*). Before, only the organisation's approval was checked. An
  app's workspace only runs the extensions switched on for it, so an app that already uses a service keeps working;
  an app that calls a service from its own code needs the switch on.

### Added

- **A registered service can list its organisation's apps** (`GET /v1/directory/apps`: each app's id, name and
  whether the service is switched on for it; never keys). Artifacts uses it to let an owner name an app on a private
  document.
- **The `igni · Artifacts` dashboard and the `igni-otel.artifacts` alert rules**, in `observability/` and as a chart
  ConfigMap: whether the service and its embedder report, requests and errors, versions written, people in documents,
  how long reading what is out of date takes, whole-tree runs by outcome, the model's answer time, graph calls, the
  embedder's time and the slowest traces. Alerts fire on server errors, slow staleness reads, failing whole-tree runs,
  an unreachable organisation graph and a silent embedder. The panels fill once Artifacts 0.1.8 reports to your
  collector.
- **The offline bundle carries Artifacts 0.1.8.** Artifacts exports traces, metrics and logs over OpenTelemetry to
  the collector you name (`OTEL_EXPORTER_OTLP_ENDPOINT`; nothing is exported while it is empty, and no document text
  is ever recorded). An app or a space can open and change documents as a colleague does, and a private document
  opens to an app once its owner names it in the share dialog. A document lists the documents closest to it in
  meaning. Its client API is described in OpenAPI, for the open `igni-artifacts-client` (PyPI) and
  `@ignite-ember/artifacts-client` (npm) packages.

### Security

- **Artifacts 0.1.8's embedder image** replaces the setuptools that PyTorch brings with a fixed one, which clears
  CVE-2025-47273 (setuptools), CVE-2026-24049 (wheel) and CVE-2026-23949 (jaraco.context) in the image.

## [0.16.3] - 2026-12-14

Nothing to migrate and nothing changed in igni server itself: the offline bundle carries **Fleet 0.1.21**, whose
guest image runs igni-core 1.0.29 (was Fleet 0.1.20, igni-core 1.0.28). Artifacts stays 0.1.7, CodeIndex 0.1.2.

### Changed

- **The offline bundle carries Fleet 0.1.21.** A cloud workspace runs igni-core 1.0.29: an extension can ask the
  model in use for text, a plugin's agent needs a git worktree only when it can change files, and reading another
  process's environment or a secret file through an input redirect is a secret read. Fleet itself is unchanged;
  each producer's writable layer is rebuilt over the new image at its next start.

## [0.16.2] - 2026-12-14

Nothing to migrate and nothing changed in igni server itself: the offline bundle carries the paid modules' new
versions, Artifacts 0.1.7 and CodeIndex 0.1.2 (was 0.1.2 and 0.1.1), and the decision model image installs
igni-core 1.0.29. Fleet stays 0.1.20.

### Changed

- **The offline bundle carries Artifacts 0.1.7 and CodeIndex 0.1.2.** Both report their count against the licence
  band to igni server, and CodeIndex reads the deployment's licence clock, as the registered service with a token for
  an organisation it serves — before, igni server refused both calls, so the portal showed no count for either module.
  Each module's own site is a React app in the portal's design; Artifacts' graph setting is now **Document storage**.
  CodeIndex no longer reads `IGNI_CLIENT_ID`.
- **Artifacts 0.1.7** gives each project its own tree (a tenant migration, run by Artifacts' migrate step, gives every
  existing folder the project of what is filed in it), adds the site's Projects pages, reads a project's links in one
  call and opens a document of a large project without reading the whole project, and reads a whole out-of-date
  chain in one call (`?whole=true`), so fixing one starts at once on a large project; its images take the base's
  security fixes.
- **The decision model image installs igni-core 1.0.29.**
- **The docs name Artifacts' Document storage** where they said its Settings.

## [0.16.1] - 2026-12-13

Nothing to migrate; the cloud live view gains each node's package cache, an added field. The offline bundle carries
Fleet 0.1.20, whose guest image runs igni-core 1.0.28, and the `igni-decisions` image installs igni-core 1.0.28.
Upgrade Fleet first, as its changelog says (the gateway before the node agents; `--check` a node with `[offload]`
first; switch a node only after the new base's layers are built). Then igni server.

### Added

- **What each node's package cache holds, on the Usage tab** (super admin). A new **Package caches** section under
  Disk used shows, per node, whether its pull-through package cache is on and answering, what it holds against its
  limits, how many requests it served itself, and the last error it had. It needs Fleet 0.1.20 on the node; a node
  running an older Fleet says so. The snapshot keeps a cache report missing a field rather than refusing it.

### Changed

- **The offline bundle carries Fleet 0.1.20** (was 0.1.18), whose guest image runs igni-core 1.0.28 (was 1.0.26).
  Fleet 0.1.20: a workspace starts on its previous image while its new layer has never been built; `layers prebuild`
  builds only what is still bound, newest first; a pull-through package cache in the deployment's own object store
  (S3, Cloud Storage, Azure Blob); a layer build that has no room above the free-space floor is refused before it
  starts; a node erasing a large space keeps beating; a wake backs off from a node that does not answer; a drain
  ends while a removed producer's files wait for their erasure; a workspace is never given an empty volume in place
  of its own; a running limit holds while a paused VM resumes; a workspace whose guest answers late after a resume
  is not left frozen; a workspace restored on a cold host answers in seconds; a node never offers a layer it refuses.
- **The `igni-decisions` image installs igni-core 1.0.28** (was 1.0.26).

### Fixed

- **A password too long to hash is refused with a sentence, instead of failing with nothing.** bcrypt hashes at most
  72 bytes, and a longer one made sign-up, reset and change answer 500 and sign-in answer 401, so the person was
  told nothing and could not sign in. Every route that takes a password now answers 422 with "Password is too long:
  use at most 72 characters (fewer with accented letters or emoji).", and the portal says the same before it sends
  anything. The break-glass super-admin key answers 403 rather than 500, and an address nobody has is measured the
  same way as one somebody has, so the two sign-in answers stay identical. Nothing stored changes: a password at the
  limit still signs in.
- **A signed group pack that lands after a session started reaches it** (igni-core 1.0.27, in the guest image and
  the decision model image). A session's permission mode was written once, when it started, so a pack that landed a
  moment later — the normal case for a client that connects as soon as its VM is running — never reached it: the
  session kept asking for every tool call, and so did every workflow run started inside it. A pack that lands now
  moves a session that already exists to the pack's mode, and the group in effect is re-checked before every agentic
  step. A pack that is missing or does not verify is still no policy, and the session asks.
- **Agno stays quiet until the last database migration in flight has finished** (igni-core 1.0.27), so its narration
  cannot interrupt the backend's ready line on stdout.
- **Auto runs unattended** (igni-core 1.0.28, in the guest image and the decision model image). An app's VM
  whose group's approvals policy is Auto starts in Auto: a fresh VM's first step waits for its first verified pack
  instead of being decided in Ask. With no client connected, a call the Bypass guard stops and an agent's pause are
  refused at once instead of waiting 300 s for nobody; with a client connected they are put to the person as before.
  A session keeps the stricter of the mode chosen for it and its VM's policy, leaving plan mode returns to the mode
  before it, and reads (including one that only mentions a danger, and an OData query) run in Auto.

## [0.16.0] - 2026-12-09

The unchecked mode and the layer builds that say what they are doing. An org admin can let a group's people run igni
with **no checks at all** — one switch on the group's General tab, off until they turn it on, and the signed pack
carries it only while it is on. A profile's layer build is shown **while it runs**, with when it started and the step
it is in, so a workspace that waits for its packages no longer looks broken. The offline bundle carries Fleet 0.1.18,
whose guest image runs igni-core 1.0.26, and the `igni-decisions` image installs igni-core 1.0.26. The chart is 0.7.0.
A model connection is **added on its own page** and tested against its provider step by step; each of its models
**keeps its own settings**, on the add page and on a saved connection; and saving a connection **cannot change its
models or their settings**.

Nothing is removed. Shared-plane migrations: none. Tenant migration `t0054_layer_building` (`vm_profile_builds.
started_at`, `vm_profile_builds.step`, both null) and `t0053_allow_unchecked` (`org_groups.allow_unchecked`, not null,
default false). No backfill.

What a customer has to do: upgrade Fleet to 0.1.18 first (node agents and the gateway), then igni server 0.16.0. The
connection pages need nothing done: every existing connection keeps its models, each model's settings and its
provider names.

### Added

- **A model connection is added on its own page, and tested against its provider step by step.** A provider tile,
  then **Address and sign-in**, where **Test connection** asks the provider and what went wrong shows under the field
  it is about. Then its models, then **Each model's own settings**, then its name. What is added is what answered. The
  provider tiles name Microsoft Foundry's OpenAI models (**Microsoft Foundry · GPT and others**) next to its Claude
  ones (**Microsoft Foundry · Claude**).

- **Each model keeps its own settings**, on the add page and on a saved connection: switched on or off, images, its
  longest reply, its requests at a time and, on Claude, how long its prompt cache lives. Anything a model leaves
  empty takes the connection's default.

- **Models are picked, never typed as a list.** On the add page and on a saved connection's Models tab, a model is
  ticked in what the provider listed, or added one at a time by its ID and tested with the connection's own
  credentials before it is added; one that did not pass is added only with **Add anyway**. An own server's Connection
  tab has no Models field.

- **Saving a connection cannot change its models or their settings.** The Connection tab's save carries the
  connection's own fields only — where it is, how it signs in, whether it is on — so it cannot undo a model added,
  switched or re-set on the Models tab or on a model's page, by this admin or by another.

- **Unchecked mode, per group** (I19). A group's org admin can allow igni's new `unchecked` mode with one switch on
  the group's **General** tab (the Default group too): `allow_unchecked` on `PATCH /v1/portal/groups/{id}`, off for
  every group until an admin turns it on. In unchecked mode every tool call runs with **no check at all** — no
  approval, no Bypass guard, no protected paths, no blocked commands, no confirmation list and no deny or ask rules —
  so the switch says so on the page while it is on. A change is audited (`{"allow_unchecked": {"from": "false",
  "to": "true"}}`) and wakes the group's people. The signed pack carries `allow_unchecked: true` only while it is on
  (absent otherwise, so other packs, their signatures and ETags are unchanged); igni-core refuses the mode without
  it. A copied group starts with it off. Needs igni-core with unchecked mode.

  Migration: tenant `t0053_allow_unchecked` (`org_groups.allow_unchecked`, not null, default false). No backfill.

- **A layer build is shown while it runs** (customer ask E-A4). The gateway reports a build while it is going, so the
  profile's Packages tab says **"Building… started 10:41 (apt install)"** instead of the previous result, and the
  person whose workspace waits for it is told so in the app rather than that their cloud is unavailable. The report
  gains `started_at` and `step`; the state gains `building`; a running build is not a failure, so no Rebuild is
  offered while it runs.

  Migration: tenant `t0054_layer_building` (`vm_profile_builds.started_at`, `vm_profile_builds.step`, both null).

### Changed

- **The offline bundle carries Fleet 0.1.18** (was 0.1.17), whose guest image runs igni-core 1.0.26 (was 1.0.24).
- **The `igni-decisions` image installs igni-core 1.0.26** (was 1.0.22).
- **The Helm chart is 0.7.0** (was 0.6.0), for the new `appVersion` and the new build state.

### Fixed

- **The welcome page installs igni-core.** A new organisation's first page told its developers to run
  `brew install ignite-ember/tap/ignite-ember` or `pip install ignite-ember`. Both fail: the PyPI releases are
  yanked and the Homebrew formula no longer exists. It now offers `uv tool install igni-core` and
  `pip install igni-core`.

- **Cloud workspaces · Usage says which suspended workspaces will not start.** A node installed by hand may not
  keep the image its suspended VMs are bound to; those VMs fail to start and the person only sees "cannot
  connect". The gateway now counts them per organisation, node and image in its cloud-live snapshot (as
  `unstartable`), and the page says so in an attention callout above Now: one sentence per entry, per node and
  image for a super admin and per image for the organisation's admins.

### Security

- **The API image ships the fixed OpenSSL, libzstd and glibc.** The scheduled vulnerability scan went red on nine
  HIGH findings in the base OS: CVE-2026-107494 and CVE-2026-124709 (OpenSSL 3.5.9), CVE-2026-124851
  (libzstd 1.5.7+dfsg-1) and CVE-2026-136270 (glibc 2.41-12+deb13u5). The image now installs those security
  updates — `openssl 3.5.10-1~deb13u1`, `libzstd1 1.5.7+dfsg-1+deb13u1`, `libc-bin` and `libc6 2.41-12+deb13u6` —
  beside the zlib1g update it already took.

## [0.15.0] - 2026-12-07

The capacity wave and the customer's D-items. How many workspaces run at once is set level by level (the
server's default, an organisation's ceiling and its own limit, each app's and each profile's), with a priority,
and a wake over a limit or with no room waits in Fleet's queue with its reason and its place in line, which the
portal shows; a profile's failed layer can be rebuilt from the portal; fifteen new alert rules say when the cloud
runs out of room and what to do; an app's VMs approve their own tool calls by the policy its org admin sets
(customer request D-FR2); and an app can hold its workspace awake for a bounded window. The offline bundle carries Fleet 0.1.17 and the `igni-decisions` image installs
igni-core 1.0.22; the chart is 0.6.0. Two alert rules change meaning (see Changed). Upgrade Fleet first (the node
agents and the gateway), then igni server.

Migrations: platform `0050` (`platform_capacity_caps`, one row inserted with the defaults, and
`org_capacity_quotas`) and tenant `t0049_running_limits` (`org_apps.max_running`, `org_apps.priority`,
`vm_profiles.max_running`). No backfill; every new value is null or a default, so nothing changes until someone
sets a limit. Limits are enforced by Fleet 0.1.17 and later; with an older Fleet they are stored and the portal says
they take effect once it is upgraded.

Migrations: platform `0051_layer_rebuild` (`producer_feed.layer_rebuild_at`) and tenant `t0050_layer_rebuild`
(`vm_profiles.layer_rebuild_at`), both nullable, no backfill: no producer is listed again by the upgrade.

Migration: tenant `t0051_approvals` (`org_apps.approvals`, default `ask`). Every app keeps asking until an admin
changes it.

Migrations: platform `0052_keep_awake` (`producer_feed.keep_awake_until`) and tenant `t0052_keep_awake_max`
(`vm_profiles.keep_awake_max_s`), both nullable, no backfill: no workspace is held awake by the upgrade.

### Added

- **An app's VMs approve their own tool calls by policy** (customer request D-FR2). An org admin sets, on the app's
  General tab, how the tool calls in the app's VMs and its spaces' are approved: **Ask** (a connected client, as
  before), **By the group's rules** (Strict: allowed calls run, the rest are refused, nothing waits) or **Approve
  every call in its workspace** (Auto: the VM is the boundary; igni's Bypass guard still stops a dangerous call and
  declines it when no client approves it within five minutes). The app reads it with `GET /v1/apps/{app_id}/approvals`.
  The VM's igni (core with sandbox approvals) gets it as the signed pack's `approvals` claim; a person's pack is
  unchanged and an older igni keeps asking. Every change is audited with what it was. See
  `docs/service-identity.md` §11.4.1.

- **Rebuild a profile's failed layer.** Fleet builds a profile's layer once per packages version, so a build that
  failed for a cause outside the profile (a full disk on the builder, a mirror that was down) stayed failed, and
  every wake was refused `layer_failed`, until the packages changed. The profile's Packages tab now offers
  **Rebuild** beside a failed (not refused) last build (`POST /v1/portal/orgs/{org_id}/vm-profiles/{profile_id}/layer-rebuild`,
  202; 409 unless the last build failed; audited), and saving a profile whose last build failed asks the same, even
  with nothing changed. The request is recorded as the profile's `layer_rebuild_at` (never part of its versions)
  and reaches the gateway on the producers feed as `layer_rebuild_at`; Fleet's gateway from the release after
  0.1.16 builds a layer that failed before it again (an older one ignores the field). See
  `docs/service-identity.md` §12.5.

- **How many workspaces run at once, set level by level.** A super admin sets the server's default and each
  organisation's ceiling, whether people's workspaces count (apps and spaces always do), a priority 1–9, the range
  an organisation's apps may choose from and the longest wait for room (60–3600 s, 15 minutes by default). An
  organisation's admins set its own limit at most at the ceiling, and each app's (with its spaces) and each
  profile's at most the organisation's. Null always inherits. Routes: `GET`/`PUT /v1/portal/capacity-caps`,
  `GET /v1/portal/orgs/{org_id}/capacity`, `PUT …/capacity/own`, `PUT …/capacity` (super admin only),
  `GET`/`PUT /v1/portal/apps/{app_id}/capacity`, `GET`/`PUT /v1/portal/orgs/{org_id}/vm-profiles/{profile_id}/capacity`.
  A refusal is a 422 with one sentence ("At most 10, the limit your server's administrator set."). Lowering a limit
  rewrites nothing below it and stops nothing running: a stored value above it is kept and served clamped
  (`capped_by`). Each save is audited with the values it replaced. The app and profile limits are no part of a
  producer's profile or its version, so saving one re-provisions no VM (`docs/service-identity.md` §11.5).
- **The gateway reads the limits by long poll.** `GET /v1/platform/capacity?since=<revision>&wait=<s>` (a platform
  token) answers the whole resolved document (`schema: 1`) when the revision moved and 304 when it did not; every
  save, and deleting an app or a limited profile, moves the revision and wakes the poll. Cached in Redis by revision.
- **Who waits for room.** Fleet 0.1.17's live snapshot adds `capabilities`, `capacity` and `waiting` (optional; an
  older Fleet's snapshot is taken as before, and an unknown reason or class is kept). `GET
  /v1/portal/orgs/{org_id}/cloud-live` lists the organisation's waiters by name with `summary.waiting` and
  `capacity_enforced`; the node's own words are for super admins only, an organisation's admins read "The servers
  have no room for a workspace of this size right now." The super admin's organisations list gains `waiting`. Every
  limit `GET` says whether the gateway enforces limits at all (`supported`) and has applied the last save
  (`enforced`); the organisation's also says what runs and waits now.
- **The portal sets how many workspaces run at once, and shows who waits for room** (capacity plan §C6).
  - Server limits gains a "Running at once" section: the default limit per organisation, whether people count, the
    longest wait, an organisation's priority and how fast waiting work moves up.
  - An organisation's Cloud workspaces › Limits tab gains its own limit (an org admin's, at most the super admin's
    ceiling) and the super admin's values for it; an org admin reads them as sentences.
  - An app's Cloud tab sets its own limit and, within the organisation's range, its priority. A profile's page sets its
    limit outside the profile's form, so saving it never sets up the profile's workspaces again.
  - Usage lists "Waiting for room": why each start waits, how long, its place in line and, once the cloud knows, about
    when it starts. Super admins see the node's reason under Details. Server › Organisations shows each organisation's
    count.
  - A Fleet before 0.1.17 is named in every section, which stays editable. A save the cloud has not applied yet says
    "Saved. Applying…".
- **A wait that gave up is audited.** `POST /v1/platform/orgs/{org_id}/producers/{kind}/{producer_id}/queue-timeouts`
  (a platform token) answers 202 and writes one system audit record, `producer-vm/queue-timeout`, per event id. A wait
  itself is never audited.
- **Capacity metrics and alerts.** igni server records `igni.cloud.queue.waiting` and `igni.cloud.queue.oldest` per
  organisation and reason (new attribute `igni.queue.reason`), drawn on Cloud workspaces & Fleet. The catalog lists
  Fleet 0.1.17's queue families (`igni_gateway_queue_wait_ms`, `…_queue_admitted_total`, `…_queue_timeouts_total`,
  `…_limit_waits_total`, `…_queue_job_deferrals_total`, `…_queued_connections`, `…_capacity_fetches_total`,
  `…_capacity_source`, `…_capacity_doc_age_s`, and `reason` on `igni_gateway_waiters`). Fifteen new alert rules in
  `igni-otel.fleet` say when the cloud runs out of room and what to do: `IgniNodeRefusingStarts`,
  `IgniCloudOutOfRoom`, `IgniBalloonGrowsRefused`, `IgniBalloonGrowsPartial`, `IgniNodeMemoryThrashing`,
  `IgniNodeNearReserve`, `IgniNodeBelowReserve`, `IgniNodeOvercommitted`, `IgniVmsKilledOom`, `IgniVmsKilled`,
  `IgniWakesTurnedAway`, `IgniWakesWaiting`, `IgniQueueWaitLong`, `IgniQueueTimeouts` and `IgniOrgQueueBacklog`, each
  with a runbook in `docs/observability.md` §6 and a promtool test that fires it and a near miss
  (`make observability-rules-test`, run by CI).

- **An app holds its workspace awake for a window.** A long build on a workspace's VM was cut short when Fleet
  suspended the idle VM. `PUT /v1/apps/{app_id}/keep-awake` with `{"seconds": N}` holds the app's own VM awake,
  and the same under `/spaces/{external_id}` one of its spaces'; asking again extends the window, `DELETE` gives
  it up. A window is bounded by the platform's cap (`cloud.max_keep_awake_s`, an hour by default) and the
  profile's own `keep_awake_max_s` where it sets one; asking for more is refused, not shortened. The deadline is
  on the producer's feed row, so Fleet 0.1.17's gateway carries it to the node agent, which neither pauses nor
  suspends that VM before it. A held VM still counts as running for the organisation's limits. The portal's Cloud
  workspaces page has a "Held awake until" column, and an org admin can hold a workspace awake or let it go
  (`GET /portal/orgs/{org_id}/keep-awake`, `PUT`/`DELETE
  /portal/orgs/{org_id}/producers/{kind}/{producer_id}/keep-awake`). igni-sdk exposes it to apps.

### Changed

- **`IgniNodeMemoryPressure` keeps its name and means something else.** It fired when less than 10% of a node's
  memory was available, which a full page cache trips with no pressure at all. It now fires when tasks spent over 10%
  of the time waiting for memory (`igni_node_memory_pressure_some_ratio`, Linux PSI) for ten minutes. A silence or a
  route keyed on the name keeps working; a threshold tuned for the old meaning does not.
- **`IgniNodeWakeErrors` no longer counts `insufficient_memory`.** `IgniNodeRefusingStarts` owns a node refusing for
  memory, so one refusal pages once.
- **The offline bundle carries Fleet 0.1.17** (was 0.1.16): running limits, priority and a visible queue enforced by
  its gateway; a stopping node agent unmaps its volumes, so an upgrade no longer leaves VMs failing with
  `dmsetup create …-prep failed: … Device or resource busy`; a layer whose build failed for the builder's own
  reasons is built again after a back-off; a large guest's warm base is built in the background with the time its
  size needs, and half-built bases are removed; builds and suspends are refused while the data disk is nearly full;
  and the guest image's identity follows its contents. Its guest image runs igni-core 1.0.24. Fleet's own changelog
  has the upgrade steps; the gateway applies its migrations 22 and 23 at start.
- **The `igni-decisions` image installs igni-core 1.0.22** (was 1.0.21).
- **The Helm chart is 0.6.0** (was 0.5.2), for the new `appVersion`, the capacity alert rules and the Cloud
  workspaces & Fleet dashboard's queue panels.
- **A patch release can come from its hotfix branch** (`release/<major>.<minor>.x`), not only from main, when the
  branch holds a release tag of that minor and CD passed on it. `docs/RELEASING.md` says how to cut, fix, tag and
  release a hotfix. `:latest` moves only to the newest release.
- **A VM whose write of its new credential was lost keeps its family.** The credential one generation behind the
  current one, presented while the current one has never been presented, is taken once as a retry of that rotation:
  the current one is invalidated, a new one is issued, and the retry is audited as its own event (route
  `vm-credential/retried`, detail `vm_credential_retried` with the generations). This replaces the 60-second retry
  that answered with the same successor, so a suspend that outlasts a minute no longer revokes an app. A second
  retry, the invalidated credential, the one behind once the current has been presented, and anything older still
  revoke the family. Every successor is now drawn at random (`docs/service-identity.md` §16). No migration.

### Fixed

- **A waiter's place in line starts at 1.** The gateway's cloud-live snapshot and its queue-timeout report now
  refuse a `position` of 0, as the capacity contract says (§C3.10, §C3.11): the server took 0 and the portal hid
  "Nth in line" below 1. A 0 is a gateway's bug (Fleet counts from 1), so it is refused with a 422 rather than
  quietly read as first in line.

## [0.14.2] - 2026-12-07

Additions only, nothing removed. A cloud VM lost without being saved is recorded and shown (tenant migration
`t0048_vm_killed_events` adds its table), Cloud workspaces › Usage shows each workspace's disk space, and
`GET /v1/portal/orgs/{org_id}/vm-profiles/{profile_id}` answers. The offline bundle carries Fleet 0.1.16, whose node
agents no longer let one VM's memory take a node down and whose guest image runs igni-core 1.0.21; the
`igni-decisions` image installs igni-core 1.0.21. Upgrade Fleet's node agents first (with their new systemd unit),
then the gateway, then igni server.

### Added

- **A cloud VM lost without being saved is reported, with why and what it kept.** When Fleet's node agent was killed
  (out of memory, a crash, the server restarting) or a VM's own process exited, the next wake booted the VM again and
  nobody was told its running processes were gone. With a Fleet gateway that reports them, each loss arrives at
  `POST /v1/platform/orgs/{org_id}/producers/{kind}/{producer_id}/vm-events` (a platform token; one record per event
  id, a repeat answers 200), is kept in the organisation's database (tenant migration `t0048_vm_killed_events`) and
  audited as `producer-vm/killed`. Each record carries the sentence shown for it: when and why the VM stopped, and
  whether it starts again where it left off or from a clean boot that kept the workspace's files and lost its
  running processes. The organisation's admins read the last 30 days with `GET /v1/portal/orgs/{org_id}/vm-events`
  and see them on Cloud workspaces › Usage, under the selected workspace's card and as "Stopped unexpectedly";
  a person's session or an app's token reads its own VM's with `GET /v1/vm/events`
  (`docs/service-identity.md` §12.6).
- **Disk used, per workspace and per node.** Cloud workspaces › Usage gains **Disk used**: each workspace on a node
  (awake or paused) shows a bar per disk of its own, its workspace volume used against its size (as its own
  filesystem counts it, with what the node holds for it when that is more) and its memory state on the node; the
  read-only image, packages layer and warm base it shares are named once and never counted as its own. A super admin
  also sees each node's disks with what is free. From Fleet 0.1.16, which measures them every 30 seconds and sends
  them in the live view (`disks` on a VM and on a node, new optional fields: an older Fleet sends none and the
  section says it needs Fleet 0.1.16; an older igni server ignores them). Not kept in the usage history.
- **Disk space in your Grafana.** igni server exports `igni.cloud.vm.disk.usage` and `igni.cloud.vm.disk.limit`
  (by organisation, kind and disk) and `igni.cloud.node.disk.usage` and `igni.cloud.node.disk.limit` (by node and
  disk). The Cloud workspaces & Fleet dashboard draws them and Fleet's own `igni_node_vm_disk_*_bytes` and
  `igni_node_disk_*_bytes`: the fullest workspace volumes, disk used by each VM, what the VMs hold per node, how full
  and how free each node's disks are, and each organisation's disk used against its size.
- **Fleet's memory safeguards and lost VMs in your Grafana.** The Cloud workspaces & Fleet dashboard draws Fleet
  0.1.16's new metrics: each node's memory committed against its host reserve, with what is granted and not backed
  and what is available (`igni_node_memory_*_bytes`), its memory pressure (`igni_node_memory_pressure_some_ratio`,
  `_full_ratio`), balloon grows refused or cut short and guests' deflates below the reserve
  (`igni_node_balloon_*_total`), VMs killed by reason (`igni_gateway_vms_killed_total`) with the events the gateway
  could not hand to igni server, and connection re-authentications by result (`igni_gateway_reauths_total`).

### Changed

- **The offline bundle carries Fleet 0.1.16** (was 0.1.15): one VM's memory no longer takes a node down. The node
  agent's own memory stays a few tens of MiB whatever its VMs hold, each VM runs in a cgroup of its own with its own
  limit and the kernel takes a VM before the agent, each node keeps a host reserve that no placement or balloon grow
  may take (`[memory] host_reserve_mib`, by default the larger of 1 GiB and a tenth of the host's memory, so nodes
  may take fewer VMs), `[balloon] deflate_on_oom` defaults to `auto`, and a VM lost without a suspend is reported
  with why. It also measures each VM's disks, lets a client's connection outlive its token by re-authenticating on
  the open socket, and its guest image runs igni-core 1.0.21: a cloud turn reads only the runs that changed since
  the last one (100 turns: 6.1 MB from PostgreSQL instead of 30.5 MB), a PII refusal names what it found and where
  (never the value) and lets reserved example names pass, a cancel withdraws the run's approvals everywhere, and a
  model switch made before igni server's model list arrived answers `not_ready` instead of calling the model
  unknown.
- **The `igni-decisions` image installs igni-core 1.0.21** (was 1.0.20).
- **The Helm chart is 0.5.2** (was 0.5.1), for the new `appVersion` and the Cloud workspaces & Fleet dashboard's new
  panels.

### Fixed

- **`GET /v1/portal/orgs/{org_id}/vm-profiles/{profile_id}` answers the profile** instead of `405 Method Not
  Allowed` (`PUT` and `DELETE` already lived on that path). It returns the same object as the profile's entry in
  `GET /v1/portal/orgs/{org_id}/vm-profiles`, `last_build` included, to the same people (the organisation's admins
  and a super admin), and `404` for an id the organisation has no profile by, another organisation's among them.

## [0.14.1] - 2026-12-06

Nothing to migrate and no interface changes. The offline bundle carries Fleet 0.1.15, whose guest image runs
igni-core 1.0.20, and the `igni-decisions` image installs igni-core 1.0.20. Upgrade Fleet's node agents first, then
the gateway, then igni server.

### Changed

- **The offline bundle carries Fleet 0.1.15** (was 0.1.14), whose guest image runs igni-core 1.0.20: a long chat no
  longer makes each turn read the whole chat again from the organisation's PostgreSQL (replayed for 100 turns with
  the app's questions after each run, 30.5 MB instead of 869.5 MB), and a tool call the person refuses is counted
  and traced as denied, so the dashboards' denial panels fill.
- **The `igni-decisions` image installs igni-core 1.0.20** (was 1.0.19).
- **The Helm chart is 0.5.1** (was 0.5.0), for the new `appVersion`; the **igni · App sessions** dashboard's
  "Runs per minute and how they failed" lists `run_error`, which igni-app 1.0.20 marks a failed run with.
- **The portal takes `@ignite-ember/ui-css` ^0.3.0** (was ^0.2.4); its contents are those of 0.2.4.

### Fixed

- **An idle deployment's traces no longer grow by the minute.** A long poll — the Fleet gateway's
  `GET /v1/platform/producers?wait=…`, `GET /v1/platform/revocations` and a service's `GET /v1/revocations` —
  exported a span for every SQL statement of every once-a-second recheck while nothing changed, about 190 per
  25-second poll, which was most of Tempo's growth with no one working (about 14 MiB an hour on the measured
  deployment). Only the first read is traced now; the request's span carries `igni.long_poll.rechecks`, and the
  rechecks stay in the request's trace, so their log lines still link to it.

## [0.14.0] - 2026-12-06

Additions only, nothing removed: metrics and logs go to the operator's own OpenTelemetry collector beside the
traces, Grafana dashboards and alert rules read them, Cloud workspaces › Usage draws each workspace's network and
disk traffic, and each model says how much of its input the prompt cache served. Shared-plane migration `0049`
and tenant migration `t0047` add columns only. The offline bundle carries Fleet 0.1.14 (igni-core 1.0.19 in its
guest image), Artifacts 0.1.2 and CodeIndex 0.1.1; the `igni-decisions` image installs igni-core 1.0.19. Fleet
and igni server work at either age; the traffic pipes and node CPU need Fleet 0.1.14, upgraded node agents
first, then the gateway.

### Added

- **How much of the input the prompt cache served.** `GET /v1/portal/usage/models` reports each
  model's `cache_read_tokens`, `cache_write_tokens` and `cache_reported_input_tokens` — the input of the requests
  whose provider reported its cache, so a node that says nothing does not dilute the share — and takes
  `model` to ask for one model alone. Home's **Most-used models** says it beside each model's requests
  ("30 requests · 88% from cache"), and a Claude model's page says it of the organisation's last 30 days for
  its org admins. `GET /v1/portal/usage` reports the same of the whole window as `total_cache_read_tokens`,
  `total_cache_write_tokens` and `total_cache_reported_input_tokens`, for the caller or, with `team`, the
  organisation, and `GET /v1/portal/team` each member's 30 days as `cache_read_tokens`, `cache_write_tokens`
  and `cache_reported_input_tokens`; each is null, not 0, when no provider reported its cache. Home's usage
  totals gain **From the prompt cache** ("91%"), following the You / Team switch and absent when nothing
  reported it, and **Busiest people** and **By group** say it beside each person's requests and each group's
  people, a group's over its members whose provider reported it.

- **A Claude model's prompt cache can be kept for an hour.** A model's own settings on a Claude connection
  (Anthropic, Foundry, Vertex AI, Bedrock) take `prompt_cache_ttl` (`5m` or `1h`; refused on any other
  connection), and `GET /v1/chat/models` lists each model's `prompt_cache_ttl`: `1h` only when every connection
  serving it to the organisation says so. igni-core 1.0.19 sends it as `cache_control`'s `ttl`. A Claude
  connection also takes a connection-wide `prompt_cache_ttl` (tenant migration
  `t0047_prompt_cache_ttl`), set by the **Keep the prompt cache for an hour** switch under the Connection tab's
  defaults; a model's own setting wins over it, and with neither it is five minutes. An hour costs twice as much
  to write and pays when replies come more than five minutes apart; the model page's switch of the same name says
  which value it takes and offers the connection's back.

- **Cloud workspaces › Usage draws each workspace's network and disk traffic as a pipe, and a super admin sees
  how busy the nodes' CPUs are.** Fleet's live snapshot now carries each VM's network in and out and disk read
  and write in bytes a second, and each node's CPU in use and CPUs; the usage history keeps them beside CPU and
  memory (shared-plane migration `0049`), `GET /portal/orgs/{org_id}/cloud-usage` and `cloud-live` return them,
  and `figures` names `network` and `disk` only when Fleet reported traffic. The Throughput panel becomes two
  pipes, Network and Disk, each workspace in its own colour with in (read) above the axis and out (written)
  below, hidden and highlighted from the Workspaces table like the other charts; the table gains each
  workspace's average traffic. A super admin's CPU chart gains the nodes' CPUs as a line and the rest of the
  node's work as a band, as the memory chart shows capacity. With OpenTelemetry on, the same figures are
  `igni.cloud.vm.network.io.rate`, `igni.cloud.vm.disk.io.rate`, `igni.cloud.node.cpu.usage` and
  `igni.cloud.node.cpu.limit`. A Fleet that does not send them still works: its periods hold no traffic and the
  panel still says it is not reported; an older igni server ignores the new fields from a newer Fleet.

- **Grafana dashboards for everything igni sends to your collector.** `observability/` holds the collector
  configuration (OTLP in; Tempo, Prometheus and Loki out, with span metrics, a service graph and the igni app's
  time to first event made from traces), seven dashboards (Overview, Models & cost, Agents & tools, Cloud
  workspaces & Fleet, Extensions, App sessions, Trace explorer) with traces, logs and metrics linked to each other,
  alert rules (`igni-otel.yaml`: upstream 429s and failures, Laya slow or failing, workspace wakes failing, node
  memory pressure, budgets nearly spent, and more), and a compose stack with pinned images that runs all of it
  (`docker compose -f observability/compose.yaml up -d`). The chart renders the dashboards as ConfigMaps for the
  Grafana sidecar (`grafanaDashboards.enabled`, off by default) and the rules as a PrometheusRule
  (`monitoring.otelRule.enabled`). Every metric a dashboard or rule queries is checked against
  `observability/catalog.yaml`, which is checked against the code. The offline release bundle carries
  `observability/`. The `/metrics` overview (`monitoring.dashboard`) and `alerts.yaml` are unchanged.
  Organisations and model connections show by name: igni server exports `igni.org.info` and
  `igni.connection.info`, each display name beside its id, to your collector only. A trace id, an exemplar or a
  log line opens the Trace explorer's own trace view, which a Grafana Viewer can use; the service map's node menus
  open Explore, which needs the Explore permission. docs/observability.md §6 (with what each component's release
  sends, and the bundled stack's measured size) and observability/README.md.
- **Metrics and logs go to your own OpenTelemetry collector, beside the traces.** With
  `OTEL_EXPORTER_OTLP_ENDPOINT` set, every `/metrics` series is also exported over OTLP under its
  OpenTelemetry name (`/metrics` itself is unchanged), with what `/metrics` cannot carry: requests, tokens,
  prompt-cache tokens and duration per organisation, model and connection (`igni.model.requests`,
  `igni.model.tokens`, `igni.model.cache.tokens`, `igni.model.request.duration`), each connection's latency, errors
  and 429s (`igni.upstream.request.duration`), usage budgets' use and refusals (`igni.budget.utilization`,
  `igni.budget.refusals`), relayed decisions (`igni.decisions.relay.duration`), the cloud's VMs and nodes
  (`igni.cloud.*`) and `http.server.request.duration` by status code. Every log line goes too, with the trace and
  span it was written in, its credentials and URL details redacted. Spans carry the organisation, producer, model,
  connection and tokens of a model request, and a span per call to a model connection. On igni server's own
  metrics a person is a kind, never an id or an address; spans carry the producer's opaque id. `OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER` and `OTEL_LOGS_EXPORTER`
  (`none`) turn one signal off; `OTEL_METRIC_EXPORT_INTERVAL` sets how often metrics go; every record carries
  `service.version`, `service.instance.id` and `deployment.environment.name` (`APP_ENV`, unless
  `OTEL_RESOURCE_ATTRIBUTES` names one). Every name and attribute is in `docs/observability.md` §5.

- **The decision model is in the same trace.** The decisions image installs `igni-core[decisions,otel]`, so with
  igni-core 1.0.19, which it installs from this release, each predict and decide
  call is a span continuing the trace igni server's relay sends, with where its time went (queued, running, loading
  the model), and its metrics and logs go to the same collector as `igni-decisions`.

- **The chart's `otel` block** sets the OpenTelemetry variables for the API and the decision model together:
  `otel.endpoint`, `otel.protocol`, `otel.headersSecret` (a Secret holding `OTEL_EXPORTER_OTLP_HEADERS`),
  `otel.resourceAttributes`, `otel.traces` / `otel.metrics` / `otel.logs`, `otel.metricExportInterval` and
  `otel.serviceNames`. Every workload reports the same deployment environment. Empty `otel.endpoint`, the default,
  sets nothing. Compose's decisions overlay reports as `igni-decisions` too.

### Changed

- **The `igni-decisions` image installs igni-core 1.0.19** (was 1.0.18), whose decisions service exports its
  spans, metrics and logs.
- **The offline bundle carries Fleet 0.1.14** (was 0.1.13): its gateway and node agents export OpenTelemetry, its
  live snapshot carries each VM's traffic and each node's CPU, and its guest image runs igni-core 1.0.19.
- **The Helm chart is 0.5.0** (was 0.4.0), for the `otel` block, the dashboards' ConfigMaps and the
  PrometheusRule it gained.

### Fixed

- **No person's email address or sign-in code reaches the operator's collector.** Two log lines went out over
  OTLP with a person's email ("skipped the welcome message to …") and, with `LOG_SIGN_IN_CODES` on, a working
  sign-up code; the log redactor now takes both out. Found by the real-KVM OpenTelemetry proof.
- **The chat proxy exports what an OpenAI-compatible prompt cache served.** `igni.model.cache.tokens` was
  never recorded on `/v1/chat/completions`, so the dashboards' cache panels showed 0% for every
  OpenAI-compatible connection.
- **An OpenAI-style answer's cached prompt tokens are recorded.** `/v1/chat/completions` read
  `prompt_tokens` but not `prompt_tokens_details.cached_tokens` (OpenAI, Azure OpenAI, vLLM with prefix
  caching), on a non-streamed answer or a stream's last chunk, so no such model ever showed a cache hit; the
  row's `cache_read_tokens` now has it, held to the prompt, and the non-streamed answer passes the breakdown
  back to the client as the streamed one did. A Claude answer whose provider reported no usage, and is
  estimated, records no cache counts rather than zero. Tests pin that every `cache_control` breakpoint and its
  TTL, the top-level automatic form included, reach Anthropic, Foundry, Vertex AI and Bedrock unchanged, and
  that the same request goes as the same bytes.

## [0.13.0] - 2026-12-05

Interfaces change, so this is a minor release: every model connection is one organisation's (`scope`,
`available_to` and `org_ids` are gone from the connection API), every organisation is offered every extension
(`PUT /v1/portal/clients/{client_id}/availability` is gone), and usage budgets are set one model and period at a
time (`PATCH`, not `PUT`). Upgrade Fleet to 0.1.13 first, node agents before the gateway, then igni server.

### Added

- **Adding a model connection is a page, in steps, and no model is typed as a list.** "Add connection" on Models &
  limits (and a super admin's on All models & limits, for one organisation with `?org=`) opens
  `/inference/nodes/new` rather than a dialog. The provider is chosen from tiles (your own server, OpenAI, Anthropic,
  AWS Bedrock, Vertex AI, Azure OpenAI, Microsoft Foundry; kept in `?kind=`, so Back returns to them); then its address
  and sign-in, and **Test connection**, which asks the provider (`POST /v1/portal/inference/nodes/draft/test`). What
  went wrong shows under the field it is about: a refused key under the key, an address nothing answers at under the
  address, an organisation admin's address on the server itself under the address. A key the provider refused is
  never saved; your own server that is not up yet may be added anyway. Changing the address or the credentials clears
  the answer. Its models follow: a provider that lists (your own server, OpenAI, Anthropic, Bedrock) offers a
  searchable checklist with Select all and Select none and the limits each model reported, everything ticked on your
  own server and nothing on a cloud, Bedrock's inference profiles first; one that does not (Vertex AI, Azure) takes
  each model on a row of its own (an Azure deployment by its name), named in igni from its ID, with a **Test** button
  (`POST /v1/portal/inference/nodes/draft/models/test`) that says it answers and how fast, or what refused it in the
  provider's own words, and a row that did not pass is added only with **Add anyway**. Then its name, suggested from
  where it is, and **Add connection**, which opens the new connection's Models tab. A saved connection's Models tab
  has the same **Add model** row, tested with its stored credentials (`POST /v1/portal/inference/nodes/{id}/models/test`),
  and **Refresh models** for an Anthropic or Bedrock connection too. The comma-separated models field and the
  `name = provider-name` box are gone from the connection page, which no longer sends a connection's models when its
  address or sign-in is saved.

- **A connection is tested before it is added, and each model on it.** `POST /v1/portal/inference/nodes/draft/test`
  takes the draft (`kind`, `base_url`, `region`, `project`, `auth`, `auth_settings`, `api_key`, `credential`), calls
  its provider with exactly those credentials through a credentials cache dropped with the request, and answers
  `listing` (`listed`, `not_listable`, `failed`), `credentials` (`accepted`, `refused`, `obtained`, `not_checked`),
  `reachable`, the listed `models` (`[{"id", "display_name"}]`), their `detected` limits, `detail` and `latency_ms`.
  An own server is asked `GET {base_url}/models`; Anthropic's API `GET /v1/models`, every page, its `max_tokens` and
  `max_input_tokens` kept as maximum output and context length; Bedrock `ListInferenceProfiles` and
  `ListFoundationModels` on `bedrock.{region}.amazonaws.com`, kept to the active profiles that route only to Claude
  and the Claude text models called on demand by id. Vertex AI and Azure answer `not_listable` (their token is
  fetched): their models are added by id. `POST /v1/portal/inference/nodes/draft/models/test` (the draft plus `model`)
  and `POST /v1/portal/inference/nodes/{node_id}/models/test` (`{"model"}`, igni's name, sent by the provider's id
  `model_ids` maps it to, else as given) send one request for one output token, addressed and signed as real traffic
  is, and answer `outcome` (`ok`, `not_found`, `no_access`, `bad_credentials`, `unreachable`, `other`), `latency_ms`,
  `status_code` and the provider's `message` without addresses or secrets. An organisation admin's draft is held to
  what adding it is: no server identity, no address on the server itself. Nothing is stored; no model list is kept on
  the server.

- **A connection keeps the limits its own server reported.** Adding an own server, and **Refresh models**
  (`POST /v1/portal/inference/nodes/{node_id}/discover`), keep what its `/models` listing says of each model as
  `detected_limits` (`[{"model", "max_output_tokens", "context_length"}]`; tenant migration
  `t0045_detected_limits`): vLLM's and SGLang's `max_model_len` and Mistral's `max_context_length` as a context
  length, OpenRouter's `top_provider.max_completion_tokens` and `context_length`, Groq's `max_completion_tokens`
  and `context_window`, and LM Studio's own `/api/v0/models` `max_context_length`; a listing of ids alone keeps
  nothing. The probe answers with them as `detected`. `GET /v1/chat/models` reports each model's
  `max_output_tokens_source` (`set`, `connection`, `detected` or null) and the reported `context_length`. The
  portal's model page says each value and where it came from ("128,000 — reported by the server", "Not reported —
  the provider's own maximum applies"), shows a reported context length, and on Anthropic's Messages API with no
  value from any source says one must be set; a model's card says the source in its chip
  ("max output 128k · detected").

- **Laya scales across replicas.** `DECISIONS_URL` may list several decisions replicas (comma separated),
  or one name behind Compose's DNS or a Kubernetes Service: each relayed call starts at the next replica,
  opens a connection per attempt, and moves on from a replica that is unreachable or answers `503` (one
  already asked is asked again after its `Retry-After`, capped at 2 seconds; 3 attempts, or every listed
  replica). `DECISIONS_GUARD_URL` and `DECISIONS_EXTENSIONS_URL` send the Bypass guard's checks and
  extensions' `host.decide` to separate pools, both defaulting to `DECISIONS_URL`. Each relayed decision
  leaves an audit row (producer, checkpoints, questions, contexts, latency, status, attempts; never the
  texts), off with `DECISIONS_AUDIT=false`. The Compose overlay drops its fixed container name and takes
  `IGNI_DECISIONS_REPLICAS`; the chart takes `decisions.workers`, `decisions.approvalsOnly`,
  `decisions.guardUrl`/`extensionsUrl`, a per-pod `emptyDir` or ReadWriteMany model cache with an
  optional prefetch init container, and an optional PodDisruptionBudget and CPU autoscaler. The
  `igni-decisions` image is built for linux/amd64 and linux/arm64, and its igni-core pin
  (`IGNI_CORE_VERSION`) can be overridden per release run (`decisions_igni_core_version`).
  "Scaling decisions (Laya)" in the decision model page sizes it. Workers and approvals-only need
  igni-core 1.0.18 or later, which the `igni-decisions` image installs from this release.
- **The cloud's usage over time.** The first live snapshot of each minute the gateway sends
  (`PUT /v1/platform/cloud-live`) is kept: each VM's CPU and memory, under its organisation, and each
  node's VMs and memory against its capacity, summed into minute points and, at once, fifteen-minute
  points. `GET /v1/portal/orgs/{org_id}/cloud-usage?from&to&step` answers per step: each VM's average
  (asleep minutes count as nothing) and peak, and every node for a super admin only, as in the live
  view. A range is at most `CLOUD_USAGE_RETENTION_DAYS` long and at most 1,440 points; steps under
  fifteen minutes reach back `CLOUD_USAGE_FINE_HOURS`. The retention round deletes minute points after
  `CLOUD_USAGE_FINE_HOURS` (48) and the rest after `CLOUD_USAGE_RETENTION_DAYS` (30). The portal's
  Cloud workspaces page opens on a **Usage** tab, which takes in the former Live tab: the live grid
  under **Now**; stacked CPU and memory per VM on one time axis, with the nodes' capacity over memory
  for a super admin; a range picker whose **Live** range is the last fifteen minutes built from the live
  polls, while every other range is read from the history and carried on to now by the same polls; a
  node filter; and a **Workspaces** table of each workspace's state and figures now beside its average
  and peak over the range, whose rows show, hide and highlight their bands. Old `?tab=live` links land
  on Usage. A person's VM history is in their subject access export. `tools/seed_usage_history.py`
  fills a day of it on a demo stack.
- **Each model's own settings on its connection.** A connection's requests at a time, image input and
  maximum output are now the defaults for the models it serves, and each model may have its own:
  `model_settings: [{"model", "enabled", "multimodal", "max_output_tokens", "max_concurrent"}]` on
  `POST`/`PATCH /v1/portal/inference/nodes` (a `null` setting is the connection's; a `PATCH` replaces the
  list, `[]` clears it). On the portal a connection's page shows a card per model with its values at a
  glance, "(default)" where it takes the connection's; a card opens the model's own page
  (`/inference/nodes/{id}/models/{model}`), where each field saves as it is edited and says what it takes
  when empty, with a way back to the connection's value. Adding a connection sets the connection's values, the defaults for
  its models. A model switched off is neither routed to nor listed on that connection: with no
  other connection serving it, it leaves `/v1/chat/models`, a request for it is refused as an unserved
  model's is, and a group cannot be pinned to it. A request carrying an image goes only to a connection
  where its model accepts images, while one does, and `/v1/chat/models` says `multimodal` per model. A
  model's `max_output_tokens` (1 to 1,000,000) wins over the connection's, which wins over the family's
  default: `/v1/chat/models` reports it and the proxy holds a request for it to it, for a model the family
  tables get wrong, such as `gpt-5-chat-latest` under `gpt-5`'s 128,000. A model's `max_concurrent`
  (1 to 10,000, not above the connection's) counts its own requests in flight there: at it, the next
  request goes to another connection or waits in the queue. A model the connection does not serve, or
  named twice, is refused. Audited with each model's name and values. `model_max_output_tokens` is still
  taken on input, as each model's `max_output_tokens`, and is deprecated. Migrations 0044 and 0045 add
  `inference_nodes.model_settings`.
- **A connection remembers every model its server listed.** `discovered_models` on
  `POST /v1/portal/inference/nodes` (an own server's list from `/inference/nodes/discover`, served or
  not) is kept and returned; `POST /v1/portal/inference/nodes/{node_id}/discover` asks the server again
  with its stored address and key and keeps the answer when it gives one (an unreachable server or a
  refused key leaves the last list). A cloud's connection is `422`: its models are typed. Migration 0047
  adds `inference_nodes.discovered_models`.
- **Named secrets.** An org admin gives a group, an app or a VM profile named secrets on the portal
  (`GET`/`PUT`/`DELETE /v1/portal/groups/{group_id}/secrets[/{name}]`, the same under
  `/v1/portal/apps/{app_id}` and `/v1/portal/orgs/{org_id}/vm-profiles/{profile_id}`), and an app gives
  its spaces theirs (`/v1/apps/{app_id}/spaces/{external_id}/secrets[/{name}]`). A name is an
  environment variable's (`^[A-Z_][A-Z0-9_]{0,127}$`, not `PATH`, `HOME`, `USER`, `SHELL`, `PWD`, `TERM`,
  `LANG` or `IGNI_*`, `LD_*`, `DYLD_*`); a value is at most 32 KiB, encrypted under
  `SECRET_ENCRYPTION_KEY` and never shown back: every answer carries names, when and by whom. Each set
  and removal is audited by name. igni in a cloud VM reads the merged set at session start from
  `GET /v1/me/secrets` — VM profile, then group, then app, then space, a later one's value replacing an
  earlier one's of the same name — and puts it in its agents' shell environment; a person's session on
  their own computer gets none. Deleting a group, app, space or profile deletes its secrets.
  A person keeps secrets of their own too (`GET`/`PUT`/`DELETE /v1/portal/me/secrets[/{name}]`, any
  member), and an org admin sets a member's (`/v1/portal/members/{user_id}/secrets[/{name}]`, 404 for
  someone not in the organisation); only that person's own cloud VM gets them, after its profile's
  and group's, so a person's secret replaces a group's of the same name. They are deleted when the
  person leaves the organisation or deletes their account, and their names (never their values) are in
  the person's data export. The portal shows them under "My secrets" on Your account and from a
  member's menu on Team.
  `tools/rotate_secret_key.py` re-encrypts them with the rest. The organisations' databases gain a table
  (tenant migration `t0041`) and its `person` scope (`t0042`).

### Changed

- **A group's cloud workspace profile is set on the group; Cloud workspaces › Assignments is the overview of who
  gets which.** Each setting lives on the page of the thing it belongs to, in one place. A group's General tab has
  a **Cloud workspace** section after Where igni runs, with the profile picker as a setting row like the default
  model's: it saves as it changes with "Saved", asks before giving internet access, and is an admin's to change,
  on the Default group too (members do not see it, since the profiles are an admin's to read). It says whom it
  reaches (each person's workspace, and the group's apps), and shows wherever it reaches anyone: a group whose
  people run igni only on their computers shows it only when it has apps in it, which still get it. At a glance
  names the profile and links to it. A group-less app's own profile is set on its Cloud tab, with the same
  picker; an app in a group shows its group's read-only, from the group and linking to it. Cloud workspaces ›
  **Assignments** (`?tab=assignments`, between Profiles and Commands; the Profiles tab no longer carries the list)
  has no pickers: it says the rule once (a person gets their group's profile; an app in a group gets its group's
  in place of its own; only an app in no group has its own) and where each is changed, and lists each group with
  its people and each app, every profile chip linking to the one place it is changed: the group's page, or a
  group-less app's Cloud tab. In another organisation, whose pages a super admin cannot open, its rows keep their
  pickers. The Groups and Apps cards name the profile each gets ("Browser", "Org default (Standard)"; an app in a
  group its group's), and a group whose profile reaches nobody none. A profile's "Used by" and Home's count of the
  apps on each profile no longer count an app in a group under its own setting.
  `GET /v1/portal/orgs/{org_id}/vm-profiles` gives each group its `member_count` and each app its `group_id`.

- **Creating and adding happen on pages, not in dialogs.** Each opens a page of its own with breadcrumbs, a
  Cancel beside its one action, its refusals said at the field they are about, and Escape back to where it
  started; a confirmation of one action that cannot be undone still asks in a dialog. **Register app** is
  `/apps/new` (Apps › Register app), and registering opens the new app's page on its Extensions tab. **Add people** is `/team/add` (Team ›
  Add people): one row per person, each with a role (and, for an account made now, a display name), so several
  are invited or given accounts at once; everyone added is named in a toast back on Team, which shows each
  temporary password and each invite link no email carried once, and never again after leaving it. Anyone the
  server refuses stays on the page with the reason at their address. A group's **Move someone here** is
  `/groups/{id}/people/add` (Groups › the group › Move someone here): everyone active, with the group each is
  in now, and moving still asks first; a refused move says why instead of failing silently. **Copy group** is `/groups/{id}/copy` (Groups ›
  the group › Copy), from the group's actions menu or Default's copy button, and opens the copy. **Create organisation** is
  `/organisations/new`, its email domains one row each rather than a comma-separated list, and opens the new
  organisation's own page, `/organisations/{id}`: its name, changed in place (the organisation switcher's
  **Rename** opens it, and Escape goes back), and for a super admin its domains, added and removed there.
  Server › Organisations' cards open that page; their menu only switches the portal to an organisation. **Add super admin** is
  `/super-admins/add`, still confirming before it hands over the server, with an unknown address answered at the
  field. **Create key** is `/settings/keys/new` (Your account › API keys › Create key); the new key is shown
  once on the API keys tab it lands on, handed over in memory as a temporary password is. **Add secret** and **Replace value** are pages under
  whatever the secret belongs to — `…/secrets/new` and `…/secrets/{NAME}` under a group, an app, a cloud workspace
  profile (keeping a super admin's `?org=`), a member (`/team/{id}/secrets/…`) and Your account
  (`/settings/secrets/…`) — each going back to the secrets it came from; removing one still asks first. Retention's **Hold** is
  `/compliance/retention/hold/{person|app}/{id}` (Activity & compliance › Retention › Hold …), asking why there. Data requests' **New request** is
  `/compliance/requests/new` (`?kind=` picks the kind), with the erasure and the redaction still confirming; a
  report it starts keeps collecting on the way back to Data requests.

- **An app's page has tabs, as a group's does.** The app's page was one long column of sections; now its tabs
  sit beside its name, kept in `?tab=` like the group page's: **General** (the app at a glance — its group, its
  cloud workspace profile and how many extensions are switched on, each linking to the tab that changes it, and
  any legal hold — then its group and a legal hold), **Cloud** (its workspace profile and background access),
  **Extensions** (the group page's cards: its own switches, or its group's read-only with a link while it is in
  one), **Identity** (its client ID, key thumbprint and replacing its key) and, for an organisation's admins only,
  **Secrets**. An unknown tab, or Secrets asked for by anyone else, opens General. Discarding the app moves to the
  header's actions menu, as deleting a group is, and a refusal's banner stays on the tab it happened on.

- **An organisation's admins set its usage budgets, on each model's page.** A budget was the super admin's alone,
  set from Server › Organisations › *Model budgets…*, a dialog whose model list was the super admin's own
  connections. Now the organisation's admins set their own — and a super admin working in the organisation, as
  for its connections — under **Usage budget** on the model's page (*Models & limits › a connection › a model*):
  tokens and requests per day and per month, each saving as it is left, with this period's use, when it resets
  and an empty field meaning no limit. A model on a connection set outside the portal has the section too, its
  connection's page listing its models. The model's card says *62% of today's budget* or *Budget spent until
  1 Jan*; the Models page keeps a read-only summary of every budget, each linking to its model. The dialog is
  gone. **Interface:** `PUT /v1/portal/orgs/{org_id}/model-budgets`, which replaced the whole set, is replaced by
  `PATCH` on the same path with one model's budget for one period (`{"model", "period", "max_tokens",
  "max_requests"}`): a limit sent is set, `null` removes it, one left out is kept, and a budget left with neither
  is removed — so two admins changing different budgets, or different limits of one, never undo each other.
  It is authorised like the `GET` (an admin of that organisation, or a super admin) and audited per change
  (`ModelBudgetAudit` is now `{model, period, max_tokens, max_requests}`, both limits null for a removal).
  Each budget reports `updated_by` and `updated_at`. A budget's use is counted from the organisation's own
  usage rows only (`ChatUsageDB.period_total` filters by organisation as well as reading its database).
- **A cloud connection whose provider lists is listed like an own server.** Adding an Anthropic or Bedrock
  connection keeps its `discovered_models` and `detected_limits`, and
  `POST /v1/portal/inference/nodes/{node_id}/discover` lists it again with its stored credentials; only Vertex AI and
  Azure connections are still `422` there, with a message saying to add each model by id and test it. Their health is now the provider's answer to one listing page
  (`limit=1`; `maxResults=1`) rather than whether the server could get a token: refused credentials are degraded,
  nothing answering is unreachable. Vertex AI, Azure and a private Bedrock endpoint keep the token check.

- **No model name decides a model's maximum output.** The family table (Claude and `gpt-5` prefixes,
  `family_output_limits.py`) is gone. A model's maximum output is its own on the connection, else the
  connection's, else what its server reported, else none, and the provider's own maximum applies; a Claude or
  GPT-5 model on a connection that sets none and reports none is listed with `max_output_tokens: null` where it
  was listed with 128,000. Set one on the connection (or the model) for a cloud's models, whose listings are not
  read: igni-core sends 8,192 on Anthropic's Messages API until you do.
- **Extensions: the organisation's page and the server's, kept apart.** The organisation's "Allowed extensions" is
  now "Extensions" (`/extensions`), and shows only the organisation picked in the switcher — to its admin and to a
  super admin acting in it alike: every extension offered, All / Enabled / Not enabled, *New*, Enable and Disable
  for the organisation, and on an extension's page (`/extensions/:clientId`) what it is and what enabling it
  allows. It shows nothing of the server or of other organisations — no registrations, licences, how many
  organisations enabled an extension, revoking for every organisation, or where its service runs. The Server
  menu's Extensions is now "All extensions" (`/services`, `/services/:clientId`): registrations waiting for
  approval with their thumbprints, approved ones with how many organisations enabled each (and which, on its
  page), revoking and removing for every organisation, revoked ones, the priority order, and Available and
  Licence tabs. `/licence` and Home's waiting registrations, held updates and licence warnings lead there.
- **Server › All extensions says which decisions are the whole server's, and disables for one organisation.**
  Its sections are "Waiting for this server's approval", "Approved for this server" and "Revoked for this
  server"; the server-wide revoke is "Revoke for the whole server" on the card, on the extension's page and in its
  confirmation, which says it stops in every organisation and points to disabling it in one instead. A card's
  "Enabled in N organisations" links to the extension's page at its organisations (`#enabled-in`), now placed
  under the server's decision, where each organisation has a **Disable** that asks first ("Disable CodeIndex for
  Acme?") and uses that organisation's own decision
  (`POST /v1/portal/orgs/{org_id}/extensions/{client_id}/revoke`), audited with the super admin as the actor;
  the organisation's admins can enable it again. The organisation's Extensions page still shows none of this.
- **A card and the section holding it are different shades.** Cards inside a section or panel (extension, model,
  connection and registration cards) used the section's own fill and blurred into it. They now take
  `--bg-nested`: a step lighter than the section in dark (`#3a3a37` on `#30302e`, on a `#262624` page), and in light
  a warm grey (≈ `#f5f3ee`) on the white section, with a visible hover border. Panels (`Panel`) take the section fill
  like `DetailSection` does, so page, section and card read as three levels everywhere.

- **Every organisation is offered every extension, and keeps its decision in its own database.** The super admin
  no longer chooses organisations: an extension approved for the server is offered to every organisation, *new*
  until its admins approve or revoke it, and acts in one only once it is approved there; withdrawing it from the
  server still stops it everywhere at once, and erasure still reaches a service an organisation once approved.
  `PUT /v1/portal/clients/{client_id}/availability` is gone, and so are `available_to` and `available_org_ids` on
  the clients; `GET /v1/portal/clients/{client_id}` names the organisations that approved it in `enabled_in`, and
  an organisation's extension list carries `new` per entry and in total. Each organisation's approvals move from the
  shared plane into its own database: shared migration `0046_extensions_offered` copies them there and drops
  `organisation_extension_approvals`, `extension_availability` and `registered_clients.available_to`; tenant
  migration `t0043_ext_approvals` describes the table. Which organisations a service serves is read from every
  organisation's database in one sweep held for 30 seconds per worker. The portal's Allowed extensions page names
  the organisation picked in the switcher and filters Enabled / Not enabled; an extension's page on Server ›
  Extensions lists where it is enabled instead of *Available to*.
- **Every model connection is one organisation's, in its own database; nothing is shared.** A
  connection added in the portal belongs to one organisation with its credentials (still encrypted
  under `SECRET_ENCRYPTION_KEY`; `tools/rotate_secret_key.py` now rotates them in each organisation's
  database), its models, each model's settings and its defaults; the same provider account for two
  organisations is two connections. An organisation's traffic, model lists (`/v1/chat/models`,
  `/v1/portal/inference/models`), group pins and admission see only its own connections, then the
  backends the operator defines outside the portal (the static file and self-registered nodes, which stay
  deployment-wide and read-only in the portal). Requests in flight are counted per organisation,
  connection and model. Organisation admins see and change everything about their own connections; a
  super admin does the same for any organisation by naming it (`?org_id=` on the connection endpoints,
  `org_id` on `POST /v1/portal/inference/nodes`), and `GET /v1/portal/inference/overview` lists every
  organisation's connections read-only. New organisations start with none. **Breaking:** `scope`,
  `available_to` and `org_ids` are gone from the connection API and `available_to`/`available_org_ids`
  from `GET /v1/portal/inference`; a shared connection can no longer be added. Migration 0048 copies each
  connection into every organisation it served (an organisation's own under its id; a shared one available
  to all into every organisation, a chosen one into each chosen organisation, under new ids) and drops
  `inference_nodes` and `inference_node_orgs` from the shared plane; tenant migration t0044 adds the
  organisation's `inference_nodes`. The portal follows: an organisation's **Models & limits** page lists
  its connections, each with a **Models** tab (every model found on the server, Enabled and Disabled, a
  card per model with its switch, opening the model's page) and a **Connection** tab (server, access,
  defaults for its models, serving, removal); the server's **All models & limits** is the read-only
  overview, from which a super admin opens and changes any organisation's connection.

- **Fleet's gateway and node agents have their own page, Server › Platform.** They serve every organisation and
  are offered to none, so they no longer sit beside CodeIndex and Artifacts: Server › All extensions lists only
  extensions (its Available tab no longer offers Fleet), and `/platform` and `/platform/{client_id}` carry the
  same cards, thumbprints and decisions. An old `/services/{client_id}` link to a platform client is sent there,
  Home's "Needs you" points a waiting one there, and approving one says it is offered to no organisation.
- **A VM profile's page has tabs**: General (name and size), Behaviour, Packages (with the last build),
  Privileged changes (counting a refused build's waiting paths) and Secrets, kept in `?tab=`. One form stays
  behind the settings tabs, so an edit survives a switch and Save covers them all; a problem found on Save
  opens the tab it is on, and "Read the build log" opens Packages.
- **A group's secrets have their own tab**, beside Extensions, for the organisation's admins only; anyone else
  asking for `?tab=secrets` gets General. The group pages use the portal's full width.
- **A group's Branding section is hidden for now.** The theme's fields, the API and the pack's handling stay.
- **An empty Extensions tab names an extension still to arrive.** A group's or an app's tab says "CodeIndex is
  enabled for Demo Org but has not sent its extension to this server yet" when the organisation enabled it and
  its service has not uploaded it, instead of asking the admin to enable it.

- **The offline bundle carries Fleet 0.1.13** (was 0.1.10), whose guest image runs igni-core 1.0.18: a cloud
  workspace's agents get its named secrets in their shell environment and read documents with `read_document`.
- **The `igni-decisions` image installs igni-core 1.0.18** (was 1.0.16), which runs several Laya copies in one
  process (`IGNI_DECISIONS_WORKERS`) or the approval guard's checkpoint alone (`IGNI_DECISIONS_APPROVALS_ONLY`).
- **The Default group is what igni-core 1.0.18 ships.** Its agents read PDF, Word, Excel, PowerPoint, CSV and TSV
  files with `ReadDocument` (`read_document`), and their prompts say so; tenant migration `t0046` brings every
  existing Default group to the new seed, leaving its main agent as it is. An agent naming `ReadDocument` in
  `tools:` is no longer warned about as a mistyped tool.

### Fixed

- **Data requests opens after Retention or Home.** The three read the same list of erasures under one cache key, but
  Data requests kept it in another shape, so opening it within half a minute of the others failed to render.
- **An agent file igni would not load is refused when saved.** Missing or unparseable front matter, a missing name or description, and an `mcp_servers` that is neither a list nor `none` now get a 422 with the reason, alongside the section-marker rules. The main agent is held to the marker rules only, as igni-core reads it.
- **A VM's read of its secrets is audited.** Each `GET /v1/me/secrets` writes one audit row naming the producer and the secrets it received, never their values.
- **Starting an app fresh keeps its secrets.** The new app receives the old app's secrets, still encrypted. Its spaces don't carry over, and their secrets are deleted with them.
- **A provider's 429 keeps its own wait.** With one connection, a 429 "failed over" to that same connection
  three times within a second and was answered with `Retry-After: 30` whatever the provider asked. The only node
  that just answered 429 is no longer asked again at once, and the provider's `retry-after-ms` or `Retry-After`
  header, or the wait its message names, rounded up to whole seconds, is the caller's `Retry-After` and is named
  in the sentence ("Please wait 20 seconds before retrying."), which a stream's error frame also carries; with
  none named it stays 30. Another connection is still tried when there is one.
- **A group's default model may be one only an Anthropic-API connection serves.** Saving it was refused with
  a 409, since the check asked only which models `/v1/chat/completions` serves; igni in a VM reaches such a
  model on `/v1/messages` by name. The check now asks every wire, as an agent's model already did, and a model
  nothing serves is still a 409. The portal offers every served model for the default, and a model-less chat
  completion from the group still falls back to the deployment default.
- **A command's state follows it on the Commands page.** The history was read once, so a command showed queued
  until the page was opened again. It is asked again every 3 seconds while a command is queued, handed out or
  running, and the batch jobs every 10 while one has workspaces still to answer. A job's row now opens to what
  it did in each workspace it reached: who, how it ended, any error and the output.
- **Menus and selects are drawn on the page's top layer**, never clipped by the section holding them; a select's
  list opens under its trigger, and Escape with a picker open closes the picker and keeps the page.

## [0.12.3] - 2026-12-03

Upgrade Fleet to 0.1.10 first, node agents before the gateway, then igni server.

### Fixed

- **A changed history no longer loses a Claude request to a thinking block.** On `/v1/messages`, a
  thinking request to a Claude model is sent with `thinking.block_binding.prefix_mismatch_behavior:
  drop_block` and the `thinking-binding-controls-2026-08-01` beta (the `anthropic-beta` header for
  Anthropic, Foundry and Vertex; `anthropic_beta` in the body for Bedrock), so Claude drops a block bound
  to a different conversation instead of refusing with a 400. A caller's own behaviour and betas are
  kept. On by default for `anthropic` and `azure_anthropic`; Bedrock and Vertex are untested and asked
  only when `AI__THINKING_DROP_BLOCK_BACKENDS` lists them. `AI__THINKING_DROP_MISMATCHED_BLOCKS=false`
  turns it off.
- **A provider's refusal says why.** Both proxy routes pass on the provider's error type, code and
  message after igni server's sentence, streamed or not, in the error shape each route's SDK reads,
  instead of only "The inference node refused the request (400)". Only those fields are read; addresses,
  keys and tokens are struck out and the message is cut at 1,000 characters.

### Added

- **The model list says how long a reply may be.** Each `GET /v1/chat/models` entry carries
  `max_output_tokens`: the smallest maximum set on the connections serving the model to the caller's
  organisation, else the model family's default (128,000 for current Claude models and GPT-5; the table,
  the same as igni-core's, is in Inference backends, Output length), else null. igni-core sets the
  model's `max_tokens` from it, so a cloud workspace's replies are no longer cut off at Agno's 8,192.
- **A connection caps its replies.** A model connection has an optional `max_output_tokens`, set on the
  portal's connection form (**Max output tokens**), in `POST`/`PATCH /v1/portal/inference/nodes` (`null`
  goes back to the family default) or on a node in `INFERENCE_BACKENDS`. A request asking either chat route
  for more is sent with the connection's number; one naming none goes as sent. Migration 0042 adds the
  nullable column.

- **The main agent is one of a group's agents.** Every group holds igni's main agent as an agent entry
  named `igni` marked `is_main`, listed first on the group's agents as **igni (main)**: an admin edits its
  prompt, its default model and the specialists it may call (`agents`, `null` for all of the group's), and
  **Reset to default** (`POST /v1/portal/groups/{id}/entries/{entry_id}/reset`) puts back what igni ships.
  It cannot be deleted. The shipped prompt is igni-core's `main_agent.md`, vendored as
  `default_group_agents/igni.md`; new groups start with it and tenant migration t0040 gives it to every
  existing group. The signed pack carries it as an agent entry with `is_main: true` and `agents`; an
  igni-core that reads them uses its body in place of the main prompt (ignite-ember/igni-core#134), and
  an older one loads it as an agent called `igni`.

### Changed

- **The offline bundle carries Fleet 0.1.10** (was 0.1.9), whose guest image runs igni-core 1.0.15: a reply is no
  longer cut off at 8,192 tokens. The `igni-decisions` image installs igni-core 1.0.16.

## [0.12.2] - 2026-12-03

Upgrade Fleet to 0.1.9 first, node agents before the gateway, then igni server.

### Added

- **A change to a person's group reaches their desktop at once.** Moving a person to another group, taking
  them out of one, deleting their group and changing a group's mode each send that group's people a `policy`
  event on their notification stream, so igni fetches the group pack straight away and the desktop app
  switches between the computer and the cloud within seconds. The event travels between server processes
  through Postgres `LISTEN`/`NOTIFY`, so it reaches a stream held by any worker.
- **The portal confirms every change of where igni runs, and says what it does now.** Each group mode asks
  first and says what happens to the group's people; the group's page counts how many of them use igni in the
  cloud (`cloud_member_count` on `GET /v1/portal/groups/{id}`). Moving a person, taking them out of a group
  and deleting a group add a line when that changes where igni runs for them.
- **Cloud workspaces: what has to be set.** A new operator page lists everything the desktop's
  *This computer · Cloud* switch needs, in the order the server checks it, with the sentence the desktop app
  shows when each is missing: `FLEET_GATEWAY_URL`, a licence with Fleet, the gateway and node agent approved
  under *Services*, an active member, a group mode other than `local`, and the desktop signed in with the
  server and the portal address.
- **The chart sets `FLEET_GATEWAY_URL`** from the new `fleetGatewayUrl` value, and `dist.env` lists it.
  Without it the server offers no cloud workspaces and the desktop's switch stays disabled.
- **Laya beside the server, for cloud workspaces.** `/v1/decisions/{predict,decide,health}` relays a
  producer's call (person, app or space credential) to a decisions service run beside igni server,
  set with `DECISIONS_URL` and `DECISIONS_SECRET`; with none it answers 503 with `Retry-After`. A VM
  needs no setting of its own. The new `igni-decisions` image (`containers/decisions/`), the chart's
  optional `decisions` Deployment with a model-cache volume, and `docker-compose.decisions.yml` run
  it. The model (~1.6 GB) downloads on first use or is pre-seeded; the offline bundle carries neither.

### Changed

- **The offline bundle carries Fleet 0.1.9** (was 0.1.8).

## [0.12.1] - 2026-12-03

### Added

- **Layer builds are reported, and a refused one is approved in the portal.**
  The gateway reports each finished profile layer build
  (`PUT /v1/platform/layer-builds/{layer_id}`, platform token; tenant
  migration t0039, `vm_profile_builds`). The latest per profile is kept and
  served on the profile API as `last_build`, with `awaiting_approval` for a
  build refused for privileged paths the profile does not list. A super admin
  adds exactly those paths with
  `POST /v1/portal/orgs/{org_id}/vm-profiles/{profile_id}/approve-build-paths`,
  audited as any privileged-path change (`docs/service-identity.md` §12.5).
- **A profile has its own page.** The profile dialog is now
  Cloud workspaces › Profiles › *the profile* (`/cloud-workspaces/profiles/:id`,
  and `/new`): every setting, two columns on a wide window, the last build and
  its log, and the refused build's paths, each with its plain-words area and
  owning package, to approve (a super admin) or waiting for one (an org
  admin). The profile's card says "Waiting for a super admin", and Home's
  "Needs you" lists it for a super admin.

- **An extension for chosen organisations.** The super admin can make an
  extension available to chosen organisations only
  (`PUT /v1/portal/clients/{client_id}/availability`
  `{"available_to": "chosen", "org_ids": [...]}`; shared migration 0037,
  `registered_clients.available_to` and `extension_availability`). Every
  extension stays available to every organisation until then. An organisation
  that is not chosen is treated as one that has not approved it: no service
  token, no service call, no token for its URL, no portal sign-in, not listed.
  Its approval is kept and counts again once it is chosen again; revoking
  always works; erasure and export still reach a service it once approved.
  The extension's page has an *Available to* section and its card says how
  many organisations it is available to (`docs/service-identity.md` §8.5).
- **A shared model connection for chosen organisations.** The super admin can
  make a shared connection added in the portal available to chosen
  organisations only (`available_to` and `org_ids` on
  `POST`/`PATCH /v1/portal/inference/nodes`; shared migration 0038,
  `inference_nodes.available_to` and `inference_node_orgs`). Every connection
  stays available to every organisation until then; static and registering
  nodes always are. For an organisation that is not chosen it never routes,
  lists or validates a pin, and its Models page does not show it; reading,
  editing, removing, draining or resuming it answers exactly as an unknown id
  does (404, same body), where a chosen organisation's admin is told it is
  read-only. The super admin still sees and manages it.
  `GET /v1/portal/inference` and the connection carry `available_to` and, for
  a super admin, `available_org_ids`. The change is audited and clears the
  model list cache at once. The connection's page has
  an *Available to* section and the server's connections are grouped by it.
- **Usage budgets per organisation and model.** The super admin can give an
  organisation a budget on a model per calendar day or month (UTC), in tokens
  (input plus output), requests or both
  (`PUT /v1/portal/orgs/{org_id}/model-budgets`; shared migration 0039,
  `org_model_budgets`). Its admins see their use against each budget
  (`GET`, and a meter on the Models page). Once a budget is spent the next
  request — a person's, an app's or a space's, on `/v1/chat/completions` or
  `/v1/messages` — is refused with 403 and a sentence for the person, before
  anything is sent upstream. Use is counted in Redis as calls end, for
  budgeted models only, and rebuilt from `chat_usage` when Redis lost it;
  calls already running when a budget runs out still finish, so it can be
  overshot by what was in flight. The Organisations page sets them. Each
  worker holds an organisation's budgets (none included) for 30 seconds, so a
  chat request reads none; a change shows at once in the worker that took it
  and within 30 seconds in the others. The use counters are always live.

- **Privileged layer paths on a VM profile.** `privileged_paths` lists the
  dangerous guest paths a profile's layer may change (the dynamic linker,
  trusted certificates, login-shell files, `/etc/python3*/`, PAM, sudo, apt's
  configuration); any path outside that set is refused (400). Only a super
  admin adds a path (403 for an org admin); an org admin's save keeps the
  list, and may remove entries. Every change is audited as
  `{"privileged_paths": {"from", "to"}}`. The feed's `profile` carries it and
  both `profile_version` and `packages_version` move when it changes (tenant
  migration t0038). The profile dialog has a *Privileged changes* section,
  editable by a super admin only (`docs/service-identity.md` §12.5).
- **How long a paused workspace stays in memory.** `pause_max_s` on a VM
  profile (null: 300 s; 0–86400) and the platform cap `max_pause_s` (default
  3600, `CLOUD_VM__CAP_MAX_PAUSE_S`; shared migration 0041). A profile above
  the cap is refused; one saved before the cap was lowered is served clamped.
  The feed's `profile` always carries the number; a profile that names none
  keeps its `profile_version`. Set on the profile dialog and on *Server
  limits* (§12.5).

### Changed

- **Card grids flow.** Every card grid keeps each card at its own height, in
  reading order (left, right, left…); a tall card no longer stretches the one
  beside it.
- **A paused workspace is asleep.** The live snapshot accepts Fleet 0.1.8's
  per-VM `state` of `running` or `paused`; a paused VM (and one an older
  gateway calls `suspending`) is shown asleep, dimmed, with `paused: true` on
  `LiveProducer`, and is not counted awake. The portal's awake-time text says
  awake means running (§12.5).
- **A new model connection gets an id of its own.** Adding one
  (`POST /v1/portal/inference/nodes`) keeps the `node_id` typed as the
  connection's `name` and stores the name plus a random suffix as its id, so
  a 409 no longer tells an org admin that another organisation, or a shared
  connection they cannot see, uses that id. A name is refused only within the
  caller's own scope: the owning organisation's connections, or the shared
  ones. The portal shows the name everywhere (`name` on `PinnedNodeView` and
  `NodeStatusView`); existing connections keep their ids and go by them
  (migration 0040). **Interface change:** the id to read, edit or remove a new
  connection by is the `node_id` the add returns.
- **An organisation's agent limits replace the server's.** The super admin's
  agent limits (`PUT /v1/portal/run-caps`) are now defaults: an organisation's
  own value (`PUT /v1/portal/orgs/{org_id}/run-quota`) replaces the server's,
  field by field, instead of having to fit under it, so an org admin may allow
  more tool calls or time, lift a token cap or turn loop detection off. The
  server's value applies where the organisation sets nothing, igni's own where
  neither does. The field bounds stay (at least 1 tool call and 1 second; 0
  tokens is no limit). **Interface change:** `RunQuotaResponse.caps` is now
  `defaults`. Space and VM caps stay ceilings.

- **The bundle carries Fleet 0.1.8.** `containers/release/artefacts.tsv`
  pins `igni-fleet` 0.1.8 in place of 0.1.7. Fleet 0.1.8 takes the profile's
  `privileged_paths` and `pause_max_s`, reports each layer build and a paused
  VM's `state`; a 0.1.7 node agent refuses the new profile fields, so the
  node agents are upgraded first.
- **The offline bundle takes Fleet's `cosign.pub`.** Fleet 0.1.8 ships its
  public key as `cosign.pub` beside `SHA256SUMS.sig`, unlisted in
  `SHA256SUMS`. `igni-bundle add-artefact` accepts it only when it is byte for
  byte the release key it verifies with, and leaves it out of the bundle; any
  other key is refused.

## [0.11.0] - 2026-12-02

### Added

- **An app in a group.** An org admin may put an app in one of the
  organisation's groups (`PATCH /v1/portal/apps/{app_id}` `{"group_id"}`,
  `org_apps.group_id`, tenant migration t0037). While it is in the group the
  app gets exactly what a person in the group gets, in place of its own
  settings: the group's signed pack (`GET /v1/portal/me/group/pack` now
  answers an app's token, signed with `sub` = the app id, and a space's token
  with its app's pack), its extensions, its VM profile and its default model.
  The app's own profile and extension list are kept and apply again once it is
  taken out, or once the group is deleted. A group that runs igni only locally
  is refused; one that switches to local afterwards lists the app and its
  spaces inactive with `group_local_only`. An app's token still names no
  group. The portal's app page has a *Group* setting and shows the extensions
  and VM profile as the group's while one is set
  (`docs/service-identity.md` §11.4).
- **An app's igni finds its models.** `GET /v1/chat/models` takes an app's
  and a space's token, as `/v1/chat/completions` already did, and lists the
  app's organisation's own connections and the shared ones; an app in a group,
  and its spaces, get the group's default model first, which igni takes as its
  default. A person's answer is unchanged.
- **The model list says which models take images.** Each `GET /v1/chat/models`
  entry carries `multimodal`, true only when every connection serving that
  model to the caller's organisation is multimodal; igni-core shows images to
  a model from `read_document` only when it is true.

### Changed

- **An app's card names its group.** The portal's Apps page tags an app that
  works in a group with the group's name and the group icon, and Groups shows
  that icon in the sidebar and on Home's setup step.
- **The bundle carries Fleet 0.1.7.** `containers/release/artefacts.tsv`
  pins `igni-fleet` 0.1.7 in place of 0.1.6. Fleet 0.1.7 fixes the guest
  image's apt sources, which pointed at the machine that built it.

## [0.10.0] - 2026-12-02

### Added

- **An organisation's own model connections.** A connection is now shared (the
  super admin's, every organisation's) or owned by one organisation
  (`inference_nodes.owner_org_id`, migration 0035). Organisation admins add,
  edit, drain and remove their own from the portal with their own credentials;
  shared ones are read-only to them, and another organisation's answer `404`
  exactly as an id that does not exist. A super admin sees every connection
  with its owner and manages all of them, and may add one for an organisation
  (`"scope": "organization"`, `"org_id"`). Every connection there before is
  shared, so nothing changes on upgrade.
- **Routing prefers the organisation's own.** Only the caller's organisation's
  connections and the shared ones are candidates; its own are tried first and
  the shared ones when none of its own can take the request (none serves the
  model, all full or drained, or the one in use failed). Another organisation's
  connection never serves a request. `/v1/chat/models`,
  `/v1/portal/inference/models`, a group's pinned model and the 60-second model
  cache are per organisation.
- **Usage says whose connection served it.** `chat_usage.backend_scope`
  (`shared` or `organization`, tenant migration t0036) beside `backend_id`, and
  `igni_chat_leases_total{scope}`.
- **Most-used models.** `GET /v1/portal/usage/models?days&scope&limit`: tokens
  and requests per model over the window, busiest first; `team` needs an org
  admin, as on `/usage`.
- **People against the band.** The paid modules report their count of people
  against their licence band (`PUT /v1/platform/licence/seats`; Fleet with its
  platform token, CodeIndex and Artifacts with their service token), and a super
  admin reads the last report of each (`GET /v1/portal/licence/seats`). A module
  that has not reported is absent. Nothing the band enforces changes.
- **Cloud time used.** The Fleet gateway reports awake VM-seconds per
  organisation per five-minute interval (`POST /v1/platform/awake-time`,
  counted once per interval), and an organisation's admins see the month
  against its quota (`GET /v1/portal/orgs/{org_id}/awake-time`). Reported only:
  the quota is still never enforced.
- **Live cloud view.** The gateway's snapshot of awake VMs every few seconds
  (`PUT /v1/platform/cloud-live`, kept in Redis only) and
  `GET /v1/portal/orgs/{org_id}/cloud-live`: every producer with a cloud
  workspace, awake or asleep, with CPU and memory for the awake ones; the
  nodes for a super admin.
- Migration `0034` adds `licence_seat_reports`, `org_awake_days` and
  `awake_report_intervals`.

### Changed

- **The portal, rebuilt in the igni app's language.** Seven pages for an
  organisation (Home, Team, Groups, Models, Apps, Cloud workspaces, Activity &
  compliance) and a Server section only super admins see, set apart in the
  sidebar. Cards, tabs and setting rows that save themselves replace the
  tables and long forms; anything with consequences asks first. Home has tabs
  for what needs you, usage, the organisation at a glance and recent activity,
  and Cloud workspaces has a Live tab with one tile per cloud workspace.
- **An organisation's pages act only within it.** Cloud workspaces › Commands
  targets one workspace, a person or app, a group or profile, or the whole
  organisation, and takes a script rather than one line; running a command
  across organisations is the super admin's own page, Server › Run across
  organisations. Data requests are cards with their state and their own
  action. Cloud workspaces › Limits shows the organisation's space quota,
  which its admins set within the server's caps, and its monthly awake time.
- **Each organisation approves an extension for itself.** A super admin's
  approval of a service now makes it *available* on the server; an
  organisation's admin then approves it for their organisation
  (`GET /v1/portal/orgs/{org_id}/extensions`, `POST
  .../extensions/{client_id}/approve` and `/revoke`; a super admin may decide
  for any organisation). Without that approval the service gets no token for
  the organisation (`400 invalid_target`), its service tokens for it are
  refused on every route at once (`401`), people there get no token for its
  URL and are not offered it at `/authorize`, and its extension is not listed,
  served or offered to the organisation's groups and apps. Erasure, export
  and an organisation's deletion still reach a service the organisation once
  approved. Server revocation and held updates still win. Migration `0036`
  keeps every service approved today approved in every existing
  organisation; a new organisation starts with none.
  `GET /v1/portal/clients` gives each service's `approved_organisations`.
- **The audit trail names the person.** Inviting someone, moving a person into
  or out of a group and making a super admin now record the person as the
  target (and the group in the detail), so the activity feed says who.

### Security

- An organisation admin's connection may not use an auth method that signs as
  the server itself (`ambient`, `managed_identity`, `impersonate`,
  `assume_role`), nor point at the server's loopback or a link-local/metadata
  address, on add, edit or discover. `GET /v1/portal/inference/auth-methods`
  marks those methods `server_identity`.

## [0.9.0] - 2026-12-01

A release that changes an interface: the licence payload's second format,
whose band binds (see **Changed**), which is why this is a minor release
and not a patch. It also carries accounts an admin creates, the limits an
admin may put on one turn, the sign-in stack a scheduled run needs, and
igni's cat mark.

### Added

- **Limits on an agent's turn.** The super admin caps what one turn may spend
  on the platform (`PUT /v1/portal/run-caps`) and an org admin sets their
  organisation's own, never looser (`PUT /v1/portal/orgs/{org_id}/run-quota`):
  `max_tool_calls` (default 40), `max_turn_seconds` (300), `max_turn_tokens`
  (0, no ceiling) and `detect_loops` (on). An unset value is inherited. The
  effective limits reach igni in the signed group pack, as a `run-limits`
  settings entry merged into igni's `limits` block. Set on the portal's Cloud
  limits page, and on Turn limits (linked from VM profiles) by an org admin.

- **Accounts an admin creates.** An org admin creates an account on one of
  the organisation's domains (`POST /v1/portal/team/accounts`: email,
  display name, role) and resets a member's password (`POST
  /v1/portal/team/{user_id}/reset-password`). Each returns a temporary
  password once; only its bcrypt hash is stored, and a reset ends every
  session the member holds. A pending invitation for the address becomes
  the account, with the role asked for. Until the person chooses their
  own password with `POST /v1/change-password` (which ends every earlier
  session and returns a fresh one), sign-in succeeds and reports
  `password_change_required: true`, and every other route, `/v1/cli/token`
  included, answers `403` with `{"detail": {"code":
  "password_change_required", "message": "..."}}`. The team listing
  carries `must_change_password` per member. On the portal's Team page,
  one "Add team member" card either emails an invite or sets a temporary
  password, each member row offers "Reset password", and a member who has
  not chosen a password yet shows as "Password not set". Sign-in goes to
  "Choose your password" first, then on to where it was going — the
  desktop app's hand-off included, so the app needs no change.
  Migration `0033` adds `users.must_change_password`.

- **A scheduled task binds the VM with a live sign-in.** The `vm-sign-in` grant
  takes `occasion=scheduled_task`: the gateway may bind a person's VM with the
  person's own live session because a scheduled task needs it — the same grant,
  the same credential type, the same checks — with one rule on top. It never
  undoes a revocation somebody chose (`revoked_by_admin`, `revoked_by_person`,
  `reused`), and answers `invalid_grant` with `reason: sign_in_required`. Every
  VM sign-in, granted or refused, is now audited with its occasion.

- **Waiting runs tell their person.** `POST
  /v1/platform/orgs/{org}/producers/person/{id}/sign-in-wanted {incarnation,
  waiting}` (platform token) says that scheduled runs wait for a sign-in, and
  the person is told with one notification per revoked family (`source: igni`,
  `kind: cloud_sign_in`, target page `cloud_sign_in`). It answers `404` for a
  removed or deactivated member, or for another life of the VM, `409` for a
  local-only group, and `notified: false` when the person has been told already
  or is signed in. The next VM sign-in marks it read. The gateway asks first
  with `POST
  /v1/platform/orgs/{org}/producers/person/{id}/scheduled-sign-in/check`, which
  answers `204`, `404` (no active member) or `409` (`sign_in_required`).

- **A scheduled run keeps the credential alive.** The `vm-credential` grant
  takes `use` (`client`, `scheduled_run`, `none`): a person's family moves its
  ninety-day idle clock only for a client or for a successful scheduled run,
  and `use=none` rotates without moving it. A grant without `use` counts as
  before, so an older igni keeps working. An app's or a space's own credential
  always counts.

- **A stack for the app's end-to-end suite to sign in to.**
  `tools/app-e2e-stack.sh up | seed | status | down` brings up Postgres and
  Redis as containers, migrates, then starts the API, the portal and the
  journey's stub model, wired in as the deployment's inference backend
  (`INFERENCE_BACKENDS`), with no model key and with the ports off the defaults
  and the journey's. `tools/app_e2e/seed.py` creates the account the app signs
  in with and gives it an organisation, using the one-time code the server
  writes to its log when no relay is configured (`LOG_SIGN_IN_CODES`).
  `IGNI_APP_E2E_EXTERNAL_DB=1` and `IGNI_APP_E2E_ENV_FILE` point the stack at
  an existing Postgres and Redis, for machines without Docker. No application
  code changes.

### Changed

- **Licence payload format 2: the band binds, with a grace month.** This
  changes an interface — the shape of the licence payload. A format-1 licence
  names its band `users`, and it is a warning: the deployment may count more
  people than the licence covers, and nothing stops. Format 2 names it
  `people`, and it binds. The payload says `people`, the number of people the
  licence covers; `app_vms`, the number of application VMs it covers; and
  `grace_days`, how long over the band keeps working (30 by default, 180 at
  most). A licence is one shape or the other, never a mixture: format 1's
  `users` and format 2's `people` are different fields, and a payload that
  carries both is refused.

- **The band binds at the point of commitment, never at the point of work.** A
  person the deployment has never counted is refused once the grace is spent,
  and everybody already counted keeps working. The check happens before the
  count, so a refusal never moves the number. Over the band every module
  answers with the band it is over, the count against it and the grace deadline
  — a number never travels without the count beside it. The grace month is the
  licence's own `grace_days`, and it is what a customer reads. A refusal past
  the grace month is a `403` that names the band.

- **What counts as a person is what the person did themselves.** A band counts
  the people who actually did something in the module during the term; apps and
  spaces never count towards a people band, and the count only goes up within a
  term. What a person call is differs per module — any person-authenticated
  call in CodeIndex, any person call in Artifacts including a read, the
  person's own run in Fleet — and the module's own site counts the same way as
  its API. Each module keeps its own module-only `enforcement.py` for this.

- **One licence core, copied into every module.** `app/services/licence/` is
  one implementation, and the paid modules copy it byte for byte;
  `tests/test_the_licence_core_is_the_same_in_every_module.py` pins that.
  `docs/licence-file.md` says what the band means now that the band binds, and
  `docs/openapi.json` follows the payload's new shape.

- **The igni mark is the cat.** The portal's favicon, touch icon and logo, and
  the logo every email carries, show the white cat on the coral `#EE6138` tile
  instead of the flame — without the eyes, which only the desktop app's own
  icon keeps. The mail's logo travels with the message as an inline image
  (`cid:igni-logo`), so it shows in Gmail and in Outlook and needs no public
  URL: it works air-gapped. The cat is the Cat from Open Bot Avatar (MIT, ©
  2026 Dominik Scholz), credited in NOTICE and in the SVG.

- **The bundle carries Fleet 0.1.4.** `containers/release/artefacts.tsv`
  pins `igni-fleet` 0.1.4 in place of 0.1.2. Fleet's gateway reads licence
  payload format 2 since 0.1.3, so the band binds in a deployment on this
  release; 0.1.2's gateway does not know the format. Its guest base is
  built from our own copy of the pinned Ubuntu snapshot, and its signing
  step finds the checksum list again. 0.1.4's artefact also carries its
  deployment manifests as `deploy.tar.gz` — the gateway's Helm chart,
  Compose file and image recipe, the node agent's systemd unit and
  `fetch-release.sh` — under the same signature, so an air-gapped site has
  everything it deploys Fleet with in this bundle.

## [0.8.1] - 2026-11-22

The first release after 0.8.0. It changes no interface: the one change is
a fix to the SES email transport.

### Fixed

- **SES: forward `AWS_SESSION_TOKEN` for temporary environment
  credentials.** `email_backend=ses` with credentials in the environment
  — the first link of the chain `docs/self-hosting.md` documents, and how
  assume-role, SSO and every federated login hand out keys — passed
  `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` to boto3 as static keys but
  never the `AWS_SESSION_TOKEN` a temporary set requires, so SES answered
  `UnrecognizedClientException` and the mail vanished inside the
  background send task. The token is now forwarded with the keys when it
  is present, so sends from temporary credentials no longer silently
  fail. A long-lived IAM user's key has no token and is unchanged; the
  role/IMDS ambient path (no keys in the environment) is unaffected.
  (`app/services/email/transports/ses.py`,
  `tests/test_ses_transport.py`.)

## [0.8.0] - 2026-11-21

A security release. A released image now trusts only the release key,
whatever its settings, and the deployment keeps a tamper-evident central
licence clock so a wound-back system clock no longer revives a lapsed
licence (see **Security**). It also carries the server side of the
desktop app's Local / Cloud switch and of a group's mode (igni-core
`docs/design/local-cloud-switch.md`); that changes an interface — a
person's service events now go to one side, and to the desktop until the
person first switches to the cloud (see **Changed**) — which is why this
is a minor, not a patch, release.

**Operational prerequisites.** The central clock keeps its sealed
integrity file under `IGNI_STATE_DIR` (default `/var/lib/igni`), which must
be a writable persisted volume that survives a restart. The default install
is a single API replica on a `ReadWriteOnce` volume, which works on every
cluster — including kind's local-path provisioner, which offers only
`ReadWriteOnce` (the chart defaults `api.replicaCount: 1` and
`state.persistence.accessMode: ReadWriteOnce`). To run more than one API
replica, raise `api.replicaCount`, set `state.persistence.accessMode:
ReadWriteMany` and point `state.persistence.storageClass` at an
RWX-capable class; the file stays the single source of truth and writes are
serialised across replicas by a Postgres advisory lock. The sealed
integrity-report export (`POST /v1/portal/licence/integrity-report`) works
only once `INTEGRITY_REPORT_PUBLIC_KEY` is set to Ignite Ember's
integrity-report public key; until then it returns `503` by design.

### Added

- **A central, tamper-evident licence clock.** The deployment holds a
  single high-water mark — the latest time it has seen — in an encrypted,
  mode-0600 integrity file under `IGNI_STATE_DIR`
  (`app/services/deployment_licence/integrity_state.py`), seeded from the
  `licence:daily` audit trail. Service clients and the gateway read it
  over `GET /v1/platform/licence/clock` rather than each keeping their
  own, so a clock wound back on any one of them is caught everywhere. A
  file that is missing, edited or replayed on a deployment with history is
  treated as tamper: the mark is taken from the audit trail, a tamper
  event is recorded, and a super admin sees a neutral `integrity` notice
  on `GET /v1/portal/licence` (admins only — not the everybody banner).
- **A sealed licence-integrity report for Ignite Ember.** `POST
  /v1/portal/licence/integrity-report` (super admin, audited) exports the
  high-water mark, the tamper-event history, the licence id and per-module
  usage — no personal data — hybrid-encrypted so only Ignite Ember can
  open it (`tools/licence/open_report.py`). It returns `503` until
  `INTEGRITY_REPORT_PUBLIC_KEY` is configured.
- **A group says where igni runs for its people.** `org_groups.mode` is
  `local` (only on their computers), `cloud` (only in the cloud) or
  `local_and_cloud` (both, switched in the desktop app) — the last for
  every existing group, which is what they did. It is read and set with
  the group (`PATCH /v1/portal/groups/{id}`, admin only, on the Default
  group too, which takes nothing else), audited with
  `{"mode": {"from", "to"}}`, copied with a group, and carried in the
  signed group pack as `mode`, after `theme`. The portal's group
  settings have a card for it, "Where igni runs for this group", which
  warns before a change that disconnects people from the cloud.
- **`GET /v1/me/cloud`** tells the desktop whether a person has a cloud
  igni (`cloud`, and `reason` when not: `fleet_not_configured`,
  `not_licensed`, `inactive`, `group_local_only`), the gateway's address,
  their group's mode and who pulls their events — igni-sdk's
  `cloud-discovery.schema.json`. The person's own session only; `ETag`
  and `Cache-Control: private, max-age=60`.
- **`PUT /v1/me/cloud/events-owner`** `{"owner": "local"|"cloud"}`
  chooses which side pulls the person's events where their group runs
  igni in both; `409 {"error": "mode_forbids"}` otherwise. Audited.
- **The producer feed says why a producer is inactive.** A person whose
  group runs igni only on their computers is listed `active: false` with
  `inactive_reason: "group_local_only"` — not removed, so their VM is
  kept — and the group trigger fires on `mode`, so the gateway hears at
  once. Their VM can neither sign in nor renew its credential
  (`invalid_grant`, `"reason": "group_local_only"`); the family is not
  revoked.
- **`chat_usage.reasoning_tokens`** (tenant migration `t0034`): how
  much of the output was thinking, where the provider reports it, null
  otherwise. The portal's usage response carries it per day
  (`reasoning_tokens`) and in total (`total_reasoning_tokens`), null
  when no request in the window reported it.

### Changed

- **A person's events go to one side.** The desktop's pull and the
  gateway's pull no longer race for one lease: the owner is the
  desktop in a `local` group, the cloud in a `cloud` group, and the
  person's choice in a `local_and_cloud` one — the desktop until they
  first switch. While the cloud owns them, `POST /v1/me/events/pull` is
  `409 {"error": "events_owned_elsewhere", "owner": "cloud"}`; while the
  desktop does, the gateway's pull for the person answers no events and
  `/v1/platform/wakes` does not list them for those events. Acknowledging
  and fetching attachments are unchanged. A person who uses Fleet only
  from a program sets the owner to `cloud` once.

### Security

- **A released image trusts only the release key, whatever its settings.**
  A release build writes a `RELEASE` marker beside `app/services/licence/keys.py`,
  and with the marker present no development key is read — whatever `APP_ENV`
  says or a mount puts where a source checkout keeps its test keys. The test
  key (`igni-test-1`), whose private half is in the test fixtures, is therefore
  refused as `unknown_key` by every shipped image. `tools/licence/check_release_image.sh`
  runs the image with every development setting and the key file mounted and
  fails the release unless a test-key licence is refused and the real
  release-key licence is accepted; `release.yml` runs it before publishing.
- **Winding the system clock back no longer revives a lapsed licence.** A
  licence is evaluated as of no earlier than the central high-water mark, held
  in the tamper-evident integrity file described under **Added**; a clock set
  back past `expires` on igni server, a module or the gateway does not make an
  expired licence valid again. More than 24 hours behind the mark raises an
  admin-only warning in the log and on `GET /v1/portal/licence`. The former
  `licence_clock` database table and its migration are removed in favour of the
  file.
- **The bundle carries Fleet 0.1.1.** `containers/release/artefacts.tsv`
  pins `igni-fleet` 0.1.1 in place of 0.1.0. Fleet 0.1.0's guest base
  trusts a throwaway profile-layer key, so no real profile layer verifies
  against it, and has dnspython 2.9.1 (CVE-2026-128089); 0.1.1's base
  trusts the platform's key and has dnspython 2.9.2.

### Fixed

- **A usage row's output counts the model's thinking, as every provider
  bills it.** Vertex AI's Gemini, on its OpenAI-compatible endpoint,
  reports thinking outside `completion_tokens` (while `total_tokens`
  counts it), so `chat_usage.output_tokens` and the portal's output
  figure under-counted what Google bills as output — tenfold and more
  on a short answer. The thinking the provider reports and the total
  shows outside the completion is now added to the output; OpenAI,
  Azure OpenAI, vLLM and Anthropic already count it there and are
  unchanged. The response itself still carries the provider's own
  `completion_tokens`.
- **Usage rows Gemini on Vertex served before the fix are corrected**
  (tenant migration `t0035`). A `vertex_openai` row whose total is above
  input plus output gets that difference as `reasoning_tokens` and in
  `output_tokens`; the value it held is kept in the new
  `chat_usage.output_tokens_reported`, and the downgrade puts it back.
  No other row is touched, and running it again changes nothing. The
  portal's output figures for past days rise accordingly.
- **The non-streamed answer keeps `usage.completion_tokens_details`,**
  as the streamed one always did; it was dropped on the way back.
- **The security pack says what has shipped.** `docs/SECURITY_PACK.md`
  still said the release keys did not exist and that no release or bundle
  had been made; 0.7.0 was signed and its bundle kept on 2026-11-12. It
  now says so, lists Fleet 0.1.0's throwaway profile-layer key as a gap,
  and, with `docs/OFFLINE_UPDATES.md`, says that the module repositories'
  `release` environments sign their own images too, not only the private
  release repository's.

## [0.7.1] - 2026-11-16

The first release after 0.7.0, and the one the end-to-end campaign's
findings were fixed in. It changes no interface: every entry below is a
fix, an addition that keeps what it was, or a correction to what the
documentation said.

### Added

- **The chart can mount files into the API pod.** `extraVolumes` and
  `extraVolumeMounts` add volumes and mounts to the API pod, so
  `INFERENCE_BACKENDS_PATH` can name a file — the case
  `app/config.py` calls the normal one — and not only the inline
  `INFERENCE_BACKENDS`. `values.yaml` carries the backends ConfigMap as
  the example. [charts/igni](charts/igni).
- **A second igni can run on the same host.** The production compose
  file's container names follow `IGNI_STACK` and its host ports
  `IGNI_API_PORT` / `IGNI_PORTAL_PORT`, as the local file's do. The
  defaults are unchanged, so an install that set them by hand still
  works.
- **Organisation databases have a downgrade.** `python -m
  app.db.sql.tenant_migrations --downgrade <revision>` (and `make
  downgrade-tenants REV=...`) takes the tenant template and every active
  organisation back, so a rollback to the previous image does not stop at
  "Can't locate revision" in migrate. The README and the chart README
  describe both steps.
- **The portal shows and keeps a VM profile's volume.** The profile form
  had no volume fields, and `PUT` replaces the whole profile, so any
  portal edit reset a volume set through the API to the standard 10/50
  GiB and sent that out on the producer feed. The form now shows and
  sends `volume_gib` and `volume_max_gib`; a new profile left empty
  takes the server's standard.

### Changed

- **A group's pinned model is one chat completions actually serves.** A
  group's model is for a chat request that names none, and only
  `/v1/chat/completions` accepts that. Pinning a model that only
  `/v1/messages` serves was accepted and offered, never applied there,
  and turned every model-less chat completion from the group into a 404.
  Saving refuses such a pin and says why, the portal offers only the
  chat-completions models, and a pin whose model has since left that
  endpoint costs the group its pin, not the request.
- **The scheduled vulnerability scan scans the newest release's
  images.** The scheduled scan is the only rescan a shipped image gets,
  and it rebuilt the default branch: when `main` moved dnspython to
  2.9.2 the scan went green while the released 0.7.0 images still
  carried 2.9.1. The job now checks out the newest `vX.Y.Z` tag and
  builds that.

### Removed

- **The cloud marketplace distribution path.** igni is distributed as
  container images published to a registry and the Helm chart in
  `charts/igni/`; there is no cloud marketplace listing. The listing's
  artefacts go with it: the `marketplace/` directory — the deployer's
  Dockerfile, its README and the listing schema — the
  `tools/marketplace/verify.sh` script that built the deployer image and
  checked the listing against the chart, and the chart's `marketplace`
  values with the `app.k8s.io` Application object the deployer
  installed. The images keep their non-root user, their provenance and
  their licence, and the chart still refuses to render without the
  images, the datastores, an encryption key and the server's public URL.
  igni's own plugin marketplace is a different thing and is untouched.

### Fixed

- **The portal image is tagged with the release version.** The release
  workflow's portal build read `steps.meta.outputs.version`, but that job's
  `meta` step never wrote it — the output was an empty string, and the
  build stopped with `invalid tag "ghcr.io/ignite-ember/igni-portal:"`
  before anything was pushed. The backend's `meta` step has always written
  it; the portal's does not, and the 0.7.0 release run hit exactly that.
  The version is written now, and both builds refuse an empty one rather
  than push a tag that names nothing.
- **A drained fleet answers 503, and a fleet with no nodes answers an
  empty model list.** With every node drained, chat admission let
  `AllBackendsDrainedError` out as a bare 500 on `/v1/chat/completions`
  and `/v1/messages`; it is now a 503 in the pool's own words ("Resume
  one from the portal"). With no node at all — none configured, or the
  last registered one stopped or expired — `GET /v1/chat/models` answered
  500; it is now an empty list, not cached, so client model discovery
  survives the GPUs being off.
- **A timed-out non-streamed completion is not asked again.** A
  non-streamed request that timed out was retried up to three times, on
  the same node when it was the only one: with the timeout at 4 s the
  caller waited 12.8 s, and the busy node received the work three times,
  past its concurrency limit. A read timeout now ends a non-streamed chat
  completion or message; refusals, 5xx, unreadable answers and connect
  timeouts are still tried on another node.
- **A sign-in right after "sign out everywhere" is not refused by its own
  token.** For up to two seconds after a withdrawal the watermark (rounded
  up to the next second) was at or after any new token's whole-second
  `iat`, so a sign-in answered 200 with a token refused on its first
  request, for ever. Password, code, social and CLI sign-in now wait until
  a token minted then postdates the watermark — at most about two
  seconds, only right after a withdrawal, never to wait out clock skew.
- **The break-glass key fails closed with a diagnosis on a hash that is
  not bcrypt.** `require_deployment_admin` passed the hash straight to
  `bcrypt.checkpw`, so a value that is not a bcrypt hash answered every
  break-glass call with a 500 (`ValueError: Invalid salt`). The usual
  cause is a compose env file interpolating the hash's `$`. It now
  answers 503 saying the value is not a bcrypt hash and to write `$` as
  `$$` in a compose env file.
- **The retention loop runs on every install.** The runner did not start
  when all three retention windows were 0, so exports of removed members'
  data and 31-day revocations — which `DATA_RETENTION.md` says are always
  cleared — stayed for ever. The loop now always starts, and every
  operator-facing text (the chart README, the chart's NOTES and values,
  the compliance tracker and the alert) says what 0 keeps.
- **A copy of the Default group carries no read-only note.** The portal's
  copy dialog asks only for a name, so a copy kept the Default group's
  "It cannot be changed here" line and showed it next to the Edit button
  of a group that can be changed. A copy now starts with no description
  unless the request gives one.
- **The Default group's description does not invite edits it refuses.**
  It told admins to "Edit or delete any of it here", and every edit of
  the Default group answers 409. It now says to create a group from it,
  and tenant migration `t0032` replaces igni's old line in existing
  organisations.
- **The Default group's seed reaches the API image.** `.dockerignore`'s
  `**/*.md` dropped the agent and skill seeds under `app/services/portal`,
  so every organisation created on a released image got a Default group of
  4 entries instead of 20, while migrated ones got all of them. Both seed
  directories are negated now.
- **The chart's Ingress is admitted by ingress-nginx.**
  ingress-nginx 1.12 turns strict path-type validation on by default, and
  its pattern for `Prefix` and `Exact` paths has no dot, so it refused
  the chart's Ingress at admission and the README's own install failed.
  `/.well-known` is `ImplementationSpecific`, which it admits.
- **The exit check's archive restores onto a plain PostgreSQL.** The
  runbook's restore targets a PostgreSQL 17 with no igni software, so it
  has no `igni` role, and the command stopped at the first `ALTER ...
  OWNER TO igni`, restoring nothing. It now passes `--no-owner
  --no-privileges` and says why.
- **A removed member's export is served as the zip it is.** The node
  agent uploads what `igni-cloud db export-producer` wrote, unchanged, and
  that is a zip; the download named it `export-<id>.tar.gz` as
  `application/octet-stream`, so `tar -xzf` failed on it. It is now
  `application/zip`, named `export-<id>.zip`, and the docs say so.
- **The directory says a removed member is not a former one.** Removal
  deletes the membership, so the directory answered for a removed person
  as for somebody who never belonged. §7 now says *former* means
  deactivated, and what a service does about a removed author.
- **The Services pages say a platform client ships no extension.** They
  told super admins that Fleet's gateway and node agents had not uploaded
  theirs yet, but a platform client may not upload one.
- **A platform client is badged Platform, not App.** The badge said
  Service for a service and App for anything else, so Fleet's gateway and
  node agents were shown as apps.
- **The producers feed's documented profile carries `internet`.** §11.3's
  feed block left it out, although the feed serves it and §12 says so; a
  gateway written from §11.3 would have dropped the one field that is a
  security grant.
- **uvicorn's lines and Python warnings are JSON under
  `LOG_FORMAT=json`.** Only records reaching the root logger were JSON:
  uvicorn.error and uvicorn.access keep uvicorn's own plain-text
  handlers with propagate off, so the startup lines and every access line
  stayed text in the same stream, and warnings went to stderr raw.
- **An outgoing call's span names the host it went to.**
  `docs/observability.md` promises an outgoing-call span carries method,
  host, status and duration, but the httpx instrumentation named its
  target only in `http.url`, which the scrubber drops. The scrubber adds
  `server.address` and `server.port` now.
- **The published API schema matches the routes.**
  `/portal/inference/models` gained `chat_completions` with the
  group-pin fix; `docs/openapi.json` is regenerated.
- **The welcome email names no public install command.** igni runs on
  isolated networks, where `brew install` and `pip install` fail, and how
  the app reaches desktops is the operator's call. The email now links
  this deployment's own portal, and a new optional `CLIENT_INSTALL_URL`
  (Helm: `urls.clientInstall`) names the operator's own page for getting
  the app.
- **Mail names no sender unless the operator sets one.**
  `EMAIL_FROM_NAME` now defaults to empty, and empty means the mail names
  no sender: the From header is the bare address, subjects carry no brand
  suffix, and the header subtitle and footer line are left out. A set
  name is used exactly as before. The welcome mail's copy — a public
  beta, a free Pro plan, a vendor model, a Homebrew formula that no
  longer exists and "our support team" — is gone with it.

### Security

- **dnspython 2.9.2 (CVE-2026-128089) is in the image.** The 0.7.0
  images carry 2.9.1; this release carries the fixed version, and the
  scheduled scan now rescans the newest release's images rather than the
  default branch's, so a shipped image's CVEs are found rather than
  assumed fixed.

## [0.7.0] - 2026-11-10

The first release of igni server that has ever shipped. It changes an
interface: the inference pools are gone, so the API answers one flat list
of nodes where it used to answer a list of pools. While the major version
is 0, a minor version may carry that — this one does, and says so.

### Added

- **A refused client is told its registration's state.** When the token or
  revocation endpoint refuses a client because it is waiting for approval
  or has been revoked, the `401 invalid_client` answer also carries
  `client_state` (`pending` or `revoked`, the registration's own `state`),
  so an SDK need not read `error_description`. Only an assertion that
  verifies against the client's key is told it (see Security below); every
  other refusal is unchanged.
  [docs/service-identity.md](docs/service-identity.md) §3.
- **Personal API keys.** A person makes a key on the portal (*API keys*) and
  gives it to a program, which exchanges it at the token endpoint
  (`urn:igni:params:oauth:grant-type:api-key`) for a 15-minute session as
  them — igni server's API, and their igni in Fleet. Keys expire (30, 90 or
  365 days), stop when the person signs out everywhere, leaves or is
  deactivated, and are recorded at every exchange. A key's session cannot
  make keys, take a CLI session, sign a VM in or authorise a service.
  [docs/service-identity.md](docs/service-identity.md) §22.
- **The portal shows whose licence it is, and installs one.** A *Licence*
  page for super admins (*Deployment → Licence*) shows the licensee, the
  licence ID, its kind and issue date, and each paid module's state,
  expiry, band and message, and installs a licence file chosen or pasted
  there, with the reason when it is refused. Everybody signed in sees
  *Licensed to <customer> · <licence ID>* at the foot of the sidebar;
  nothing without a licence. `GET /v1/portal/licence/notice` gains
  `customer` and `licence_id`, null without a verified licence, and the
  hourly licence job logs the licence ID and customer (or that none is
  installed). [docs/licence-file.md](docs/licence-file.md).

### Changed

- **A new organisation's Default group holds igni's agents as they are
  now.** The seed is a copy of the agents and skills igni bundles, and it
  had drifted: every agent differed, `plan_researcher` still named tools
  (`Read`, `Grep`, `Glob`, `LS`) igni no longer has, and the prompts still
  told the model to look for `ember.md`. The seed is now copied from
  igni's core, in the repository it now lives in (`igni-core`), and
  tenant migration `t0029` carries the refreshed seed to the
  organisations that already have a Default group.
- **igni's core is read from the repository it lives in.** igni's core
  left the monorepo for a repository of its own; the monorepo's copy is
  frozen and has stopped following igni. The refresh, the rehearsal
  scripts and the decision generator read `../igni-core` now, and CI
  checks that repository out under that name.
- **The offline bundle is signed with cosign instead of minisign**, with the
  same release key as the images. A customer now holds one public key
  (`cosign.pub`) and needs one tool (`cosign`): `igni-import --public-key
  cosign.pub`, or `cosign verify-blob --key cosign.pub
  --insecure-ignore-tlog=true --signature MANIFEST.sig MANIFEST` by hand.
  The signature is `MANIFEST.sig` (was `MANIFEST.minisig`), and the bundle
  format is 2: an earlier `igni-import` refuses it, so verify the first
  format-2 bundle by hand or with the `igni-import` from this release. The
  release key is a Cloud KMS key, reached by CD through GitHub OIDC from
  the `release` environment of `ignite-ember/igni__release`; there is no
  signing secret in GitHub
  ([docs/OFFLINE_UPDATES.md](docs/OFFLINE_UPDATES.md)).
- Releases are built, signed and sealed by `.github/workflows/release.yml`,
  run from the private repository `ignite-ember/igni__release` with a tag
  or a commit on `main`, and only for a commit whose tests passed on `main`
  ([docs/RELEASING.md](docs/RELEASING.md)). `cd.yml` runs the tests on each
  push to `main` and builds nothing.

### Removed

- **Inference pools.** igni server routes chat over the customer's nodes and
  nothing else; CodeIndex runs its own nodes from its own configuration.
  A node no longer has `pools`, in registration, on the portal's node page
  or in storage (migration 0029 drops the column), and `GET
  /v1/portal/inference` answers one flat list of nodes with one set of
  totals. An interface change.
- What was left of CodeIndex and Artifacts in igni server, which is not
  theirs to host:
  - the Helm chart's `artifacts:` block, its second Ingress and ConfigMap;
  - `docker-compose.artifacts.yml`;
  - the `documents_base_url` and `app_base_url` settings;
  - the Redis-database formula for each product;
  - the portal's link to Artifacts' document settings;
  - the log fields `repo`, `event_id` and `commit`, written for indexing
    and never set since.

  They are registered services like any other and deploy themselves.
- The `dev` and `stage` images of `igni-api` and `igni-portal` (`:dev-<sha>`,
  `:dev`, `:stage-<sha>`, `:stage`): nothing deployed them.

### Security

- **A client's state is told only to whoever holds its key.** The token and
  revocation endpoints checked a client's registration state before its
  assertion's signature, so an unsigned assertion naming any client id
  learned whether that client was waiting for approval or revoked. The
  signature is now verified first: an assertion that does not verify is
  refused the same way whatever the client's state.
- **The API and worker image ships the fixed zlib1g.** Two HIGH advisories in
  the base OS's zlib — CVE-2026-76844 (disclosure via path traversal) and
  CVE-2026-85091 (a heap buffer overflow in `gz_vacate()`) — were in the
  image the scheduled vulnerability scan builds, which went red on them. The
  image now installs the security update (`zlib1g`
  `1:1.3.dfsg+really1.3.1-1+deb13u1`) on top of its base, and the base's
  Debian release is named in the tag (`python:3.13-slim-trixie`) rather than
  inherited from `python:3.13-slim`, which moved from bookworm to trixie
  between two builds of the image without this file changing.

## [0.6.0] - 2026-11-03

Prepared, and never tagged or built: the release was called off before it
shipped, so no version of igni server had ever been published when this
entry was written, and none had been published when it was called off.
The entry covers the project's history up to then (development began in
November 2025) by area rather than by version, and what the release held
is in [docs/releases/v0.6.0.md](docs/releases/v0.6.0.md). The first
version that has ever shipped is 0.7.0.

### Added

- **Identity and sign-in**: email with one-time codes, Google and OIDC
  sign-in (id_token algorithms pinned), SCIM 2.0 provisioning from the
  customer's identity provider, and a break-glass key for an install whose
  identity provider is unreachable.
- **Organisations**: created by a super admin rather than claimed;
  memberships, roles, invitations and claimed email domains; a person
  belongs to one organisation at a time, and each organisation has a
  database of its own, backed up on its own.
- **Inference routing**: OpenAI-compatible chat completions routed to the
  GPU nodes a customer registers, with concurrency leases that hold across
  replicas, a fair queue when every node is full instead of a 429, and
  GPU node management with live metrics in the portal.
- **Groups**: what each group ships to igni (agents, tools, prompts,
  settings and the model), a Default group seeded with what igni ships,
  and a signed group-policy pack per person.
- **Services and extensions**: the published service-identity contract
  (igni signs with a key it holds alone; services sign in through it),
  extension review with declared reach, tool hints, interceptors and
  collision handling, assets stored as Postgres large objects, and a hold
  on an approved service's update that asks for more than was approved.
- **Cloud pieces for Fleet**: apps, spaces, VM profiles, commands in VMs,
  MCP approvals, the producer feed and events, VM profile requests decided
  by an org admin, and erasure of a removed member's or a discarded app's
  VM after the organisation's retention.
- **Audit and data protection**: an append-only audit trail (SCIM changes
  included), retention windows, subject access exports and erasure,
  revocations published to every service at once, and secrets encrypted at
  rest with rotation that reaches every encrypted column.
- **The admin portal**: the React app and its API, a Team page with each
  member's requests, tokens and last activity, and functional and visual
  end-to-end tests against a real API.
- **Paid-module licence**: an offline, signed licence file with 90 days'
  grace and then read-only; an ended evaluation is read-only for 30 days,
  then stops.
- **Operations**: a Helm chart whose NetworkPolicy denies by default in
  both directions, Docker Compose files, OpenTelemetry traces to the
  operator's collector (off by default), Prometheus metrics, a restore
  drill, and a test suite that proves the server reaches nothing outside
  its network.
- **Releases**: images on GitHub Container Registry signed with cosign and
  carrying a CycloneDX SBOM attestation; a minisign-signed offline bundle
  per release for air-gapped installs, verified by `igni-import` before
  anything is imported, which can also carry signed releases that are not
  images (Fleet's binaries); each release bundle is kept on GitHub
  Container Registry, never overwritten or deleted, for the ten years the
  Cyber Resilience Act asks.
- **Compliance documents**: the security pack, policies, risk assessment,
  statement of applicability, DPIA, records of processing, supplier
  register, incident response and vulnerability management, most generated
  from the code and checked in CI (`make check-docs`).

### Changed

- igni server is identity, organisations and the inference proxy; the git
  providers moved to CodeIndex and the document graph to Artifacts, both
  paid modules in their own repositories.
- Python 3.13 everywhere, and PyJWT in place of python-jose.
- The API image runs as uid 10001 and the portal image as uid 101.

### Removed

- The public marketing site, which moved to its own repository.
- Flower, and with it the only volume the API image had to chown.

### Fixed

- A client that gives up stops its non-streamed completion upstream, so a
  timed-out request is no longer run, and billed, again on each retry.
- A stream no longer ends when upstream is silent for longer than a
  keepalive interval.
- Every SSO sign-in failed: the callback redirected to a portal route that
  did not exist.
- SCIM deactivation was not shown in the portal and was missing from the
  audit trail.
- A membership that ended before any feed read was never recorded.
- The Team page showed usage as 0 for every member.

### Security

- No code, token or API key is kept in Redis in the clear (F151); GPU node
  keys are encrypted at rest (F150).
- One-time codes leave the log by default (F35).
- The API image no longer ships pip, whose vendored msgpack, urllib3 and
  setuptools (CVE-2025-47273) the image scan reported; the portal image
  takes Alpine's fixes for brotli, curl and expat.
- Every GitHub Action is pinned by commit SHA, and an OpenSSF Scorecard
  runs on the public repository.

[Unreleased]: https://github.com/ignite-ember/igni-server/compare/v0.21.0...HEAD
[0.21.0]: https://github.com/ignite-ember/igni-server/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/ignite-ember/igni-server/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/ignite-ember/igni-server/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/ignite-ember/igni-server/compare/v0.17.1...v0.18.0
[0.17.1]: https://github.com/ignite-ember/igni-server/compare/v0.17.0...v0.17.1
[0.17.0]: https://github.com/ignite-ember/igni-server/compare/v0.16.3...v0.17.0
[0.16.3]: https://github.com/ignite-ember/igni-server/compare/v0.16.2...v0.16.3
[0.16.2]: https://github.com/ignite-ember/igni-server/compare/v0.16.1...v0.16.2
[0.16.1]: https://github.com/ignite-ember/igni-server/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/ignite-ember/igni-server/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/ignite-ember/igni-server/compare/v0.14.2...v0.15.0
[0.14.2]: https://github.com/ignite-ember/igni-server/compare/v0.14.1...v0.14.2
[0.14.1]: https://github.com/ignite-ember/igni-server/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/ignite-ember/igni-server/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/ignite-ember/igni-server/compare/v0.12.3...v0.13.0
[0.12.3]: https://github.com/ignite-ember/igni-server/compare/v0.12.2...v0.12.3
[0.12.2]: https://github.com/ignite-ember/igni-server/compare/v0.12.1...v0.12.2
[0.12.1]: https://github.com/ignite-ember/igni-server/compare/v0.11.0...v0.12.1
[0.11.0]: https://github.com/ignite-ember/igni-server/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/ignite-ember/igni-server/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/ignite-ember/igni-server/compare/v0.8.1...v0.9.0
[0.8.1]: https://github.com/ignite-ember/igni-server/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/ignite-ember/igni-server/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/ignite-ember/igni-server/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/ignite-ember/igni-server/releases/tag/v0.7.0
# 0.6.0 was prepared and never tagged, so there is no release page to
# point at: its entry names the commit that carried it.
[0.6.0]: https://github.com/ignite-ember/igni-server/tree/9ecb879
