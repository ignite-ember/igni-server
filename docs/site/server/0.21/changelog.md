# igni server: changes and upgrades

igni server is the API, the portal and the migrations. It versions on its own cadence, independently of igni-core, the igni app and the SDKs, because different people install them at different times. The server's changelog says when a release changes an interface; while the major version is 0, a minor version may, and 0.7.0's did.

## Version now

| Package | What it is | Repository | Version now |
|---|---|---|---|
| igni server | the API, the portal, the migrations | `ignite-ember/igni-server` | 0.21.0 |

The **Helm chart** version (`0.10.0`) moves independently of the server app version. Keep the two separate.

## What is published

As of 2026-12-30:

| | Published |
|---|---|
| igni server | the git tags **v0.21.0** (and **v0.20.0**, **v0.19.0**, **v0.18.0**, **v0.17.1**, **v0.17.0**, **v0.16.3**, **v0.16.2**, **v0.16.1**, **v0.16.0**, **v0.15.0**, **v0.14.2**, **v0.14.1**, **v0.14.0**, **v0.13.0**, **v0.12.3**, **v0.12.2**, **v0.12.1**, **v0.11.0**, **v0.10.0**, **v0.9.0**, **v0.8.1**, **v0.8.0**, **v0.7.1**, **v0.7.0**) |

**This documentation describes 0.21.0** — the current release, which is the version the rest of the server pages are written against.

## igni server 0.7.0: the pools are gone

0.7.0 is the first release of igni server that has ever shipped, and it changes an interface.

**Inference pools are gone.** igni server routes chat over your nodes and nothing else; CodeIndex runs its own nodes from its own configuration. A node no longer has `pools` — in registration, on the portal's node page, or in storage, where a migration drops the column — and `GET /v1/portal/inference` answers one flat list of nodes with one set of totals, where it used to answer a list of pools. The `codeindex` pool type is gone with it.

**What was left of CodeIndex and Artifacts in igni server is gone too**, because it was not theirs to host: the chart's `artifacts:` block and its second Ingress and ConfigMap, `docker-compose.artifacts.yml`, the `documents_base_url` and `app_base_url` settings, the Redis-database formula for each product, the portal's link to Artifacts' document settings, and the `repo`, `event_id` and `commit` log fields. Those products are registered services like any other, and deploy themselves.

**New in 0.7.0:**

- **Personal API keys.** A person makes a key on the portal and gives it to a program, which exchanges it at the token endpoint for a 15-minute session as them. Keys expire, stop when the person signs out everywhere, leaves or is deactivated, and are recorded at every exchange. A key's session cannot make keys, take a CLI session, sign a VM in or authorise a service.
- **A licence page.** *Deployment → Licence* shows the licensee, the licence ID, its kind and issue date, and each paid module's state, expiry, band and message, and installs a licence file there. Everybody signed in sees *Licensed to &lt;customer&gt; · &lt;licence ID&gt;* at the foot of the sidebar.
- **A refused client is told its state.** A `401 invalid_client` answer now carries `client_state` (`pending` or `revoked`), so an SDK need not read `error_description`. Only an assertion that verifies against the client's key is told; every other refusal is unchanged.

**The `dev-` and `stage-` images are gone.** The release workflow builds unprefixed tags now, and it builds three of them for the API image — the commit, the version, and a moving `:latest` — and two for the portal, the commit and `:latest`. The offline bundle carries both images under the version tag whatever the registry holds.

### The offline bundle changed shape

**The bundle is signed with cosign instead of minisign**, with the same release key as the images. You now hold one public key (`cosign.pub`) and need one tool (`cosign`):

- the signature is **`MANIFEST.sig`**, not `MANIFEST.minisig`;
- the bundle **format is 2**, and an earlier `igni-import` refuses it.

So verify the first format-2 bundle by hand, or with the `igni-import` from this release. See [Offline updates](/docs/server/offline-updates).

## igni server 0.7.1, 0.8.0 and 0.8.1

The server has moved on three times since 0.7.0. **0.8.1 was the release before 0.9.0** (the git tag `v0.8.1`); `v0.8.0` and `v0.7.1` sit between it and `v0.7.0`.

**0.7.1** changes no interface — every entry is a fix, an addition that keeps what it was, or a documentation correction. It carries the end-to-end campaign's server-side findings:

- **The chart can mount files into the API pod.** `extraVolumes` / `extraVolumeMounts` let `INFERENCE_BACKENDS_PATH` name a file, not only the inline `INFERENCE_BACKENDS`.
- **A second igni can run on the same host.** The production compose file's container names follow `IGNI_STACK` and its host ports `IGNI_API_PORT` / `IGNI_PORTAL_PORT`; the defaults are unchanged.
- **Organisation databases have a downgrade.** `python -m app.db.sql.tenant_migrations --downgrade <revision>` (and `make downgrade-tenants REV=...`) takes the tenant template and every active organisation back, so a rollback to the previous image does not stop at a missing revision.
- **The portal shows and keeps a VM profile's volume.** The profile form now shows and sends `volume_gib` and `volume_max_gib`, so a portal edit no longer resets a volume set through the API.
- **A group's pinned model is one chat completions actually serves.** Saving refuses a pin that only `/v1/messages` serves and says why, and the portal offers only the chat-completions models.
- **The scheduled vulnerability scan scans the newest release's images** — it checks out the newest `vX.Y.Z` tag and builds that, rather than the moving default branch.

**0.8.0** tightens the trust model of a release:

- **A release build trusts only the release key.** The images and the offline bundle are verified against the one release key and nothing else; a signature from any other key is refused.
- **A tamper-evident central licence clock.** The licence check reads a central, tamper-evident clock rather than the machine's own, so a deployment cannot extend a lapsed licence by moving its system time back.

**0.8.1** changes no interface — its one change is a fix:

- **SES forwards the session token for temporary credentials.** With `email_backend=ses` and credentials in the environment, the transport passed the access key and secret to boto3 but not the `AWS_SESSION_TOKEN` that a temporary set (assume-role, SSO, any federated login) requires, so SES refused the send and the mail vanished in the background task. The token is now forwarded when present. A long-lived IAM user's key (no token) and the role/IMDS ambient path are unaffected.

## igni server 0.9.0: the licence band binds

**0.9.0 changes an interface**: the shape of the licence payload. A licence in format 2 names its band `people` instead of `users`, and the band binds — a person the deployment has never counted is refused once the grace month is spent, while everybody already counted keeps working. A format-1 licence is read exactly as it was, and its band is still only reported, never enforced.

**What else is in it:**

- **Accounts an admin creates.** An organisation admin creates an account on one of the organisation's domains, or resets a member's password, and passes on a temporary password shown once; the person chooses their own at the next sign-in, and every other route answers `403 password_change_required` until they do.
- **Limits on an agent's turn.** The super admin caps what one turn may spend on the platform (`PUT /v1/portal/run-caps`) and an org admin sets their organisation's own, never looser (`PUT /v1/portal/orgs/{org_id}/run-quota`): `max_tool_calls`, `max_turn_seconds`, `max_turn_tokens` and `detect_loops`. The effective limits reach igni in the signed group pack.
- **A scheduled task binds the VM with a live sign-in.** The `vm-sign-in` grant takes `occasion=scheduled_task`, so a scheduled task may bind a person's VM with the person's own live session. It never undoes a revocation somebody chose, and every sign-in, granted or refused, is audited with its occasion.
- **Waiting runs tell their person.** A scheduled run that waits for a sign-in notifies the person, and the gateway asks the server first whether it may bind.
- **A scheduled run keeps the credential alive.** The `vm-credential` grant takes `use`, so a person's credential moves its ninety-day idle clock only for a client or for a successful scheduled run.
- **The igni mark is the cat.** The portal's favicon, touch icon and logo, and the logo every email carries, show the white cat on the coral `#EE6138` tile instead of the flame.

**What a customer does:** nothing, if the licence stays in format 1. A customer who wants the band to bind upgrades the server and the paid modules first, and installs a format-2 licence afterwards.

**Not in this release:** the portal's daily licence usage sample, the licence usage view and the over-band notice wording. The band binds and the modules answer with it; the portal's own view of the licence is still to come.

## igni server 0.10.0: each organisation its own

**0.10.0 changes two interfaces**, extension approval and model connections, which are now per organisation. Nothing changes for an existing organisation on upgrade: every extension approved before stays approved in every existing organisation, and every model connection there before becomes a shared one.

- **Each organisation approves an extension for itself.** The super admin's approval makes an extension available on the server; an organisation's admins then approve it for their organisation, and only then can it act there. A new organisation starts with none.
- **Models per organisation, plus shared ones.** An organisation adds its own model connections with its own credentials and uses them first; the server's shared connections are the fallback. Another organisation's connection never serves a request.
- **The portal, rebuilt.** Seven pages for an organisation and a Server section only super admins see; Home says what needs you, and Cloud workspaces has a live view with one tile per cloud workspace.
- **Cloud use, reported.** Usage per model, people counted against each module's band, cloud time per organisation against its quota (reported, never enforced) and a live snapshot of every awake workspace. Fleet 0.1.6, Artifacts 0.1.2 and CodeIndex 0.1.1 report it; older module versions keep working and report nothing.

The offline bundle carries Fleet 0.1.6, Artifacts 0.1.2 and CodeIndex 0.1.1.

## igni server 0.11.0: an app in a group

**0.11.0 changes interfaces**: an app may now be put in a group, an app's and a space's token are taken by the model list, and the model list says which models take images. Nothing changes for an existing app on upgrade: no app is in a group until an admin puts it in one.

- **An app in a group.** An organisation's admin puts an app in one of its groups, and the app gets what a person in the group gets: the group's pack, extensions, VM profile and default model. The app's own settings are kept and apply again once it leaves the group. A group that runs igni only locally cannot take an app.
- **An app's igni finds its models.** `GET /v1/chat/models` answers an app's and a space's token; an app in a group gets the group's default model first.
- **The model list says which models take images.** Each model carries `multimodal`, true only when every connection serving it to the organisation takes images.
- **The app card names its group**, with the group icon, and Groups has that icon in the sidebar.

The offline bundle carries Fleet 0.1.7, Artifacts 0.1.2 and CodeIndex 0.1.1. Fleet 0.1.7 fixes the guest image's apt sources, which pointed at the machine that built it.

## igni server 0.12.1: controls per organisation

**0.12.1 changes interfaces**: an organisation's agent limits replace the server's instead of fitting under them (`RunQuotaResponse.caps` is now `defaults`), and a new model connection is read, edited and removed by the `node_id` its add returns. Nothing changes for an existing organisation on upgrade: every extension and shared connection stays available to every organisation, no model has a budget, and existing connections keep their ids.

- **Extensions and shared connections for chosen organisations.** The super admin can make an extension, or a shared model connection, available to chosen organisations only. To any other organisation it is as if it were not there.
- **Usage budgets per model.** The super admin gives an organisation a budget on a model per day or month, in tokens, requests or both. Once it is spent, the next request is refused before anything is sent upstream; its admins see their use against it on the Models page.
- **An organisation sets its own agent limits.** Its own value replaces the server's, field by field; the server's applies where it sets none.
- **A connection's name is not its id.** A new connection keeps the name typed and gets an id of its own, so the name is refused only within the organisation's own connections or the shared ones.
- **Privileged layer paths, approved by the super admin.** A profile lists the dangerous guest paths its layer may change, and only a super admin adds one. A layer build refused for paths the profile does not list waits on the profile's own page for a super admin to approve exactly those paths.
- **A profile has its own page**, with every setting, the last build and its log.
- **A paused workspace is asleep.** A profile says how long a paused workspace stays in memory (`pause_max_s`, capped by the server's `max_pause_s`), and a paused workspace is shown asleep and not counted awake.

The offline bundle carries Fleet 0.1.8, Artifacts 0.1.2 and CodeIndex 0.1.1, and accepts the `cosign.pub` Fleet now ships beside its signature only when it is exactly the release key, leaving it out of the bundle. Upgrade Fleet's node agents to 0.1.8 first: a 0.1.7 node agent refuses the new profile fields.

## igni server 0.12.2: group changes at once, cloud workspaces documented

- **A change to a person's group reaches their desktop at once.** Moving a person to another group, taking them out of one, deleting their group, and changing a group's mode each send that group's people a `policy` event on their notification stream, so igni fetches the group pack straight away and the desktop app switches between the computer and the cloud within seconds. The event travels between server processes through Postgres `LISTEN`/`NOTIFY`, so it reaches a stream held by any worker.
- **The portal confirms every change of where igni runs, and says what it does now.** Each mode asks first: to the computer only, the people using igni in the cloud are moved back now; to the cloud only, the people on their computer move when their current run ends; to both, people can switch themselves. The group's page counts how many of its people use igni in the cloud (`cloud_member_count` on `GET /v1/portal/groups/{id}`) to say so. Moving a person, taking them out of a group and deleting a group add a line when that changes where igni runs for them, and say their tools and agents change right away.
- **What cloud workspaces need, documented.** [Cloud workspaces: what has to be set](/docs/server/cloud-workspaces) lists every requirement for the desktop's *This computer · Cloud* switch in the order the server checks it, with the sentence the app shows when one is missing. The chart sets `FLEET_GATEWAY_URL` from its new `fleetGatewayUrl` value.
- **Laya beside the server, for cloud workspaces.** `/v1/decisions` relays a cloud workspace's Bypass check, and an extension's `host.decide`, to a decisions service run beside igni server (`DECISIONS_URL`, `DECISIONS_SECRET`): the new optional `igni-decisions` image, the chart's `decisions` Deployment and `docker-compose.decisions.yml`. Neither the image nor the model is in the offline bundle. See [Running the decision model](/docs/server/running-the-decision-model).

The offline bundle carries Fleet 0.1.9, Artifacts 0.1.2 and CodeIndex 0.1.1. Upgrade Fleet's node agents first, then the gateway, then igni server.


## igni server 0.12.3: replies as long as the model allows

A reply was cut off at 8,192 tokens, the model library's default, because igni asked for no limit. The model list now carries `max_output_tokens` for each model (a connection's own maximum, else the family default: 128,000 for current Claude models and GPT-5), and igni-core 1.0.15 asks for that much. A connection's set maximum is also a ceiling the chat proxy holds a request to. Upgrade Fleet to 0.1.10, then igni server, then the desktop app to 1.0.15.

Also in 0.12.3:

- **The main agent is one of a group's agents.** Every group lists igni's main agent first, as **igni (main)**: an admin edits its prompt, its default model and the specialists it may call, and **Reset to default** puts back what igni ships.
- **A provider's refusal says why.** Both chat routes pass on the provider's own error type, code and message after igni server's sentence, with addresses and secrets struck out.
- **A thinking block from another conversation no longer fails a Claude turn.** On `/v1/messages` the proxy asks Claude to drop such a block instead of refusing (`AI__THINKING_DROP_BLOCK_BACKENDS`, `anthropic` and `azure_anthropic` by default).

The offline bundle carries Fleet 0.1.10 (igni-core 1.0.15 in its guest image), Artifacts 0.1.2 and CodeIndex 0.1.1; the `igni-decisions` image installs igni-core 1.0.16.

## igni server 0.13.0: each organisation its own models

**0.13.0 changes interfaces**: model connections are each one organisation's, extension availability is gone, and usage budgets are set one model and period at a time. On upgrade every shared connection is copied into each organisation it served, and every extension an organisation approved stays approved. The offline bundle carries Fleet 0.1.13 (igni-core 1.0.18 in its guest image, which puts a cloud workspace's named secrets in its shell environment), Artifacts 0.1.2 and CodeIndex 0.1.1; the `igni-decisions` image installs igni-core 1.0.18. Upgrade Fleet's node agents first, then the gateway, then igni server.

- **Every model connection is one organisation's; nothing is shared.** A connection added in the portal belongs to one organisation, in its own database, with its credentials, models and settings. `scope`, `available_to` and `org_ids` are gone from the connection API; a super admin acts on any organisation's with `?org_id=` (or `org_id` on a create), and **Server › All models & limits** lists every organisation's read-only. The upgrade copies each shared connection into every organisation it served (migration 0048). See [Inference backends](/docs/server/inference-backends).
- **Each model's own settings on its connection** (`model_settings`: switched on or off, image input, maximum output, requests at a time), on a page of its own per model; a connection remembers every model its server listed and the limits it reported (`discovered_models`, `detected_limits`), and **Refresh models** asks again.
- **No model name decides a model's maximum output.** The family table is gone: a model's maximum is its own, its connection's, or what its server reported, else none (`max_output_tokens: null`, with `max_output_tokens_source`).
- **Organisation admins set their usage budgets**, on each model's page. `PUT /v1/portal/orgs/{org_id}/model-budgets` is replaced by `PATCH` with one model's budget for one period.
- **Every organisation is offered every extension** and keeps its decision in its own database; `PUT /v1/portal/clients/{client_id}/availability` is gone. The organisation's **Extensions** page shows only that organisation; the server's side is **Server › All extensions** (with a per-organisation **Disable**) and Fleet's components are on **Server › Platform**.
- **Named secrets** for groups, apps, VM profiles, spaces and people, put in a cloud workspace's shell environment (`GET /v1/me/secrets`).
- **The cloud's usage over time**: Cloud workspaces opens on a **Usage** tab with each workspace's CPU and memory history (`CLOUD_USAGE_FINE_HOURS`, `CLOUD_USAGE_RETENTION_DAYS`).
- **A group's cloud workspace profile is set on the group**, an app's page has tabs, and **Cloud workspaces › Assignments** is a read-only overview of who gets which profile.
- **Creating and adding happen on pages**, not in dialogs: Register app, Add people, Move someone here, Copy group, Create organisation, Add super admin, Create key, Add secret, Hold and New request.
- **Laya scales across replicas**: `DECISIONS_URL` may list several, `DECISIONS_GUARD_URL` and `DECISIONS_EXTENSIONS_URL` split the Bypass guard's pool from extensions', each relayed decision is audited (`DECISIONS_AUDIT`), and the chart and Compose run several replicas. See [Scaling decisions](/docs/server/running-the-decision-model#scaling-decisions-laya).
- **A provider's 429 keeps its own wait** as the caller's `Retry-After`, and the only connection that just answered 429 is not asked again at once.
- **An agent file igni would not load is refused when it is saved**, a group's default model may be one only an Anthropic-API connection serves, and a cloud workspace's read of its secrets is audited.
- **The Default group is what igni-core 1.0.18 ships**: its agents read PDF, Word, Excel, PowerPoint, CSV and TSV files with `read_document`.

## igni server 0.14.0: igni in your own Grafana

**0.14.0 adds and removes nothing.** Metrics and logs go to your own OpenTelemetry collector beside the traces, Grafana dashboards and alert rules read them, Cloud workspaces › Usage draws each workspace's network and disk traffic, and each model says how much of its input the prompt cache served. The offline bundle carries Fleet 0.1.14 (igni-core 1.0.19 in its guest image), Artifacts 0.1.2 and CodeIndex 0.1.1; the `igni-decisions` image installs igni-core 1.0.19, and the chart is 0.5.0. Fleet and igni server work at either age; the traffic pipes and node CPU need Fleet 0.1.14, its node agents upgraded first, then the gateway.

- **Metrics and logs go to your own collector**, beside the traces: every `/metrics` series under its OpenTelemetry name, and what `/metrics` cannot carry — requests, tokens, prompt-cache tokens and duration per organisation, model and connection, each connection's latency, errors and 429s, budgets' use and refusals, relayed decisions and the cloud's VMs and nodes. Every log line goes too, redacted. Organisations and model connections are named beside their ids (`igni.org.info`, `igni.connection.info`), to your collector only. See [Grafana dashboards](/docs/server/grafana-dashboards).
- **Grafana dashboards, alert rules and a collector** in `observability/`: seven dashboards with traces, logs and metrics linked to each other, alert rules (`igni-otel.yaml`), and a compose stack that runs all of it. The chart renders the dashboards for the Grafana sidecar (`grafanaDashboards.enabled`) and the rules as a PrometheusRule (`monitoring.otelRule.enabled`); the offline bundle carries `observability/`.
- **The chart's `otel` block** sets the OpenTelemetry variables for the API and the decision model together; empty `otel.endpoint`, the default, sets nothing.
- **The decision model is in the same trace**: the `igni-decisions` image installs `igni-core[decisions,otel]` 1.0.19, so each predict and decide call is a span continuing igni server's relay, with its metrics and logs beside it. See [Running the decision model](/docs/server/running-the-decision-model).
- **Each workspace's network and disk traffic as pipes.** Cloud workspaces › Usage draws Network and Disk, in above the axis and out below, and a super admin's CPU chart gains the nodes' CPUs (shared-plane migration 0049). A Fleet before 0.1.14 sends no traffic, and the panel says so.
- **How much of the input the prompt cache served**, per model, per person and per group, on Home and on each Claude model's page (`cache_read_tokens`, `cache_write_tokens`, `cache_reported_input_tokens`).
- **A Claude model's prompt cache can be kept for an hour** (`prompt_cache_ttl`, per model or per connection; tenant migration t0047). igni-core 1.0.19 sends it as `cache_control`'s `ttl`.
- **An OpenAI-style answer's cached prompt tokens are recorded**, so OpenAI, Azure OpenAI and vLLM models show their cache hits.

## igni server 0.14.1: a long chat reads a fraction of what it read

**0.14.1 changes no interface and has nothing to migrate.** The offline bundle carries Fleet 0.1.15, whose guest image runs igni-core 1.0.20, and the `igni-decisions` image installs igni-core 1.0.20; the chart is 0.5.1. Upgrade Fleet's node agents first, then the gateway, then igni server.

- **A long chat in a cloud workspace no longer makes each turn read the whole chat again** from the organisation's PostgreSQL: replayed for 100 turns with the app's questions after each run, the database sends 30.5 MB instead of 869.5 MB.
- **A tool call the person refuses is counted and traced as denied**, so the dashboards' denial panels fill.
- **An idle deployment's traces no longer grow by the minute**: a long poll exports one request span, with `igni.long_poll.rechecks`, instead of a span for every SQL statement of every recheck.
- **"Runs per minute and how they failed"** lists `run_error`, which igni-app 1.0.20 marks a failed run with.

## igni server 0.14.2: one VM's memory no longer takes a node down

**0.14.2 is additions only; tenant migration `t0048_vm_killed_events` adds a table.** The offline bundle carries Fleet 0.1.16, whose guest image runs igni-core 1.0.21, and the `igni-decisions` image installs igni-core 1.0.21; the chart is 0.5.2. Upgrade Fleet's node agents first, installing their new systemd unit (`OOMPolicy=continue`, `OOMScoreAdjust=-900`) before each restart, then the gateway, then igni server. Expect nodes to take fewer VMs: each keeps a host reserve (`[memory] host_reserve_mib`, by default the larger of 1 GiB and a tenth of the host's memory).

- **One VM's memory no longer takes a node down** (Fleet 0.1.16): the node agent's own memory stays bounded, each VM runs in a cgroup of its own with its own limit, the kernel takes a VM before the agent, and no placement or balloon grow takes the host reserve.
- **A cloud VM lost without being saved is reported**, with why and whether it starts where it left off or from a clean boot that kept its files: on Cloud workspaces › Usage as "Stopped unexpectedly", `GET /v1/portal/orgs/{org_id}/vm-events` for the organisation's admins and `GET /v1/vm/events` for the VM's owner.
- **Cloud workspaces › Usage shows Disk used**: each workspace's volume against its size and its memory state on the node, and each node's disks for a super admin (Fleet 0.1.16).
- **The Cloud workspaces & Fleet dashboard** draws disk space, each node's memory committed against its reserve, its memory pressure and refused balloon grows, VMs killed by reason and connection re-authentications.
- **igni-core 1.0.21** in the guest image and the decision model image: a cloud turn reads only the runs that changed since the last one, a PII refusal names what it found and where, and a model switch made before the model list arrived answers `not_ready`.
- `GET /v1/portal/orgs/{org_id}/vm-profiles/{profile_id}` answers the profile instead of `405`.

## igni server 0.15.0: how many workspaces run at once

**0.15.0 is the capacity wave; shared-plane migrations `0050` and `0051_layer_rebuild` and tenant migrations `t0049_running_limits`, `t0050_layer_rebuild` and `t0051_approvals` add tables and nullable columns, with no backfill.** The offline bundle carries Fleet 0.1.17, whose guest image runs igni-core 1.0.22, and the `igni-decisions` image installs igni-core 1.0.22; the chart is 0.6.0. Upgrade Fleet first (the node agents and the gateway, in either order), then igni server. Until someone sets a limit, Fleet admits as it did before.

- **How many workspaces run at once, set level by level**: the server's default and each organisation's ceiling (a super admin's), the organisation's own limit (its admins'), and each app's and each profile's. A priority 1–9, and the longest a start may wait for room (60–3600 s, 15 minutes by default). Lowering a limit stops nothing running.
- **Who waits for room**, on Cloud workspaces › Usage: why each start waits, how long, its place in line and, once the cloud knows, about when it starts. A wait that gave up is audited.
- **A profile's failed layer can be rebuilt** from its Packages tab, and Fleet builds such a layer again by itself after a back-off.
- **An app's VMs approve their own tool calls by the policy its org admin sets** (Ask, By the group's rules, or Approve every call in its workspace), signed into the group's pack.
- **Fifteen new alert rules** in `igni-otel.fleet` say when the cloud runs out of room and what to do, each with a runbook and a promtool test.
- **Fleet 0.1.17** in the offline bundle: the limits and the queue; a stopping node agent unmaps its volumes, so an upgrade no longer leaves VMs failing with `dmsetup create …-prep failed: … Device or resource busy`; a large guest's warm base is built in the background; half-built bases are removed; and builds and suspends are refused while the data disk is nearly full.
- **igni-core 1.0.22** in the guest image and the decision model image: sandbox approvals, and a workflow `agent()` call the provider refuses fails with the provider's reason.

## igni server 0.16.0: the unchecked mode

**0.16.0 adds tenant migrations `t0053_allow_unchecked` and `t0054_layer_building`, with no backfill; nothing is removed.** The offline bundle carries Fleet 0.1.18, whose guest image runs igni-core 1.0.26, and the `igni-decisions` image installs igni-core 1.0.26; the chart is 0.7.0. Upgrade Fleet first, then igni server. The new mode is off for every group until an admin turns it on.

- **An org admin can allow igni to run with no checks at all**: one switch on the group's General tab. While it is on, every tool call runs with no approval, no Bypass guard, no protected paths, no blocked commands and no deny or ask rules. The signed group pack carries it only while it is on, so igni refuses the mode without it.
- **A profile's layer build is shown while it runs**, with when it started and the step it is in, so a workspace that waits for its packages no longer looks broken.
- **The welcome page installs igni-core** with `uv tool install igni-core` or `pip install igni-core`.
- **Cloud workspaces · Usage says which suspended workspaces will not start**: a node that does not keep the image its suspended VMs are bound to leaves them unable to start.
- **The API image ships the fixed OpenSSL, libzstd and glibc.**

## igni server 0.21.0: further spaces, and asks decided on a phone

**Upgrade Fleet to 0.2.3 first** (node agents, then the gateway). The offline bundle carries Fleet 0.2.3, DocChain 0.4.1 and CodeIndex 0.1.4. The chart is 0.10.0.

- **People can keep further cloud spaces**, each a workspace of its own signed in as them. An org admin sets, for each group, which VM profiles they may pick and how many spaces they may keep. The number starts at 1, the workspace they already have, so nothing changes until it is raised.
- **Admins see and erase people's spaces** on **Cloud workspaces › People's spaces**. Removing somebody from the organisation removes their spaces with their own workspace; deactivating them only suspends both.
- **A group decides which asks need a person, who decides them, and from which risk tier the decision must be signed on a phone**: the **Approvals** section of the group's **General** tab. This needs a DocChain newer than the bundle's 0.4.1.
- **igni mobile signs in through your identity provider**, with nothing to set there. Admins see and revoke people's phones; leaving the organisation revokes them all.
- **Pushes to phones are off by default** and never available in an air-gapped install. An organisation that builds igni mobile under its own developer accounts names that app with `MOBILE_APP_ID`, and can run its own push relay for it; igni's own app gets no pushes, because Ignite Ember hosts no relay.

## igni server 0.20.0: your key service, terminal and files per profile, Docker only where allowed

**Upgrade Fleet to 0.2.1 first** (node agents, then the gateway; builder nodes need `bubblewrap`). The offline bundle carries Fleet 0.2.1, DocChain 0.4.1 and CodeIndex 0.1.4. The chart stays 0.9.0. 0.19.1 was never published; its change is here.

- **Docker is off in an app's and a space's workspace unless its profile turns it on.** Docker is root inside a workspace, so a command that can use it can reach igni there. A person's own workspace runs it as before. An org admin ticks **Docker in app workspaces** on a profile's Behaviour tab, which shows a warning and is audited. A profile whose setup script set Docker up keeps it on; any other app that runs Docker loses it at its next start until an admin turns it on.
- **A VM profile says whether people get a terminal and the files**, enforced by igni 1.0.31 in the VM. An app's users get a terminal only from a profile given to that app.
- **Stored secrets can be kept under your own key service**: Vault or OpenBao Transit, AWS KMS, Google Cloud KMS or Azure Key Vault (`SECRET_KMS_PROVIDER`, off by default).
- **Scheduled starts held back by the awake allowance** are shown on the Usage page, not lost.
- **Fleet 0.2.1 hardens the outer wall**: layer builds in a sandbox with a network of their own, per-VM limits on console, disk and connections, forged packets dropped, and the host's tools kept off a guest's volume.

## igni server 0.19.0: a tamper-evident trail and an enforced allowance

**Upgrade Fleet to 0.2.0 first** (node agents, then the gateway): a profile that lists hosts gives no internet on an older node, and the gateway enforces the awake allowance only from 0.2.0. The offline bundle carries Fleet 0.2.0, DocChain 0.4.0 and CodeIndex 0.1.4. The chart stays 0.9.0.

- **The audit trail is a hash chain.** *Activity › Verify the trail* reports "Intact" with the head hash to keep elsewhere, or where it breaks. Retention keeps a checkpoint so the rest still verifies, and the export carries the chain.
- **The awake allowance is enforced.** An organisation's admins set their own below its ceiling, with notices at 80% and 100%. Once it's used up, new wakes are refused until the next month; running workspaces finish.
- **A secret shows the jobs that use it,** and removing one a job names warns first.
- **A VM profile can narrow its internet** to named hosts and ports.
- **An app chooses the modes its users may pick:** Ask always; Strict, Plan, Accept edits and Auto one by one, with Auto off by default. igni enforces the choice.
- **Workspaces run commands as an unprivileged user** (Fleet 0.2.0): no `sudo`, and packages are installed through igni's helper.

## igni server 0.18.0: Artifacts is DocChain

**Reissue every licence that names `artifacts` before upgrading:** the licence module is `docchain` now, and a licence naming `artifacts` is not read as DocChain. The offline bundle carries DocChain 0.4.0, CodeIndex 0.1.4 and Fleet 0.1.22, each reading a licence that names `docchain`; DocChain's own migrations run when it starts. The chart is 0.9.0.

- **Artifacts is DocChain, ids included:** the extension `igni.docchain`, its tools `docchain_*`, the images `igni-docchain` and `igni-docchain-embedder`, the dashboard "igni · DocChain" and its metrics `igni.docchain.*`.
- **DocChain 0.4.0:** deleting keeps history (undelete, and purge only from the end of a chain); lists over what a reader may see look documents up by id and keep a large reader's set ready, so at a million documents a list of a 20,000-document reader takes about 0.2 s instead of 1.5 s; carrying rules that create, delete and act; a person field naming who deletes or acts; an app asking whether a person may act; owners kept to a type's rules; a project an app keeps; unique values among what is not deleted; library re-releases pinned exactly; due events naming their moment; approvals matched by group.
- **A service pages through the organisation's members** (`role=`, `after=` on the directory), so it sees an organisation past its first 500 members.
- **The offline bundle job** no longer fails when quay deletes the skopeo image behind a nightly tag.

## igni server 0.17.1: a silent service raises its alert

**0.17.1 has nothing to migrate**, and the offline bundle and the chart (0.8.0) are unchanged.

- **A service that stops reporting now raises its alert.** `IgniServerSilent` and `IgniArtifactsEmbedderSilent` could never fire with the collector configuration in `observability/`: its span metrics never expired, so a stopped service never looked silent. They now expire after five minutes. If you run your own collector from this configuration, add `metrics_expiration: 5m` to its `span_metrics` connector.

## igni server 0.17.0: apps call module services, and Artifacts in your Grafana

**0.17.0 has nothing to migrate.** The offline bundle carries Artifacts 0.1.8; Fleet stays 0.1.21, CodeIndex 0.1.2, and the chart is 0.8.0. Before upgrading, switch each service on for every app that calls it from its own code (*Apps › the app › Extensions*).

- **An app reaches a module service only with that service switched on for the app.** igni's token exchange refuses an app's or a space's token for a service unless the organisation's admin switched it on for that app. An app's workspace already runs only the extensions switched on for it, so such apps keep working.
- **A registered service can list its organisation's apps** (`GET /v1/directory/apps`), never their keys.
- **The `igni · Artifacts` dashboard and its alert rules**: requests and errors, versions written, reading what is out of date, whole-tree runs, the model's answer time, the graph and the embedder.
- **Artifacts 0.1.8** reports to your own collector over OpenTelemetry (nothing while `OTEL_EXPORTER_OTLP_ENDPOINT` is empty, and never a document's text). An app or a space works in it like a colleague, and opens a private document once its owner names it. A document lists the documents closest to it in meaning. The open `igni-artifacts-client` and `@ignite-ember/artifacts-client` packages call it from code. Its embedder image clears CVE-2025-47273, CVE-2026-24049 and CVE-2026-23949.

## igni server 0.16.3: cloud workspaces run igni-core 1.0.29

**0.16.3 has nothing to migrate and changes nothing in igni server itself.** The offline bundle carries Fleet 0.1.21, whose guest image runs igni-core 1.0.29; Artifacts stays 0.1.7, CodeIndex 0.1.2 and the chart 0.7.0. Install Fleet 0.1.21 as any Fleet release (the gateway before the node agents); each producer's writable layer is rebuilt over the new image at its next start.

- **igni-core 1.0.29 in every cloud workspace.** An extension can ask the model in use for text; a plugin's agent needs a git worktree only when it can change files; reading another process's environment, or a secret file through an input redirect, is a secret read.

## igni server 0.16.2: the modules' licence counts, and their sites in React

**0.16.2 has nothing to migrate and changes nothing in igni server itself.** The offline bundle carries Artifacts 0.1.7 and CodeIndex 0.1.2, and the `igni-decisions` image installs igni-core 1.0.29; Fleet stays 0.1.20 and the chart 0.7.0.

- **The modules' licence counts reach igni server.** Artifacts and CodeIndex report their count against the licence band, and CodeIndex reads the licence clock, as the registered service with a token for an organisation it serves. Before, both calls were refused. Enforcing the licence was never affected.
- **Each module's own site is a React app in the portal's design**, on its own hostname, loading nothing from elsewhere. Artifacts' graph setting is now **Document storage**.
- **CodeIndex no longer reads `IGNI_CLIENT_ID`**: remove it if you set it.
- **Artifacts gives each project its own tree and its site Projects pages**, and opens large projects fast. Its migrate step applies a tenant migration that gives each existing folder its project.

## igni server 0.16.1: Auto runs unattended, and the package cache

**0.16.1 has nothing to migrate; the cloud live view gains each node's package cache.** The offline bundle carries Fleet 0.1.20, whose guest image runs igni-core 1.0.28, and the `igni-decisions` image installs igni-core 1.0.28; the chart stays 0.7.0. Upgrade Fleet first, as its changelog says (the gateway before the node agents, `--check` a node with `[offload]` first, switch a node only after the new base's layers are built), then igni server.

- **Auto runs unattended** (igni-core 1.0.28). An app's VM whose group's policy is Auto starts in Auto; with no client connected, a call the Bypass guard stops and an agent's pause are refused at once instead of waiting for nobody; a session keeps the stricter of the mode chosen for it and its VM's policy; leaving plan mode returns to the mode before it; reads run in Auto.
- **What each node's package cache holds, on the Usage tab** (super admin): whether it is on and answering, what it holds against its limits, how many requests it served itself and its last error. It needs Fleet 0.1.20 on the node.
- **Fleet 0.1.20**: a workspace starts on its previous image while its new layer has never been built; `layers prebuild` builds only what is still bound, newest first; a pull-through package cache in the deployment's own object store; a layer build with no room above the free-space floor is refused before it starts; a node erasing a large space keeps beating; a wake backs off from a node that does not answer; a drain ends while a removed producer's files wait for their erasure; a workspace is never given an empty volume in place of its own; a running limit holds while a paused VM resumes; a workspace whose guest answers late after a resume is not left frozen; a workspace restored on a cold host answers in seconds; a node never offers a layer it refuses.

- **A signed group pack that lands after a session started reaches it.** A session's permission mode was written once, when it started, so a pack that landed a moment later — the normal case for a client that connects as soon as its VM is running — never reached it: the session kept asking for every tool call, and so did every workflow run started inside it. A pack that lands now moves a session that already exists to the pack's mode, and the group in effect is re-checked before every agentic step. A pack that is missing or does not verify is still no policy, and the session asks.
- **Agno stays quiet until the last database migration in flight has finished**, so its narration cannot interrupt the backend's ready line on stdout.
- **A password too long to hash is refused with a sentence.** bcrypt hashes at most 72 bytes, and a longer one made sign-up, reset and change answer 500 and sign-in answer 401, so the person was told nothing and could not sign in. Every route that takes a password now answers 422 with "Password is too long: use at most 72 characters (fewer with accented letters or emoji).", and the portal says the same before it sends anything. Nothing stored changes: a password at the limit still signs in.

## Where the release notes live

igni server keeps its release notes in `CHANGELOG.md` in the `ignite-ember/igni-server` repository, in Keep a Changelog format, newest first.

## Where to go next

- **[Self-hosting the igni server](/docs/server/self-hosting-the-server)** — deploying the API, portal and migrations.
- **[Offline updates](/docs/server/offline-updates)** — carrying a release into a network with no route out.
- **[Connecting your GPUs: inference backends](/docs/server/inference-backends)** — routing chat over the nodes and cloud providers you own.
