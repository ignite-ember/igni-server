# The licence file

How igni's paid modules are licensed, offline. This is the specification:
the format, the keys, the lapse sequence and what each module does in each
state. Every implementation follows it and is pinned to the same golden
file (`tests/fixtures/licence/golden.licence.json`, copied into each
module's tests).

Ignite Ember is the company. igni is the software.

**Status.** Format 2 — the format below — is implemented in the four
licence crates: they read it, they model the band and its grace month, and
each module reports the band it is on, whether that band binds, and how long
the grace month it carries is. The refusal is wired as well: a module over
its band, whose grace month is spent, refuses a newcomer with a `403` that
names the band, and a person the deployment has already counted keeps
working (see "The band" and "Known limits"). The order is still: implement,
then issue. Nothing is issued in format 2 before the release that reads it is
in the customer's hands.

## What it does, and where

A licence is one small JSON file, signed by Ignite Ember with Ed25519. The
public key is built into each release. Nothing ever contacts Ignite Ember:
there is no activation, no call home and no online check, so an air-gapped
deployment works exactly like any other.

The free base (the server, the portal and the clients, Apache-2.0) needs no
licence and ignores a missing one. Models built by the factory carry no
licence and no expiry.

**Disclosure (customer-facing).** The software maintains tamper-evident
licence-integrity data on the server and can produce a sealed integrity
report at the vendor's request. The data is a single timestamp (the latest
time the deployment has seen, so a clock set back does not revive a lapsed
licence) with a short technical history; it holds no personal data, never
leaves the server on its own, and is only ever disclosed as a sealed report
a super admin exports deliberately ("The clock", "The sealed report").

**Each paid module enforces the licence itself.** igni server is
Apache-2.0, and a check in it would be two lines to delete. So every module
reads the file, verifies the signature with the key built into it, and
decides what it may do. A module cannot be unlocked by faking igni server,
because it never asks igni server. igni server reads the same file only to
show it on the portal, to install an uploaded one, and to record the daily
audit event.

| Component | Where the check is |
|---|---|
| igni server (shows, installs, audits) | `app/services/licence/`, `app/services/deployment_licence/` |
| CodeIndex | `igni__code-index/app/licence/`, policy in `igni__code-index/app/licensing.py` |
| DocChain | `igni__docchain/app/licence/`, policy in `igni__docchain/app/licensing.py` |
| Fleet (the gateway) | `igni__cloudvm/crates/licence`, enforced in `igni__cloudvm/crates/gateway/src/licence.rs` |
| Factory, Autopilot | Carried in the licence and reported on the portal. No code exists yet to enforce them |

The Python files in `app/services/licence/` here are the same, byte for
byte, as those in `igni__code-index/app/licence/` and
`igni__docchain/app/licence/`. Change them together. `SHA256SUMS`, beside
the files, names the version: the same list is committed with DocChain's
copy, each of the two repositories tests its files against its own list,
and DocChain's CI fails while its list differs from the one on this
repository's `main`. So a change here is not finished until DocChain
carries it.

## The file

```json
{
  "igni_licence": 1,
  "key_id": "ie-2026",
  "payload": "<base64url of the payload's JSON bytes, unpadded>",
  "signature": "<base64url of the Ed25519 signature over those bytes, unpadded>"
}
```

The signature covers the payload's bytes exactly as they are, so no
implementation has to re-serialise JSON the way another one did. The
payload:

```json
{
  "format": 2,
  "licence_id": "IE-2026-0042",
  "kind": "commercial",
  "customer": "Example Bank N.V.",
  "issued": "2026-10-29T00:00:00Z",
  "modules": {
    "codeindex": {"people": 100, "expires": "2027-10-29T00:00:00Z"},
    "docchain": {"people": 50, "expires": "2027-10-29T00:00:00Z"},
    "fleet":     {"people": 100, "app_vms": 100, "grace_days": 30, "expires": "2027-10-29T00:00:00Z"},
    "factory":   {"expires": "2027-10-29T00:00:00Z"},
    "autopilot": {"people": 50, "expires": "2027-10-29T00:00:00Z"}
  }
}
```

| Field | Rule |
|---|---|
| `format` | `1` or `2`. `2` is the shape above. `1` is the shape before it, and it is still read — see "Two formats" |
| `kind` | `commercial` (paid, pilot and partner licences) or `evaluation` |
| `modules` | `codeindex`, `docchain`, `fleet`, `factory`, `autopilot`. Each module has its own term, because each is sold separately |
| `people` | The band of **actives**: the people who actually did something in the module during the term. A band: 50, 100, 200, 500, 1,000, then any multiple of 1,000. An evaluation is for at most 25. `null` is no cap — the unlimited tier. The factory is not sold by people and must not name it. In format 2 `users` is not a field at all, and a module that names it is malformed |
| `app_vms` | Fleet only: how many apps may exist at a time; spaces never count. Absent means the same number as `people`. `null` is no cap. Another module that names it is malformed |
| `grace_days` | How long the module keeps working past the band before new commitments stop. 0 to 180. **30 when absent** |
| `expires` | UTC. The module lapses at that moment. The issuing tool sets 00:00 UTC on the expiry date |
| Autopilot | Needs the factory in the same licence. The issuing tool refuses one without it, and a module reading one treats Autopilot as unlicensed |

A file that fails any rule is not a licence (`malformed`), even when it is
signed.

### Two formats

Format 1 is the shape from before the band bound anything:

```json
"codeindex": {"users": 100, "expires": "2027-10-29T00:00:00Z"}
```

A format-1 file is read exactly as it always was: `users` is the band the
module covers, and **it is not enforced** — a module over it keeps working,
warns and records the overage, and the band is settled at renewal. For
Fleet, `users` is also the cap on apps at a time, and that cap
**is** enforced, as it is today. So a deployment that has not been upgraded
behaves exactly as it behaves now.

Format 2 is the shape above, and it changes two things: the band is named
`people` and **it is enforced** (see "The band"), and Fleet carries its cap
on apps separately, in `app_vms`.

**A release that does not understand the format it is given treats the
modules in it as unlicensed**, because it cannot know what it is being asked
to enforce. So the order is always the same: upgrade the release first, then
install the licence that needs the new shape. A release that understands
format 2 still reads format 1, so the licence that is already installed
keeps working across the upgrade, and nothing restarts for either.

The golden file gains a format-2 twin (`golden-format2.licence.json`) in
the same change as the implementation, copied into each module's tests
alongside the format-1 one. The format-1 golden file does not change: it
is what a deployment that has not been upgraded is still running.

## Keys

Public keys are in `app/services/licence/keys.py` (and its copies) and
`igni__cloudvm/crates/licence/src/keys.rs`, under a key id. Only the public
half is ever in a repository.

* **Release keys.** `ie-2026`, created 2026-11-07. Its private half is in
  Cloud KMS and never leaves it; `issue_licence.py issue --kms-key` signs
  through KMS as Ignite Ember's issuing account, and checks the licence
  against `RELEASE_KEYS` before writing it. A release from before the key
  was added accepts no licence outside development.
* **The test key** (`igni-test-1`) has its private half in each repository's
  test fixtures, so anybody can sign with it. **No release trusts it, under
  any setting.** It is not in any shipped package, image or binary:
  * The Python services (igni server, CodeIndex, DocChain) keep its public
    half in `tests/fixtures/licence/dev-keys.json`, which no image copies.
    A source checkout run with `APP_ENV=dev` (`ENVIRONMENT=dev` for
    DocChain) trusts that file, for local development; an image never
    does. Its build writes a `RELEASE` marker beside `keys.py`, and with
    the marker there no development key is read, whatever the environment
    says or a mount puts where a checkout keeps one.
  * The Fleet gateway has the key, and `[licence] trust_test_key`, only in a
    build with the `test-licence-key` cargo feature, which only its tests
    enable. A release binary has neither, and refuses a config that names
    `trust_test_key` as an unknown key.
  * Every image and binary is checked before it is published:
    `tools/licence/check_release_image.sh` here (and
    `igni__code-index/tools/check_release_image.sh`,
    `igni__docchain/tools/check_release_image.sh`) runs the image with every
    development setting and the key file mounted, and fails unless a
    test-key licence is refused as `unknown_key`;
    `igni__cloudvm/scripts/release/build.sh` fails a release whose binaries
    name the test key or whose build enabled the feature.
* **Rotating.** Add the new key under a new id and release. Issue new
  licences with it. Remove the old key only when no licence signed with it
  is still in its term or read-only period.

## Installing and renewing

Every component reads the same file at `/etc/igni/licence/licence.json`
(set `IGNI_LICENCE_FILE` to move it; the gateway uses `[licence] file`).

| Deployment | How |
|---|---|
| Kubernetes | One Secret with the key `licence.json`. Set `licence.existingSecret` in this chart, which mounts it read-only in the API, and mount the same Secret at the same path in each module's Deployment and in the gateway |
| Compose | One directory, `IGNI_LICENCE_DIR` (default `./licence`), mounted into the API by `containers/docker-compose.prod.yml` and into each module at the same path |
| Portal | A super admin installs the file on the portal's **Licence** tab (Server › All extensions), or with `PUT /v1/portal/licence`. igni server verifies it first and refuses one that is not valid, with the reason. It writes the file only where the path is writable (compose). Where the path is a mounted Secret, it answers `409` and the Secret is updated instead |

Renewing is replacing the file. Each component looks at it again at most
once a minute and re-verifies it when it has changed. Nothing restarts.

### From the portal

**Server › All extensions**, on its **Licence** tab (`/services?tab=licence`; `/licence` leads there), for super admins only — *Deployment → Licence* before 0.10.0. It shows
who the licence is for, its ID, its kind and issue date, the file's path,
and one row per paid module: its state, expiry, band (people) and the
sentence the modules show people. While a module is over its band the row
also shows the count against it and the grace deadline.

To install, choose the `.json` file Ignite Ember sent, or paste it. The
file's contents are put in the box, so what is about to be sent is on the
screen, and nothing is sent that is not JSON. igni server verifies it
against the keys built into this release before writing anything:

| Answer | What the page says |
|---|---|
| `200` | Installed, naming the licence and the customer. The page, the banner and the licensee line refresh |
| `422` | Not installed, with the reason and what to do: `malformed` (ask for the file again), `unknown_key` (a licence for another release, or a test licence), `invalid_signature` (it was changed after signing; install it exactly as sent) |
| `409` | The licence is valid, but the path is a mounted Secret or a read-only volume: put it in the Secret instead |

### Where the licensee is shown

Ignite Ember protects the paid modules with this file, the contract and
traceability, not DRM, so the licence names its customer wherever it is
in use:

* **The portal**, on every page, for everybody signed in: *Licensed to
  Example Bank N.V. · IE-2026-0042* at the foot of the sidebar, from
  `customer` and `licence_id` in `GET /v1/portal/licence/notice`. Only a
  licence that verifies is quoted, and with none there is nothing there
  at all.
* **igni server's log**, once an hour from every replica:
  `licence: IE-2026-0042, licensed to Example Bank N.V.`;
  `licence: no licence installed` when there is no file; or, when the file
  is there but does not verify,
  `licence: the licence file at /etc/igni/licence/licence.json is not valid (unknown_key); no module is licensed`.
  The customer is an organisation, so the line carries no personal data.
* **Each module's log**, when it loads the licence.

**Renewing without a module.** A module the customer does not renew stays
in the new licence with its old expiry, so it goes on to read-only rather
than off. Leaving it out would switch it off.

## The lapse sequence

```
commercial:  valid ──(expires)──▶ grace, 90 days ──▶ read_only   (final; never "off")
evaluation:  valid ──(expires)──▶ read_only ──(+30 days)──▶ unlicensed
```

| State | When | What the module does |
|---|---|---|
| `valid` | Before expiry | Everything. Warns in the last 30 days (7 for an evaluation) |
| `grace` | 0 to 90 days after expiry | Everything, with a warning everywhere |
| `read_only` | From 90 days after expiry, for good (commercial); for the 30 days after an evaluation ends | Reads, searches and exports. Refuses changes, new indexing and new agent runs |
| `unlicensed` | No licence, a file that does not verify, the module not in it, an evaluation 30 days past its end, or Autopilot without the factory | Only what must always work |

Autopilot is never better off than the factory. If the factory lapses,
Autopilot follows it.

**The term is one axis; the band is another.** The sequence above is about
the module's term — whether it has a licence at all. The band is about how
much work the licence covers, and it never moves a module's term: a module
in `valid` that is over its band keeps running through its grace month, and
a module whose term has ended goes to `grace` and then `read_only` whether
or not it was ever over its band. The two graces are different lengths and
different things — the term's grace is 90 days (30 for an evaluation), the
band's grace month is 30 by default and is carried in the licence.

`read_only` is where a paid module ends. Data is never deleted and exports
never stop, so a customer can always leave
([EXIT_TEST_RUNBOOK.md](EXIT_TEST_RUNBOOK.md), scenario A).

An ended evaluation goes one step further, to `unlicensed`, 30 days after it
ends. That is not deletion either. The licence check only decides which
operations are allowed; it deletes nothing, so the module's data stays in its
databases and can be dumped with standard PostgreSQL tools
([EXIT_TEST_RUNBOOK.md](EXIT_TEST_RUNBOOK.md), step A9). The 30 days are for
reading and exporting before that.

### What each state allows

Every request or job is one of three operations:

| Operation | `valid`, `grace` | `read_only` | `unlicensed` |
|---|---|---|---|
| **Always**: health, the licence's own status, GDPR erasure and subject access, signing in and out, disconnecting a module from the customer's own systems | Yes | Yes | Yes |
| **Read**: reading, searching, downloading, exporting | Yes | Yes | No |
| **Write**: changing anything, starting indexing, starting an agent run, starting a VM | Yes | No | No |

A refused HTTP request gets `403` with
`{"detail": "<the sentence>", "module", "state", "reason"}` and an
`igni-licence: <state>` header. A refused WebSocket is closed with code
`4403`. A new route that changes something is a write unless its module's
policy says otherwise, so it is refused in read-only until somebody decides
it should not be.

A person call may also be refused for the band while the module is in
`valid` or `grace` — a read as well as a write, in the modules whose
trigger is any person call. The state says whether the module may work at
all; the band says how many people it may take on (see "The band").

### CodeIndex

| Always | Read | Write |
|---|---|---|
| `/health`, `/version`, `GET /v1/licence`, igni's erasure and export calls (`/v1/igni/*`), sign-in (`/auth/*`); unlinking an account, removing a GitHub App or GitLab OAuth client, removing an installation, revoking an integration, unlinking a repository; webhooks (accepted, and not queued) | Every page and GET; changeset URLs, snapshots and downloads (the index as JSONL, which is the export); preflight; repository discovery; the admin views' batched lookups | Index runs; linking accounts; installing and connecting integrations; adding projects; repository switches; settings; and in the workers, every indexing run, pull-request review and repository preparation queued before the lapse |

A push or pull request that arrives in read-only is answered
`{"accepted": false, "reason": "not_licensed"}`, so the provider does not
retry it. One already queued is marked ignored with the licence's reason.

### DocChain

| Always | Read | Write |
|---|---|---|
| `/health`, `/ready`, `/version`, `GET /v1/licence`, `/v1/igni/*`, `/auth/*`; removing an organisation's graph | Every GET: documents, versions, comments, lineage, passages, search, projects, the public share link, the comment stream (everything the extension's export reads); the archivist's read-only Cypher; finding a folder's project; pointing an organisation at its graph | Publishing and deleting documents, new versions, drafts, comments and replies, access, audience and owner changes, filing, projects, lineage decisions; the document room's WebSocket, which carries live edits |

### Fleet

The gateway starts and resumes every VM, so it is where Fleet's licence is
enforced (`App::wake` and the pre-wake path).

| Always | Read | Write |
|---|---|---|
| Health and metrics, node registration and heartbeats, the admin API (drain, remove, audit), halting and suspending, removals and erasures, producer exports (the node agent runs them without starting the VM) | `GET /v1/me` | Starting, resuming or provisioning a VM: connections, sign-in, commands, events, timed wakes, pre-wakes, moves |

In read-only, events and commands wait at igni server, as they do when no
node has room. Nothing is lost.

Fleet carries two numbers, and they are different kinds of thing.

| Number | What it caps | Enforced where |
|---|---|---|
| `people` | The band of actives (see "The band") | The gateway, when a person who has not been counted starts a run |
| `app_vms` | How many apps may exist at a time; spaces never count | The gateway, when an app's VM is claimed (`App::wake` and the pre-wake path) |

`app_vms` defaults to `people` — as many app agents at a time as people at a
time. It is set apart only when a contract says so, because the two are
different questions: `people` is how many of the customer's own staff use
Fleet, and `app_vms` is how many apps the customer may have at once.

**There is no count of spaces anywhere in the licence.** A customer may
declare as many spaces as they wish, for as many apps as they wish: a
space takes no place under `app_vms`, an app's or a person's, and its
activity never counts towards anybody's band. igni server's own space caps
(per app, per organisation) and Fleet's running limits are the deployment
administrator's settings, there to protect the hardware, and are not part
of the licence. Fleet up to 0.2.3 did count each space under `app_vms`; the
field and the licences that carry it are unchanged.

Two refusals, both on a write, both `403`:

* **Over `app_vms`:** *Fleet's licence includes N apps at a time;
  remove one to start another.* A removed row holds no place, and the VMs
  already running keep theirs.
* **Over `people`:** the person who would be a new active is refused, with
  the band named.

Neither is an outage. Running VMs are not stopped, and nothing is deleted.

### Factory and Autopilot

Their entitlements are in the licence and shown on the portal, and the
Autopilot rule is enforced wherever their status is read. Neither has code
in these repositories to gate yet. Factory models are never affected: they
carry no licence.

## Warnings

| Where | What |
|---|---|
| Portal | A banner on every page for everybody signed in (`GET /v1/portal/licence/notice`), one sentence per module that is expiring, lapsed, read-only or whose file does not verify, and one while the system clock is behind a time the deployment has already seen ("The clock"). Nothing on a deployment with no paid module. A super admin sees the whole licence on the *Licence* page (`GET /v1/portal/licence`) |
| Portal, over the band | One sentence per module over its band, in words: *this licence covers 100 people; the deployment has 128* — and the grace deadline, and how long is left of it. The band is never a number without the count beside it |
| Module responses | `igni-licence: grace; days-left=60` (or `valid; days-left=12`, `read_only`) on every response while there is something to say, for clients to show. While a module is over its band: `igni-licence-band: people; count=128; band=100; grace-ends=2026-12-11` |
| Module status | `GET /v1/licence` on each Python module: the module's status and its band — and, while it is over, the count against the band and the grace deadline |
| Audit trail | Once a UTC day while any module needs attention, a `licence:daily` event in the deployment's own trail, with each module's state — and, while a module is over its band, the count against the band and the grace deadline |
| Logs and metrics | A warning once a day in each module's log. The gateway exports `igni_gateway_licence_state{state}`, `licence_people`, `licence_band` and `wakes_refused_total{why="licence"}`. While a module is over its band it also exports `licence_band_exceeded`, and `licence_people` is the count against the band. A wake refused by the band is counted as `wakes_refused_total{why="band"}` |

## The clock

The licence is offline, so the time is the deployment's own. Winding the
clock back past `expires` does not make a licence valid again. The
deployment keeps a single *high-water mark* — the latest time it has
seen — and every component evaluates the licence at

    max(now, mark − 24 hours, the licence's issued)

With a correct clock the mark is never ahead of it, and nothing changes.
An NTP correction of less than a day changes nothing either.

**One central mark.** igni server holds the deployment's one mark. The
paid modules and the Fleet gateway no longer keep their own: they read it
from igni server over their existing link (`GET /v1/platform/licence/clock`,
a platform call) and cache the last value, so they keep working while igni
server is briefly unreachable. One mark means a clock wound back on any
one host cannot revive a lapsed licence anywhere.

**Kept in an encrypted file, not a table.** igni server keeps the mark and
a short tamper-event history in one small binary file (mode 0600, a
non-descriptive name) on a writable, persisted volume — `IGNI_STATE_DIR`,
*not* the read-only licence dir. The file is AES-256-GCM; the key is
derived in code from a per-deployment install secret written into the
file's header plus a constant compiled into the release. This is
**obfuscation plus integrity, not secrecy**: the application must read the
file to enforce the licence, so anyone holding both the file and the
binary can derive the key. What it buys is that the bytes carry no
readable marker, a single edited byte fails the authentication tag, and a
removed, replaced or replayed-older file is detected. The honest backstop
against deliberate, coordinated tampering stays the contract and the audit
right (see "The band"). Implementation:
`app/services/deployment_licence/integrity_state.py`.

| | |
|---|---|
| When it moves on | On igni server, at start and every 10 minutes, to the earlier of its clock and the database's, but only while the two agree within 48 hours. A clock set wrongly into the future that the database does not share moves nothing, and correcting it puts everything back. The modules and the gateway never advance it; they read the central value |
| The first start | Seeded from igni server's newest `licence:daily` audit event, when the database's clock could have reached it |
| Tamper | A file that is missing, unreadable, edited, or older than the audit trail (a replayed copy) on a deployment that clearly has history is treated as tamper, never as a clean start: the mark is taken from the audit trail, a tamper event is recorded in the file, and a super admin sees a neutral `integrity` notice on `GET /v1/portal/licence`. The detail is in the file's event history and the sealed report, never in the notice |
| A renewal | Applies at once: a renewed licence's later `expires` is valid whatever time it is evaluated at |
| When the clock is behind (admin only) | More than 24 hours behind the mark: a warning in igni server's log, and `clock` on `GET /v1/portal/licence` (the super-admin overview — not the everybody banner). The sentence: "The system clock is behind a time this deployment has already seen. The licence is evaluated as of no earlier than *time*; fix the clock." |
| Single-replica by default | The default install is one API replica on a ReadWriteOnce volume, which works on every cluster (the chart defaults `api.replicaCount: 1` and `state.persistence.accessMode: ReadWriteOnce`). The file stays the single source of truth |
| Multi-replica (opt-in) | To run more than one API replica, raise `api.replicaCount`, set `state.persistence.accessMode: ReadWriteMany` on a storage class that supports it, and the file then sits on a shared volume with writes serialised by a Postgres advisory lock (one writer at a time). Where ReadWriteMany is not available, keep `api.replicaCount: 1` |

The shared mark logic is `app/services/licence/clock.py` (copied into each
module like the rest of the licence core) and `crates/licence/src/clock.rs`
in the Fleet gateway; the encrypted file and the central API are igni
server's.

## The sealed report

A super admin can export a **sealed licence-integrity report** for Ignite
Ember (`POST /v1/portal/licence/integrity-report`, audited like every
portal change). It carries the mark, the file's write history and any
tamper events, the licence id and the per-module usage — no personal data.

It is sealed so only Ignite Ember can open it (hybrid encryption): a fresh
random AES-256-GCM key encrypts the report, and that key is wrapped with
RSA-OAEP(SHA-256) to Ignite Ember's integrity-report public key. The
matching private half lives only in Cloud KMS (project
`ignite-ember-signing`, key ring `igni-release`, an `asymmetric-decryption`
key — *not* the Ed25519 licence signing key), so opening the report needs
`cloudkms.cryptoKeyDecrypter` on that key. The customer hands over the blob
without reading it; Ignite Ember opens it with `tools/licence/open_report.py`.
The one-time key ceremony is in igni__business-ops `ops/key-ceremony.md`.

**Records (internal).** The integrity file is an on-disk store, not a
database table, and holds no personal data: a per-deployment install id
(random bytes), the high-water timestamp, and a bounded technical history
of mark advances and tamper events. It is therefore outside the
table-based Article 30 register (`docs/RECORDS_OF_PROCESSING.md`, generated
from the schema) by design, not by omission — the former `licence_clock`
table is removed. A sealed integrity report is produced only when a super
admin exports one, carries no personal data, and is disclosed only to the
vendor; the customer-facing disclosure is in "What it does, and where".

## The band

A band is the number of **actives** — the people who actually did something
in the module during the term. Two rules hold for every module:

* **Spaces never count towards a people band.** An app's end users are the
  app's customers, not the licence holder's staff. A space is one of an app's
  end users, and its activity is the app's. An app itself counts only in
  DocChain, as one seat (below).
* **The count only goes up within a term.** A band is never handed back
  mid-term, and at renewal the customer is sized on the count they reached,
  not on what they happen to use today.

| Module | Who counts |
|---|---|
| CodeIndex | A developer who uses it (any person-authenticated call: the API's routes and the site's own pages alike) |
| DocChain | A person or an app that **changes** something through its API. Reads never count: `GET`, `HEAD`, `OPTIONS`, and the `POST`s that only read (Cypher, saved queries run, exports, `may`, folder resolution). An app counts as one seat (`app:<id>`), however many people it works for: the person it names in `X-DocChain-Acting-For` is recorded beside what the app writes and never counted. Spaces never count. The module's own site, the document room's live connection and the public reader count for nobody. The count is the distinct writers active since the licence was issued |
| Fleet | A person who makes their own run in Fleet: a live connection, a command, a timed wake. The gateway's own housekeeping — an event delivered to their VM, a provisioning — is not their run: it neither counts them nor refuses them |

CodeIndex's **own site counts the same way as its API**: the site is where
the customer operates the module — linking their accounts, adding their
repositories — so a person who works there is a person who uses the
module. DocChain counts only writes through its API (`count_towards_the_band`
in DocChain's `app/security/auth.py`, on its client routes): its own site,
the document room's live connection and the **public reader** (`/d/{slug}`),
which shows a published document to anybody, count for nobody.

What is never counted, and never refused, are the calls each module's
policy allows whatever the licence says: the licence's own status,
signing in and out, and disconnecting the module from the customer's own
systems — unlinking an account, removing a GitHub App or GitLab OAuth
client, removing an installation, revoking an integration, unlinking a
repository, removing an organisation's graph. A person may always let go,
and may always read why they were refused.

### How it is enforced

The band binds **at the point of commitment, never at the point of work**.
What stops is not the work already running; it is the next new thing the
customer would commit to.

| Situation | What happens |
|---|---|
| Within the band | Everything, as usual |
| Over the band, inside the grace month | Everything works. The overage is recorded, the module warns everywhere, and the portal says in words how many people the licence covers and how many the deployment has. A bigger licence is installed by replacing the file; nothing restarts |
| Over the band, after the grace month | **New commitments are refused** — a person who has not been counted yet making their first run — with a sentence naming the band. **Running work continues and nothing is deleted.** The refusal has the shape of `read_only`: no new agent runs, nothing deleted, exports work |
| No licence at all | The hard stop. This is the module's term, and it is unchanged |

The refusal is a `403` like every other licence refusal, and its `reason`
says which band and what it covers — `people` or `app_vms` — so the
customer's own people can see that this is a size question and not an
expiry.

A person already counted in the term keeps working; only a person who has
not yet been counted is refused, and only once the grace month is over.

Fleet's `app_vms` cap is not a band and has no grace month. It limits how
many apps exist at a time, so it applies the moment the limit
is reached — and it applies to a licence that is in good standing.

### The grace month

The grace starts on the first day the module is over the band and lasts
`grace_days` — 30 unless the licence says otherwise. It is a length the
licence carries, and the deadline is computed by the deployment on the day
it crosses the band, shown on the portal, and carried in the renewal report,
so the customer and Ignite Ember read the same date.

The grace is automatic: nobody has to ask for it and nobody has to notice.
The deadline is set **once**, on the first crossing, and does not restart
when the count grows.

### Bigger later, never smaller

A bigger licence **may be issued retrospectively**: if the customer was over
the band on some days of a term, the bigger licence can be backdated to the
first day they were over. The term becomes compliant, and the overage is
settled with a document rather than a penalty.

A licence is **never reduced retrospectively**. It stays what it was for the
period it covered. There is no credit for band the customer did not use, and
what they buy forward is what they buy — so nobody has to guess their
headcount right at the start of a year.

### Where the count comes from

Each module counts its own actives, in the deployment. Nothing phones home
and nothing is collected from the customer.

CodeIndex and DocChain keep one row per person in their shared plane
(`licence_seats`), so a person in two organisations counts once. Fleet
counts in the gateway (`gw_licence_seats`), which sees every run a person
makes. The counts that decide a band are also **sampled daily on the shared
plane**, so that a renewal shows the shape of the year rather than the shape
of today.

igni server neither counts nor enforces. Each module **reports** its count
to igni server over the link it already has: CodeIndex and DocChain every
ten minutes with their own service token, Fleet's gateway every ten minutes
with its platform token (`PUT /v1/platform/licence/seats`, body
`{"module", "people", "band", "over_band", "grace_ends", "term_start"}`; a
module may report only for itself — Fleet only with a platform token, the
others only with a service or app token). igni server keeps the last report
of each module, with who sent it and when, and a super admin reads them
(`GET /v1/portal/licence/seats`) to see "N of the band's people" beside each
band. A module that has not reported is absent from that list and the
portal says "not reported" — never a number it was not given. The report
changes nothing the band enforces. The modules' own counts are the
authoritative ones; the daily sample and the renewal report are still to come.

### The renewal report

`GET /v1/portal/licence/usage` gives, per module: the band against the
actual count, who was added and when, how busy each was — model calls and
tokens for DocChain, runs and wakes for Fleet — and the daily history. It
is generated in the customer's own deployment and exported by the customer.
Ignite Ember never asks for the numbers; the customer brings them.

## Issuing

`tools/licence/issue_licence.py` is Ignite Ember's tool. It signs with
the release key in Cloud KMS (`--kms-key`, or `IGNI_LICENCE_KMS_KEY`),
through `gcloud`, as the account `gcloud` is logged in as; only Ignite
Ember's issuing account may sign with that key, and every signature is in
the key project's audit log. The private key never reaches the machine.

```bash
KEY=projects/ignite-ember-signing/locations/europe-west4/keyRings/igni-release
CLOUDSDK_ACTIVE_CONFIG_NAME=ignite-ember \
IGNI_LICENCE_KMS_KEY=$KEY/cryptoKeys/licence-ie-2026/cryptoKeyVersions/1 \
python tools/licence/issue_licence.py issue \
  --key-id ie-2026 --licence-id IE-2026-0042 --customer "Example Bank N.V." \
  --expires 2027-10-29 --format 2 \
  --module codeindex=people:100 --module docchain=people:50@2026-10-29 \
  --module fleet=people:100,app_vms:200 --module factory \
  --module autopilot=people:50 --out example-bank.licence.json
python tools/licence/issue_licence.py inspect example-bank.licence.json
```

* `--format 2` writes the new shape. Without it the tool writes format 1, so
  nothing changes for a customer who has not asked for the new one.
* `--module <name>=<band>` is format 1's syntax and still works: it writes
  `users`.
* In format 2, `--module <name>=people:<n>` sets the band; `people:null` is
  no cap, which is the unlimited tier; `app_vms:<n>` sets Fleet's cap on
  apps at a time; `grace:<n>` sets the grace month in days. The `@<date>`
  suffix still sets that module's expiry.
* The factory takes no band, and the tool refuses one.

`--key-file` (or `IGNI_LICENCE_KEY_FILE` / `IGNI_LICENCE_KEY`) signs with a
key file instead: the test key, or one made with `keygen`, which refuses to
write inside a git working tree.

It refuses a licence that would not work: a number that is not a band, a
banded module with no band, a band on the factory, Autopilot without the
factory, `app_vms` or `grace` on a module that is not Fleet, a grace outside
0 to 180, the KMS key under a key id that is not in `RELEASE_KEYS`, or a
signed licence that does not verify against `RELEASE_KEYS`.

## Known limits

* **The clock is the customer's, within limits** (see "The clock"). A
  deployment that resets every component's database to an old backup and
  winds every clock back with it resets the latest time seen. That takes
  deliberate, coordinated tampering; the contract and the audit right are
  the backstop (license-enforcement.md). A clock set wrongly into the
  future on the application host *and* the database host together moves
  the mark on: after the clocks are corrected, the licence is evaluated
  up to a day before that time until the stored mark is cleared, which is
  a support case.
* **The count is only as good as the module's record of it.** A deployment
  that loses its usage tables loses the count, and the contract and the
  audit right are the backstop.
* **The band binds in the modules and in Fleet.** A module that is over its
  band and past its grace month refuses a newcomer with a 403 that names the
  band, and a person already counted keeps working: the work already running
  continues and nothing is deleted. The first crossing is kept —
  `licence_band_crossings` in the Python modules, `gw_licence_band_crossings`
  in the gateway — so the grace month is set once and does not restart when
  the count grows, and a restart of the module does not hand the customer a
  second grace month. The count is term-correct: the people counted are the
  ones active since the licence was issued. igni server itself refuses
  nobody: it reads the daily sample and shows the band on the portal.
* **Fleet's trigger for "did something" is the person's own run.** A live
  connection, a command, a timed wake: those are a person's, and they count.
  The gateway's own housekeeping — an event delivered to their VM, a
  provisioning — is not their run, so the work already running continues even
  after the grace month is spent. A trigger one step wider or narrower than
  the contract's words is worth a band of difference, and this one is the
  contract's: a person who is counted has done something themselves.
* **CodeIndex's trigger for "did something" is any person call.** A read
  counts as well as a change: the module's trigger is a person using it, and
  there is no reading that does not count. So the refusal lands on the read
  as well as on the write, and a newcomer past the grace month is refused on
  their first read. The module's own site is part of the same trigger: the
  site is where the customer operates the module, so the browser is not a
  way round the band.
* **DocChain's trigger is a change made through its API.** Reading, searching
  and exporting never count and are never refused for the band, so past the
  grace month a newcomer still reads every document they may see and is
  refused only their first change. Its own site, the document room's live
  connection and the public reader neither count nor refuse anybody for the
  band.
* **A band is settled at the term's end, not before it.** A customer over
  the band mid-term is told, and gets a month; the number they buy forward
  is the number they bought.
* **A node agent's own timed wakes.** A node resumes its suspended VMs at
  igni's `wake_at` itself, without asking the gateway. These are not yet
  refused in read-only (`igni__cloudvm/crates/node-agent`).
* **Clients.** The CLI and desktop clients do not show the `igni-licence`
  header yet. The portal does.
* **A modified release.** No setting makes a release trust the test key,
  but whoever runs the image controls the machine: one who edits the code
  inside it (as root, or by mounting over its files) can make it trust any
  key. That is a breach of the agreement that the contract and audit right
  catch, not something the code can prevent.
