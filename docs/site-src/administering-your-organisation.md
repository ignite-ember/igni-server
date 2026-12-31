The portal is the administrative side of a self-hosted igni deployment. It is where you admit developers, decide how they authenticate, ship them a standard set of agents and skills, and take access away again. Everything described here is an HTTP API under `/v1/portal` that the portal front end drives, so the same work can be scripted; the routes are given so you can.

## Your own account, first

There is no seeded administrator. Nothing in the chart or the compose stack creates one — so the first thing to do after the server comes up is sign yourself up at the portal.

**The first account a deployment creates is its super admin** — the bootstrap account, and the only one that may use any company address. A super admin owns the install: creates organisations, makes other super admins, and changes settings that belong to the whole deployment. Nobody else can create an organisation.

So, as that first account: create your company's organisation under **Server › Organisations** — **Create organisation** opens a page of its own (`/organisations/new`) with its name and its email domains, one row each (`acme.com`, `acme.co.uk`). The new organisation's own page (`/organisations/{id}`) is where its name is changed and, for a super admin, domains are added and removed later. Then either move this account onto your address at the company — the portal sends a code to it, and the old address is gone — or make a colleague on the domain a super admin and delete this account.

**With no mail relay, the sign-in code goes to the log, not to you.** `EMAIL_ENABLED` is false by default, so look for the `EMAIL DISABLED` marker:

```bash
kubectl -n igni logs deploy/igni-api | grep 'EMAIL DISABLED'
```

`SUPER_ADMIN_PASSWORD_HASH` is break-glass — a bcrypt hash you set, presented as `X-Super-Admin-Key`. It reaches the deployment-wide settings under `/v1/portal` when nobody can sign in, typically because the identity provider is the thing that needs fixing: the registered clients (`/v1/portal/clients`, with their approve, revoke and held-update routes) and the extension priority order (`/v1/portal/extension-priority`). It does not reach the super-admin list (`/v1/portal/super-admins`) or the organisation list (`/v1/portal/deployment/organizations`); those need a signed-in super admin, as do the deployment notices (`/v1/portal/deployment/notices`). It makes nobody a super admin, and it is not required for normal operation.

## Accounts, organisations and roles

An account is a row in `users`, keyed on a unique email address, with an `auth_provider` column recording how it was created (`email` by default, or `google`, `oidc`, `scim`). An organisation is a row in `organizations` with a unique slug. The two are joined by `org_memberships`, which carries the only two things that decide what somebody may do:

| Column | Values | Meaning |
|---|---|---|
| `role` | `admin`, `member` | Admin of **this** organisation. |
| `status` | `active`, `invited`, `deactivated` | `invited` becomes `active` when the person signs up with the invited address. |

The one deployment-wide role is on the account itself: `users.is_super_admin`. Super admins are managed under **Server › Super admins** in the portal (`/v1/portal/super-admins`; **Add super admin** is a page, `/super-admins/add`, that confirms before it hands over the server); a person must have an account before they can be made one, and the last super admin cannot be removed — not even by themselves, and not by deleting their account.

**A person belongs to the organisation that owns their address's domain, and to no other.** An organisation owns one or more email domains, and no two organisations share one. Signing up — with a password, through SSO or a social provider, or provisioned by your directory over SCIM — is only possible for an address on a claimed domain, and the account joins that organisation as it is made: claiming a pending invitation, so the role an admin chose stands, or as a `member`, or as `admin` when the organisation has none yet. An address on no organisation's domain is refused. Invitations still pre-assign a role, and only for addresses on the organisation's domains.

Super admins add domains to an organisation at any time; a domain somebody's address is on cannot be removed. Apps — a PR reviewer and the like — are a different kind of identity, not accounts.

**Services are approved here too.** The documents service (DocChain), CodeIndex and any later service are deployed with this server's URL and their own, and register themselves on first start. Each appears under **Server › All extensions** in the portal (`/services`), under *Waiting for this server's approval*, with the thumbprint of its key — compare it with the one the service logged — and the extension it would put on people's machines: its pages, commands, settings, permissions, what it changes in igni's prompts, the agents of igni's it stands in for, and its plugin's own agents and skills. Two extensions that want the same thing — a prompt section, a command, an agent — collide, and the one higher in the priority order you keep on that page has it, on every machine; the page lists each collision with who has it and who loses it, and nothing is held back. To change who has something, reorder the priority. Approving it makes the service **available** on this server — the super admin's decision, with the thumbprint check, held updates and revocation for the whole server — and every organisation is then offered it; the super admin does not choose organisations. Each organisation's admin then enables it for their organisation (see *Which extensions your organisation allows* below); only there can it get tokens, read people from the directory and send notifications, and only there is its extension offered. Each card says how many organisations enabled it (*Enabled in N organisations*), and the extension's page lists them, each with a **Disable** that asks first and turns it off in that organisation alone, as that organisation's own decision (audited with the super admin as the actor; its admins can enable it again). **Revoke for the whole server** stops all of that in every organisation at once.

Fleet's gateway and node agents are not extensions: they serve every organisation and are offered to none, so they register as platform clients and are approved on their own page, **Server › Platform** (`/platform`), the same way. See [Cloud workspaces](/docs/server/cloud-workspaces).

**An approved service's update that asks for more waits for you.** Approval covers the version you read. When an approved service uploads a version that asks for more — a host it may reach, a path or wider access to people's projects, a secret, a tool or a riskier one, a host capability, a hook, a prompt override or section, a command, a page, an agent or a skill — igni holds it, and machines keep receiving the version you approved. The service gets an **Update asks for more** badge on **All extensions**, and its own page shows the held version with everything it adds listed, and **Approve** and **Reject**. Approving makes it the version every machine receives; rejecting discards it, and the service stays on the approved version until it uploads another. A newer upload replaces a held one. A version that asks for the same or less goes live without asking. The same decisions are in the API, with a super admin's token, and each is recorded in the audit trail with what was added:

```bash
curl https://igni.example.com/v1/portal/held-updates -H "Authorization: Bearer $TOKEN"
curl -X POST https://igni.example.com/v1/portal/clients/$CLIENT_ID/held-update/approve -H "Authorization: Bearer $TOKEN"
curl -X POST https://igni.example.com/v1/portal/clients/$CLIENT_ID/held-update/reject -H "Authorization: Bearer $TOKEN"
```

**A service's own settings are on its own site, not here.** Each service serves its screens on its own hostname, and its name on **All extensions** links there; a super admin signs in to it through igni, choosing an organisation as for any other sign-in. Where DocChain keeps each organisation's documents (its Neo4j graph) is set there, under **Document storage** in the Server section — the Organisations page only links to it.

The portal selects the active organisation with an `X-Org-Id` header (a CLI token's baked-in `org` claim wins over it). The caller must be an active member of whatever is requested, or the request is 403, and `require_admin` then tests the role **in that organisation**. Slugs are 3–32 characters, lowercase alphanumeric and hyphens, no hyphen at either end; omit one and it is derived from the display name, falling back to `org-<12 hex>` for a name that yields nothing valid.

## Your organisation's own models

**Models & limits** in the portal says whether the AI your team uses is answering, and lists your organisation's own model connections — a GPU server or a cloud model service, each signing in with your organisation's own key or credential. Every connection added in the portal belongs to one organisation and lives in that organisation's own database; nothing is shared, so the same provider account used by two organisations is two connections. An organisation admin adds one with **Add connection**, and tests, edits, drains and removes it there. Nobody outside your organisation sees your connections or uses them, and you never see another organisation's. A new organisation has no connections until its admins add some.

Your requests can also go to the backends the server's operator defines outside the portal — a static file, or nodes that register themselves — which every organisation uses and nobody changes from the portal. When one of your own connections serves the model a request asks for, it is used first; the operator's backends take over only when none of yours serves it or can take it. A group's model can be any model either serves, one only an Anthropic-API connection serves included, and igni's model list shows the same.

A connection's page has two tabs. **Models** shows every model found on its server (for a cloud service, the models given when it was added), Enabled and Disabled: a card per model with its switch and its values at a glance, "(default)" where it takes the connection's. A card opens the model's own page (**Models & limits › a connection › a model**), where its image input, maximum output and requests at a time each save as they are edited, an empty field takes the connection's value and says what that is, and its **Usage budget** is set (see *Usage budgets* below). **Refresh models** asks an own server for its list again (a cloud service's models are not listed). **Connection** holds the server address and its access, the defaults for its models (requests at a time, image input, **Max output tokens**), serving, and removal. A model switched off is neither routed to nor listed on that connection.

Your own connections sign in with credentials you give. A method that would sign as the server itself (its managed identity, a role or service account it can assume) is refused for an organisation admin's connection, and so is an address on the server itself or its cloud metadata service; only a super admin's connection may use either. The details are in [Inference backends](/docs/server/inference-backends).

A connection's **Max output tokens** is the longest reply a request may ask of it; left blank, each model takes what its server's model listing reported, else the provider's own maximum (each model's page says which), and a request asking for more than a number you set is held to it ([Output length](/docs/server/inference-backends#output-length)). No model name decides a limit: a cloud's models are not listed, so set one on a connection to Anthropic's Messages API, or igni sends 8,192.

A super admin sees every organisation's connections, and the operator's backends, read-only under **Server › All models & limits** (`GET /v1/portal/inference/overview`). From there they open any organisation's connection and change it as that organisation's admins would, or add one to an organisation with **Add connection to** *that organisation*.

## What an ordinary member can see

The portal is not an admin console with a few member pages; it is largely open to any active member, with `require_admin` on specific routes. Worth knowing before you decide whether to give developers portal logins.

| Open to any active member | Admin only |
|---|---|
| Home, and their own usage | **Activity & compliance** — the audit trail, who has access, data requests, retention |
| Listing groups | Creating or editing a group, its entries, its membership, its extensions and secrets |
| **Models & limits**: whether the team's models are answering | The organisation's connections, each model's settings and usage budgets |
| **Cloud workspaces** › Commands and Background access, for their own workspace | Cloud workspaces' Usage, Profiles, Assignments and Limits; **Apps**; **Extensions** |
| **Your account**: their profile, API keys and own secrets | **Team**: the member list, adding people, roles, deactivating, a member's secrets |

Hiding a sidebar entry is cosmetic. Every route is registered unconditionally and typing the URL reaches it; `require_admin` on the server is the only real gate.


## Sign-in methods

`GET /v1/auth/methods` is unauthenticated and tells the sign-in page what this deployment actually offers. It is the quickest check that your configuration took effect. The response carries three things — `password`, `oauth_providers` and `sso`; the one-time code rides with the password method rather than being reported separately.

| Method | Configured by | Default | Notes |
|---|---|---|---|
| Email + password | always on | — | 8+ chars with upper, lower, digit and a symbol, and at most 72 bytes (fewer characters with accented letters or emoji); a longer one is refused with `422` and a sentence saying so. No setting disables it. |
| Email one-time code | always on | — | 6 digits, 10-minute life, dead after 5 wrong attempts. Sign-up always requires one; `EMAIL_ENABLED` and `SMTP_HOST` decide only whether the code is emailed or written to the log. |
| SSO (OIDC) | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | all empty | All three or none. `OIDC_DISPLAY_NAME` (default `SSO`) is the button label. |
| Social | `OAUTH_PROVIDERS` + that provider's credentials | `["google"]` | Must be listed **and** credentialed to appear. |
| SAML | — | — | Not available yet; it is the next sign-in method planned. Use OIDC, which every major identity provider also speaks. |

SSO is the one an air-gapped deployment can reach, since it talks to whatever you run — Keycloak, Okta, Entra, Auth0, Authentik. `OAUTH_PROVIDERS` is a JSON array; `OAUTH_PROVIDERS=google` is a startup crash, not a one-element list. Two limits worth knowing before you roll SSO out:

- A non-HTTPS `OIDC_ISSUER` is **fatal at startup** outside development. The signing keys for every login arrive over that connection.
- There is no group-to-role mapping. A first SSO login creates an ordinary member; an admin promotes them. Claims describing groups vary between providers and mapping them wrong grants rather than denies.
- `OIDC_LINK_BY_EMAIL` is `false`. With it off, a login whose ID token asserts no *verified* address is refused 403 rather than matched to an existing account.

By default, addresses at large consumer mail providers (`gmail.com`, `outlook.com`, `icloud.com`, …) are refused at sign-up — `domain` sharing visibility means "my colleagues", and that is only meaningful while an address domain names an employer. Set `BLOCK_PUBLIC_MAIL_DOMAINS=false` to turn it off. Existing accounts are never affected.

### Inviting somebody

```bash
curl -X POST https://igni.example.com/v1/portal/team/invite \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Org-Id: $ORG_ID" \
  -H 'Content-Type: application/json' \
  -d '{"email": "dev@example.com", "role": "member"}'
```

In the portal this is **Team › Add people** (`/team/add`) with **Email an invite**: one row per person, each with a role, so several are invited at once. The response always carries `invite_url` and `emailed`. The URL is `<PORTAL_BASE_URL>/signup?email=<address>` — no token, no expiry, because the invitation is claimed by signing up with that address — so a deployment with no mail relay invites people perfectly well; the admin just passes the link on. Email is off by default (`EMAIL_ENABLED=false`, empty `SMTP_HOST`). When it is off, verification codes go to the server log behind the grep-able marker `EMAIL DISABLED` and never into an HTTP response.

**Invite before they sign up.** The duplicate check is scoped to the organisation, so inviting an address that already has an account elsewhere succeeds and writes a pending invitation that can never be claimed: the claim runs at sign-up, and that person has already signed up. Add them with a membership instead.

An invited row cannot be flipped to active by an admin. `PATCH /team/{id}/status` accepts only `active` ↔ `deactivated`; the claim happens at sign-up.

### Creating an account for somebody

When a person cannot receive a sign-up code, create the account yourself — **Team › Add people** with **Set a temporary password**, one row per person with an address, a display name and a role, or:

```bash
curl -X POST https://igni.example.com/v1/portal/team/accounts \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Org-Id: $ORG_ID" \
  -H 'Content-Type: application/json' \
  -d '{"email": "dev@example.com", "full_name": "Dev Person", "role": "member"}'
```

The address must be on one of your organisation's domains, as for an invite; an address that already has an account is refused with `409`, and a pending invitation for it becomes the account with the role you chose. The response carries `temporary_password` once — igni keeps only its hash, so copy it then and pass it on. Back on Team, the portal shows each temporary password, and each invite link no email carried, once, and never again after you leave the page; anyone the server refused stays on the Add people page with the reason beside their address. **Reset password** in a member's menu (`POST /v1/portal/team/{id}/reset-password`) issues a new temporary password the same way and signs them out of every device; it is refused with `409` for accounts that sign in through SSO or Google.

Until the person chooses their own password, signing in works but every route except `POST /v1/change-password` answers `403` with `{"detail": {"code": "password_change_required", ...}}` — the CLI token the desktop app asks for included. The portal shows them **Choose your password** first and then carries on, into the desktop app's sign-in if that is where they came from. Until they do, the Team page shows them as **Password not set**, and `GET /v1/portal/team` returns `must_change_password: true` for them. Choosing one signs out every other session, so nobody else who saw the temporary password keeps a way in.

### Provisioning from a directory

SCIM 2.0 Users is served at `/scim/v2` — outside `/v1`, because the path is fixed by the standard. Every route answers **503 until `SCIM_TOKEN` is set**, so a deployment that has not configured provisioning is not running an unauthenticated one. Point Okta or Entra at `https://your-igni/scim/v2` with that token as a bearer credential. Three things it deliberately does not do: Groups are not implemented at all — there is no `/Groups` route, and `ServiceProviderConfig` advertises only patch, filtering (`maxResults` 200) and bearer-token auth, with bulk, sort, etag and changePassword unsupported; the only filter accepted is `userName eq "..."`, and an unfiltered list returns empty rather than your staff directory; `DELETE /Users/{id}` deactivates and never deletes, because a provider's choice of verb should not decide whether a departed colleague's documents survive. A provisioned account is given a random, discarded password, so nobody is ever handed a working one — but that alone does not close off local sign-in: an emailed one-time code signs in any account with an address, and the reset-password pair sets a usable password for whoever holds that address. What actually withdraws access is deactivation, which is what `active: false` and `DELETE /Users/{id}` set.

## Group policy

A group is how an organisation ships working material to its people. Each person belongs to **exactly one** group (a unique constraint on `user_id` enforces it) — the Default group until an admin puts them in another — and each group holds entries:

| Kind | Format | Kind | Format |
|---|---|---|---|
| `agents` | markdown | `tools` | python |
| `skills` | markdown | `hooks` | json |
| `commands` | markdown | `mcps` | json |
| `rules` | markdown | `plugins` | yaml |
| `output-styles` | markdown | `scripts` | shell |
| `workflows` | javascript | `settings` | json |

The format is not a choice — igni's loaders honour exactly one per kind. **Four of these ship executable code**: a workflow is JavaScript run in Node, a tool is Python imported into the session's own process, a hook is a command run on tool use, and a script is a shell file a hook invokes. Whoever can edit a group can run code on every machine in it. (LSP servers, monitors and knowledge are deliberately not group kinds.)

Every organisation gets one group flagged `is_default`, seeded lazily with what igni ships: the main agent, 11 agents, 5 skills, 2 shell scripts and the 2 hooks (`pre-pr-review`, `post-commit-todo`) — 21 entries. It is **read-only**: editing it answers 409 telling you to copy it. Copying is the intended workflow — **Copy group** from any group's actions menu, or Default's copy button, opens a page of its own (`/groups/{id}/copy`; `POST /v1/portal/groups/{id}/copy` with a `name`) and makes a new group holding its entries, its extensions and its settings (its default model, branding, where igni runs and its cloud workspace profile), with nobody in it and none of its secrets, then opens the copy; `POST /v1/portal/groups` also takes `template_group_id`. So "the standard set, minus the coding agents" is two steps.

```bash
curl -X POST https://igni.example.com/v1/portal/groups \
  -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG_ID" \
  -H 'Content-Type: application/json' \
  -d '{"name": "Platform", "template_group_id": "<default-group-id>",
       "default_model": "platform-review-lora"}'
```

A group's `default_model` — usually a LoRA adapter — and an agent entry's own `model` are checked against the nodes on write, on either wire — a model only an Anthropic-API connection serves is a valid default, since igni reaches it on `/v1/messages` by name: a name no node serves is a **409 listing what is served**, rather than a failure that lands on whoever uses the group later. Which model a turn uses: an agent entry's own `model`, for that agent; otherwise the session's default — the model the person set (`models.default`, or their last `/model` choice while it is still served), else the model the group's main agent names (igni-core 1.0.16 and later), else the first model igni server lists. The group's `default_model` is applied by igni server: a chat request that names no model is sent to it, and an app in the group, and its spaces, get it listed first, so their igni takes it as its default. A group may also carry a `theme` (hex `accent`, `danger`, `success`, a `brand_name` up to 40 characters, and a `brand_mark` as a base64 `data:` URI under 64 KB — not a URL, because the desktop client's CSP allows `img-src` from `data:` only). The portal's **Branding** section for it is hidden for now; the API still takes the theme and the pack still carries it.

Entry content is capped at 256 KB and the entry name must be a plain filename (letters, digits, dot, underscore, hyphen) — the client turns it into a path on every developer's machine.

**An agent file igni would not load is refused when it is saved**, with a `422` saying why, rather than saved and then failing in every session of the group: missing or unparseable front matter (or front matter that is not a mapping), a missing `name` or `description`, an `mcp_servers` that is neither a list of names nor `none`, and section markers igni's loader refuses (a `{{PERSISTING}}` inside a section, for one). The main agent is held to the marker rules only, since igni reads only its body.

A group's page has the tabs **General** (its name, where igni runs, unchecked mode, approvals, its default model and its cloud workspace profile), **People**, **Configuration** (its entries), **Extensions** and, for the organisation's admins, **Secrets** (see *Named secrets* below).

Members pick changes up by polling `GET /v1/portal/me/group/pack`, which is ETag-revalidated: an unchanged pack costs a 304 with no body. The client re-asks when its cache is over **300 seconds** old, forces a conditional request at session start and at sign-in, and fetches at once when igni server's notification stream sends a `policy` event — the person moved to another group or out of one, their group deleted, its mode changed (igni-core 1.0.14 and later). A pack that failed to load is asked for again on the next look. It materialises entries under `~/.igni/group-policy/<kind>/` — agents as `<name>.md`, skills as `<name>/SKILL.md`, workflows `.mjs`, tools `.py`, scripts `.sh` (executable), MCPs `.json`. A hook reaches a script its own group ships through the `{group_scripts}` placeholder, which the client expands to wherever it put them. Disabled entries are omitted from the pack entirely.

### Unchecked mode

igni's `unchecked` mode runs every tool call with **no check at all**. Turning it on for a group removes, for
anybody in it who switches igni into the mode: every approval prompt, the Bypass guard, the protected paths, the
blocked commands, the confirmation list (`git push`, `terraform apply`, …) and every deny and ask rule. The calls
are still written to igni's audit log, with the mode named.

It is **off for every group** until an org admin turns it on — **Allow unchecked mode** on the group's **General**
tab, saved as it flips; the Default group takes it too. A change is audited with what it was, and the group's people
pick it up at once. The signed pack carries `allow_unchecked: true` while it is on; igni refuses the mode without a
verified pack that says so, and a group copied from one that allows it starts with it off. The person still has to
switch the mode on in igni themselves, each session; it is never where a session starts, and a scheduled task or an
app's workflow cannot choose it.

```bash
curl -X PATCH https://igni.example.com/v1/portal/groups/$GROUP_ID \
  -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG_ID" \
  -H 'Content-Type: application/json' -d '{"allow_unchecked": true}'
```

### Approvals

A group's approval settings say how serious each request an agent makes to act is, where it is recorded, who decides
it, and from which tier the decision has to be signed on a phone. Org admins set them in the **Approvals** section of
the group's **General** tab; the Default group takes them too:

- **Tiers**: ordered rules, each a permission category (`shell_execute`, `git_destructive`, …) or a tool such as
  `Bash(rm *)`, with a tier from 0 to 3. The first rule a request matches gives its tier; no match is tier 1. A tier
  only labels a request: igni's rules still decide what is asked.
- **DocChain project**: requests are published there, so they can be decided from a phone.
- **Who decides**: people in the organisation. A person cannot decide their own requests, so name somebody else for
  each person whose requests go to DocChain. Somebody who leaves the organisation stops being asked.
- **Signed on a phone**: from this tier up, a decision has to be signed on the approver's phone.

They reach each person in the group in their signed pack as `approvals`, at igni's next check, and a change is audited
with the settings before and after. `docs/group-approvals.md` has the details.

```bash
curl -X PUT https://igni.example.com/v1/portal/groups/$GROUP_ID/approvals \
  -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG_ID" -H 'Content-Type: application/json' \
  -d '{"tiers": [{"match": "git_destructive", "tier": 3}], "require_signed_from_tier": 2,
       "docchain_project": "'$PROJECT_ID'", "approvers": ["'$APPROVER_ID'"]}'
```

### Switching a capability off for everyone

CodeIndex and DocChain reach people as extensions, so switching one off for a group is switching its extension off on the group's **Extensions** tab (see *Which extensions a group gets* below). Its tools, pages, commands, agents and prompt changes leave the group's machines at their next sync. This is the supported way to say "we don't use that here" — more reliable than asking people not to, and it survives a new laptop.

What matters is that **the agent is told, not just blocked.** igni assembles a different system prompt depending on what is installed. With no document store, the archivist does not exist, and the main prompt says there is nowhere to file project knowledge this session: the agent must not offer to record things, and must not quietly put a codebase convention into the user's personal memory instead. So a developer in that group gets an assistant that says "worth writing down somewhere — there's no document store here, so this will be lost", rather than one that promises to record something and silently doesn't.

The same holds for CodeIndex: without it, the prompt has no guidance to hand code questions to `data-architect`, which does not exist either, and the agent searches with the shell.

Two consequences worth planning around:

- **It is a group-wide decision, not a per-person one.** A member cannot install locally what the group does not have: igni installs only the extensions their group has switched on. That is the point, but it means "one team wants documents, another doesn't" is two groups, not one group plus local overrides.
- **Switching it back on is not retroactive.** Nothing was recorded while it was off. If people were working in the gap, what they learned is in their commit messages and PRs, not in the store.

### The main agent

Every group holds the main agent — igni itself, the agent every session talks to — as one of its agents: an `agents` entry named `igni` marked `is_main`, listed first on the group's agents as **igni (main)**. A new group starts with what igni ships (its prompt, with no model of its own and every agent of the group to call); groups that existed before 0.12.3 got the same on upgrade. Edit it like any other agent: its prompt, the model it runs against by default, and the **specialists** it may call (`agents` on `PATCH /v1/portal/groups/{id}/entries/{entry_id}`: a list of agent names, or `null` for all of the group's). **Reset to default** (`POST /v1/portal/groups/{id}/entries/{entry_id}/reset`) puts back what igni ships. It cannot be deleted (409); turning it off sends igni's own main agent instead. The pack carries it as an agent entry with `is_main: true` and its `agents`, and igni uses its body in place of the main prompt, filling the same placeholders (`{{AGENT_CATALOG}}` and the rest). Extensions' prompt changes still apply on top of it.

### Replacing an agent that igni ships

An `agents` entry whose name matches one of the built-ins replaces it for the group — `architect.md`, `reviewer.md`, and so on. The client materialises yours under `~/.igni/group-policy/agents/` and the loader prefers it, so you can change an agent's instructions, its tool grants, or the model it runs against without forking anything.

One rule the loader enforces regardless of what your markdown says: an agent only receives tools the session actually has, and no agent is handed a toolkit because of its name. An extension's tools reach agents over MCP, as its manifest allows, so naming your agent `archivist` does not hand it the document tools.

**Moving people.** Everybody is always in exactly one group. `POST /groups/{id}/members` with a `user_id` puts that person in this group and takes them out of the one they were in, in a single statement — it is the only way in, and doing it twice changes nothing. Removing someone from a group (`DELETE /groups/{id}/members/{user_id}`) puts them back in Default; nobody is removed from Default itself (409) — move them instead. Deleting a group puts its people back in Default. In the portal, the group's **Move someone here** opens a page of its own (`/groups/{id}/people/add`) listing everyone active with the group each is in now; moving still asks first, and a refused move says why.

Listing groups is open to any org member; everything else — create, inspect, edit, entries, membership — is admin-only.

### Which extensions your organisation allows

A service the super admin approved is offered to every organisation, and acts in none until its admin approves it; the super admin does not choose organisations. The organisation's **Extensions** page (`/extensions`) — for the organisation picked in the top-left switcher, to its admin and to a super admin acting in it alike — lists every offered extension, filtered All / Enabled / Not enabled, *New* until you decide, with **Enable** and **Disable** for this organisation (the API's `approve` and `revoke`), and the home page tells you when one arrives; an extension's page (`/extensions/{client_id}`) says what it is and what enabling it allows. It shows nothing of the server or of other organisations. A super admin can decide for any organisation, and can also disable an extension for one organisation from **Server › All extensions**. Approving lets the service get tokens for your organisation, read your member directory, notify your people and sign them in to its own pages, and lets your groups and apps switch its extension on. Revoking stops all of that at once — tokens it already holds for your organisation are refused on their next use — while what it already holds of your organisation's data still receives erasure requests. Each decision is in your audit trail.

A new organisation starts with nothing approved, and the portal asks its admin to look. On an upgrade, every service already approved on the server stays approved for every organisation that existed then.

```bash
curl -X POST https://igni.example.com/v1/portal/orgs/$ORG_ID/extensions/$CLIENT_ID/approve \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

### Which extensions a group gets

An extension — CodeIndex, DocChain, anything a service ships — reaches a machine only from its service, after a super admin approves that service and your organisation enables it. Enabling it for the organisation is trust; it gives the extension to nobody. **An org admin switches each enabled extension on per group**, on the group's **Extensions** tab, and it is off until they do. People in the group get the ones switched on there, and only those: igni server neither lists nor serves another extension to them, and their igni installs and offers nothing else.

The Default group can have extensions too — it is read-only as the copy of what igni ships, but this is not part of that copy, and most people are in it. Switching an extension off removes it from the group's machines at their next sync. An extension your organisation enabled whose service has not yet sent its extension to the server is named on the tab as still to arrive.

```bash
curl -X PUT https://igni.example.com/v1/portal/groups/$GROUP_ID/extensions/igni.codeindex \
  -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG_ID" \
  -H 'Content-Type: application/json' -d '{"enabled": true}'
```

## Apps, VM profiles and commands: the cloud

In the cloud — the paid [Fleet](/docs/fleet) module — every **producer** runs in a microVM of its own. There are two kinds of producer: the people of your organisation, each in exactly one group, and **apps** — a review bot, an integration — which act only as themselves, on their own settings or, once an admin puts one in a group, on that group's. The full contract is `docs/service-identity.md` §11–§15 in the server repository.

### Registering an app

**Apps** in the sidebar (org admins), **Register app** (a page of its own, `/apps/new`). An app generates its own key pair and prints the public half as a JWK; you register it with a name, an owner — a member answerable for it — and that public key. Nothing secret is typed into the portal, and a private key is refused. The app is approved by that act, in your organisation only, and registering opens its page on its **Extensions** tab. Its **client id** is what it signs its token requests with (`client_credentials` with `private_key_jwt`, the mechanism services use); its tokens say `kind: app` and carry no group.

An app never acts for a person. Its page has tabs, kept in `?tab=`: **General** (at a glance its group, its cloud workspace profile, how many extensions are switched on and any legal hold, each linking to where it is changed; then its **Group** and **Legal hold**), **Cloud** (its workspace profile and its background access, below), **Extensions**, **Identity** (its client ID, key thumbprint, and **Replace keys** — the old key stops getting tokens at once) and, for the organisation's admins, **Secrets**. **Discard app** is in the page's actions menu.

**An app in a group, or on its own.** An app in no group has its own settings: on its Extensions tab you switch extensions on **for that app**, off until you do, and on its Cloud tab you give it a VM profile. Put it in one of the organisation's groups (**Group** on its General tab, `PATCH /v1/portal/apps/{app_id}` `{"group_id"}`) and it gets exactly what a person in that group gets, in place of its own: the group's signed pack, its extensions, its VM profile and its default model, shown read-only on the app's tabs with a link to the group. Its own settings are kept and apply again once it is taken out, or once the group is deleted. A group that runs igni only on people's computers cannot take an app, and an app already in a group that switches to that mode is inactive until the group allows the cloud again. Its token still names no group.

**Discarding** an app removes it at once: its place under the Fleet licence is free straight away, and its VM is erased in the background — unless a hold stands. You can start a fresh app with the same name, key and settings in the same step; the fresh app keeps the old one's secrets, while its spaces do not carry over and their secrets are deleted with them. **Activity & compliance › Retention** shows each discarded app and former member as scheduled, held, deleting or deleted, places a legal hold (**Hold**, a page that asks why, `/compliance/retention/hold/{person|app}/{id}`), and offers **Delete now** for a former member's VM instead of waiting for the retention period. See [Fleet](/docs/fleet).

```bash
curl -X POST https://igni.example.com/v1/portal/apps \
  -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG_ID" \
  -H 'Content-Type: application/json' \
  -d '{"name": "Review bot", "owner_user_id": "<member>", "jwks": {"keys": [<public JWK>]}}'
```

### VM profiles

**Cloud workspaces › Profiles** (org admins). A profile is what a producer's microVM gets: its normal memory and the most it may have, vCPUs, how long it stays awake idle before it is paused (or never), optionally the memory a VM is expected to use (for placing it), for apps how many days unwoken before their VM is erased (never, by default; a person's VM is never erased this way), and the packages — apt, pip, npm, and an optional setup script run as root — built into the profile's read-only layer. npm packages are installed when the layer is built, by an npm that exists only during the build and runs on the base image's own Node.js, so a VM gets the packages and their commands but no npm (Fleet 0.1.13 and later; this release bundles 0.2.1. With Fleet 0.1.11 and 0.1.12 a profile with npm packages does not build). A package that would add a command the base already has (`jq`, `node`, …) is refused by name, with the reason on the profile's last build. Each profile has a page of its own (`/cloud-workspaces/profiles/{id}`, and `/new`) with the tabs **General** (name and size), **Behaviour**, **Packages** (with its last build and the build's log), **Privileged changes** and **Secrets**; one form stays behind the settings tabs, so **Save** covers them all and a problem found on save opens the tab it is on.

**Docker in app workspaces.** Docker is root inside a workspace, so a command that can use it can reach igni there. A person's own workspace always runs it; an app's and its users' workspaces run it only when their profile's **Behaviour** tab has **Docker in app workspaces** ticked, which shows a warning and is recorded in the audit trail. It takes effect at the workspace's next start or wake (Fleet 0.2.1 or later; this release bundles it). A profile whose setup script set Docker up before this release keeps it on.

**Terminal and Files.** Two switches on a profile's **Behaviour** tab say what the people using a workspace may do in it; the agent works the same either way. **Terminal** lets them open a terminal and run their own commands. **Files** lets them browse and open the workspace's files. With it off they can't read a file's contents there, but file and folder names still show when they mention a file with @. A new profile starts with the terminal off and files on. An app's users get a terminal only from a profile given to the app itself, never from the organisation's default or from a group's profile, and giving one asks you to confirm. A change applies in running workspaces within five minutes, and switching the terminal off closes the terminals that are open. The group and app pages say what their people or users have. It needs igni 1.0.31 or later in the workspace; an older one ignores both switches.

**Who gets which profile.** A person gets their group's profile, and so does an app in a group, in place of its own; only an app in no group has its own. A group's profile is set on the group's **General** tab, in its **Cloud workspace** section (an admin's to change, on the Default group too; it asks before giving internet access, and it shows wherever it reaches anyone — a group whose people run igni only on their computers shows it only when it has apps); a group-less app's on its **Cloud** tab. **Cloud workspaces › Assignments** (`?tab=assignments`) is the read-only overview: it lists each group with its people and each app, every profile chip linking to the one place that profile is changed. Anything without one gets the organisation's **default** ("Standard": 1 GiB normally and up to 4 GiB, 1 vCPU, paused after 10 s idle), which you can edit but not delete. Deleting a profile puts its groups and apps back on the default, and deletes its secrets; copying a group copies its profile.

A VM runs with its normal memory; while it needs more — a native build, say — it is given more, up to the most, if its node has room, and it goes back to normal once the need is over and before it is paused. Memory above the normal size costs nothing until a VM uses it. A new idle time or normal memory applies at once; a new most memory or CPU count at the producer's next cold boot. Changed packages rebuild the profile's layer, picked up at each VM's next cold boot.

**Paused, then on disk.** A workspace idle for its sleep time is paused: it keeps its memory, so it resumes instantly, for up to **Keep a paused workspace in memory** (5 minutes unless the profile says otherwise; 0 puts it straight to disk). After that its server saves it to disk and frees the memory; it wakes from there the next time it is used, a little slower. A paused workspace is **asleep**: awake time counts only running workspaces, and **Cloud workspaces › Usage** shows a paused one dimmed, as asleep.

**Usage.** **Cloud workspaces** opens on its **Usage** tab (org admins): the live grid of every workspace under **Now**; each workspace's memory and CPU over time, stacked on one time axis, with the nodes' capacity over memory and the nodes' CPUs over CPU for a super admin; each workspace's network and disk traffic as two pipes, **Network** and **Disk**, in (read) above the axis and out (written) below, once Fleet reports traffic (Fleet 0.1.14 and later; this release bundles 0.2.1; with an older Fleet the panel says it is not reported); a range picker — **Live** is the last fifteen minutes built from the live polls, and every other range (1 h, 6 h, 24 h, 7 days, a day you pick) is read from the history and carried on to now by the same polls; and a **Workspaces** table of each workspace's state and figures now beside its average and peak over the range, and its average traffic, whose rows show, hide and highlight their bands. Under **Disk used**, each workspace that is on a node (awake or paused) has a bar per disk of its own: its **Workspace volume** (its files and the packages it installed, used against the volume's size as its own filesystem counts it, with what the node holds for it when that is more: space a workspace frees stays held until the volume is compacted) and its **Memory state** on the node; the read-only image, packages layer and warm base it shares with other workspaces are named on one line and never counted as its own. A super admin also sees each node's disks (its data directory, and the volume storage when that is another disk) with what is free. Fleet measures them every 30 seconds from Fleet 0.1.16; with an older Fleet the section says it is not reported yet, and a guest image too old to report its volume's use shows what the node holds instead. The history is the first live snapshot the Fleet gateway sends each minute, kept as minute points for `CLOUD_USAGE_FINE_HOURS` (48) and fifteen-minute points for `CLOUD_USAGE_RETENTION_DAYS` (30) (`GET /v1/portal/orgs/{org_id}/cloud-usage?from&to&step`: each VM's average, with asleep minutes counted as nothing, and peak per step, at most 1,440 steps; every node for a super admin only). A person's VM history is in their subject access export.

**Privileged changes.** A profile's packages and setup script may not change the files that decide how every program, shell or trust setting works in a workspace — the dynamic linker, trusted certificates (`/etc/ssl/`, `/usr/local/share/ca-certificates/`), login-shell files (`/etc/profile`, `/etc/profile.d/`, `/etc/bash.bashrc`, `/etc/environment`), Python's `/etc/python3*/`, PAM, sudo and apt's configuration — unless the profile lists the path under **Privileged changes**. Everyone can see the list on the profile; **only a super admin can add to it**. An org admin's edits keep it, and an org admin can remove a path. Every change is in the audit trail. When Fleet refuses to build a profile's layer because it changes such a path, the profile's page shows the refused build with each waiting path, its area in plain words and the package that owns it: a super admin approves exactly those paths there (**Approve this change**, `POST /v1/portal/orgs/{org_id}/vm-profiles/{profile_id}/approve-build-paths`, audited), and an org admin sees it waiting for one. The profile's card says *Waiting for a super admin*, and Home's **Needs you** lists it for a super admin.

**Limits.** A super admin sets the platform's caps under **Server › All models & limits › Server limits** — the largest ceiling, the most vCPUs, the longest idle, the longest an app's VM may go unwoken before it is erased, the longest a paused workspace stays in memory (an hour by default), the most spaces an app may open — and every profile must fit them; one saved before a cap was lowered is marked *Over the platform limits* and served clamped. An organisation's own **Cloud workspaces › Limits** tab holds its awake VM time for the month: the ceiling a super admin sets (or the server's default, set under **Server › All models & limits**), and an allowance of the organisation's own that its admins may set lower. When the month's awake time reaches it, new workspaces stop waking until the next month or a higher allowance; ones already awake finish. Admins are told at 80% and 100%. The tab also holds its app spaces, which its admins set within the server's caps.

**Usage budgets.** An organisation's admins can limit its use of a model per day or per month (UTC), in tokens, requests or both, under **Usage budget** on the model's page (**Models & limits** › a connection › a model). A budget counts the model by its name across every connection in the organisation that serves it, for its people, apps and spaces together; an empty field is no limit, and each field saves as it is left. The section shows what has been used this day or month and when it resets, the model's card on the connection says how much of its budget is used, and the **Models & limits** page lists every budget at a glance, each linking to its model. A super admin sets them the same way, working in the organisation (from **All models & limits**, open one of its connections). Once a budget is used up, requests to that model are refused with a plain sentence saying when it resets; requests already running finish, so use can go slightly over. Every change is in the audit trail.

**Agent limits.** A super admin sets the server's default limits on one agent turn on **Server limits** (*Agent limits (server default)*) — the most tool calls, the longest a turn may run, a token cap (0 is none) and whether a turn that repeats the same call is stopped. An org admin sets the organisation's own under **Groups › Agent limits**; each value set there replaces the server's, higher or lower, and the server's applies to whatever the organisation leaves empty. What applies reaches every member's sessions in their group's pack.

### Commands in VMs

**Cloud workspaces › Commands**. A command — a script, not only one line — runs as root in one producer's VM, and who may ask is fixed:

- anybody — a person, or an app with its token — in **their own VM**;
- an org admin in **any VM of the organisation**;
- a super admin in **any VM of the platform**.

A command targets one workspace (a person's or an app's), and wakes it. A **job** — one command for a group's, a profile's or the whole organisation's VMs — wakes nobody; a super admin runs one across every organisation from **Server › Run across organisations**, the only place a command leaves the organisation. Each VM in a job's scope runs it at its next wake, including one that joins the scope later, until you cancel the job. What a command installs lives in the VM's writable layer, which an image upgrade may reset; anything meant to last belongs in a profile.

Every command is in the history on the same page: who asked and as what, which VM, the command, when it started and ended, and its exit code. The page follows a command while it is queued, handed out or running, and a job opens to what it did in each workspace it reached: who, how it ended, any error, and the output. Members see their own VM's; admins see the organisation's.

### VM credentials

A producer's VM can be woken with nobody present — an event starts or resumes its agent run — so each VM holds a credential of its own, and the platform itself can never get a token for anybody. A person's VM gets one when they sign in through the gateway; it rotates every time it is used, a stolen copy used after the VM has moved on revokes it, and it stops after 90 days unused. Signing out, being removed from the organisation or being deactivated revokes it too.

For an app, **Enable cloud / re-issue access** on the app's **Cloud** tab issues one. Nobody sees it: the node agent picks it up once when it first creates the app's VM, and from then on it lives only on that VM. Issuing again does the same and stops the old one at once — use it if an app's VM is lost or suspected compromised.

**Cloud workspaces › Background access** lists the working ones — yours, or, for an org admin, everyone's in the organisation and every app's — with when each was last used, and revokes any of them.

### Named secrets

A named secret is a name and a value — `GITHUB_TOKEN`, a deploy key — that igni in a cloud workspace puts in the environment of its agents' shell commands. It belongs to one scope: the organisation, a VM profile, a group, an app, an app's space, or a person.

| Where, in the portal | Whose | Who sets it | API |
|---|---|---|---|
| **Cloud workspaces** › **Secrets** | the organisation's own | its organisation's admins, a super admin | `/v1/portal/orgs/{org_id}/secrets[/{name}]` |
| A group's **Secrets** tab | the group's | its organisation's admins | `/v1/portal/groups/{group_id}/secrets[/{name}]` |
| An app's **Secrets** tab | the app's | its organisation's admins | `/v1/portal/apps/{app_id}/secrets[/{name}]` |
| A profile's **Secrets** tab (Cloud workspaces › Profiles) | the VM profile's | its organisation's admins, a super admin | `/v1/portal/orgs/{org_id}/vm-profiles/{profile_id}/secrets[/{name}]` |
| **Team** › a member's menu › **Secrets** (`/team/{id}/secrets`) | that member's | its organisation's admins | `/v1/portal/members/{user_id}/secrets[/{name}]` |
| **Your account** › **My secrets** | your own | any member | `/v1/portal/me/secrets[/{name}]` |
| — | an app's space's | the app, with its own token | `/v1/apps/{app_id}/spaces/{external_id}/secrets[/{name}]` |

Each takes `GET` (the names), `PUT {"value"}` and `DELETE`; **Add secret** and **Replace value** are pages under whatever the secret belongs to (`…/secrets/new`, `…/secrets/{NAME}`), and removing one asks first. A name is an environment variable's (`[A-Z_][A-Z0-9_]{0,127}`), never one the workspace keeps for itself (`PATH`, `HOME`, `USER`, `SHELL`, `PWD`, `TERM`, `LANG`, or anything starting `IGNI_`, `LD_` or `DYLD_`); a value is at most 32 KiB. Values are encrypted under `SECRET_ENCRYPTION_KEY` and never shown back: every answer carries names, with who set each and when.

igni in a cloud workspace reads the merged set at session start (`GET /v1/me/secrets`), a later scope's value replacing an earlier one's of the same name: the organisation's first; then, for a person, their VM profile, their group and their own; for an app, its VM profile, its group if it is in one, and the app; for a space, its app's profile, group and app, and the space. A person's session on their own computer gets none, and no producer reads another's. Every set and removal is in the audit trail by name, and every read is a row naming the producer and the names it received, never a value. Deleting a group, an app, a profile or a space deletes its secrets; a person's are deleted when they leave the organisation or delete their account, and their names (never their values) are in the person's data export.

**Sealed secrets.** A secret added on the portal is **sealed** unless you choose otherwise: no workspace gets it and nobody can read it back. Only the services you name may use it, in a function, and only with the systems you name (`db.example.com:5432`, no wildcards). Over the API, add `"sealed": true` with `services` and `addresses` to the `PUT`; without it a new secret is a normal one, as before. A name is one kind per level, and sealed never becomes normal: remove it and enter the value again. The nearest level's secret of a name counts whichever kind it is, so a person's sealed `CRM_KEY` hides their group's normal one from their workspace. Copying a group copies its sealed secrets, never its normal ones.

**Locks and sealed secrets only.** **Lock** on a secret of the organisation, a profile or a group keeps every level below from replacing it. **Only sealed secrets**, on a group's or a profile's Secrets tab, refuses new normal secrets there and below; those already there stay.

### Functions

A service whose extension asks for `functions` may upload small programs that igni Fleet runs apart from every workspace, with the sealed secrets that name the service. On the service's page under **Extensions**, **Functions** lists each one with the systems it reaches, the secrets it names and whether it is ready; **Stop all functions** ends those running and starts none; **Further addresses** lets them reach systems no secret names. igni limits what a function reaches and does not review its code: the service does. A function runs only on a Fleet that supports functions; until then it stays **Not prepared yet**.

### MCP approvals and events

In the cloud, a person's approvals of MCP servers are kept on igni server (`/v1/me/mcp-approvals`), not in a file in their VM; group policy still decides which servers are offered at all. A service can reach one of your producers' agents two ways: a **message**, which igni posts in a chat of the service's own and which starts or resumes the agent's run, or an **event**, which igni hands to the service's extension to act on. igni refuses either unless that producer has the extension switched on (through their group — an app's group when it is in one — or an app's own list), and a message needs grants the super admin approved with the service. igni keeps each item until the producer's igni takes it — waking their VM in the cloud — for at most 14 days, after which it expires and the service can see that it did. Either can start work with nobody present. How a service sends them is in [Building extensions](/docs/core/building-extensions).

## Onboarding a developer

There is nothing for a developer to install by hand — no `pip`, no CLI, no Python. They install one application and it provisions its own backend. Your work is the step before that, and you do it once for the whole company.

### Publish where your igni is

Do this first and onboarding becomes "install it and type your work email". A client asks for an **email address**, not a server URL, and resolves the address's domain to your deployment. The lookup reads a record you publish in your own zone or at your own web root; nothing vendor-run is contacted, which is what keeps it workable for an air-gapped install.

Publish either one. The file is tried first — it carries a content type and a wrong answer is easier to see — and the TXT record is there because most organisations find one of the two easy and the other a ticket.

```jsonc
// https://acme.example/.well-known/igni.json  — at the *email* domain
{ "api_url": "https://igni.acme.example", "portal_url": "https://igni.acme.example" }
```

```
_igni.acme.example.  TXT  "api_url=https://igni.acme.example"
```

`portal_url` is optional and is derived from `api_url` when absent, which is right for a deployment serving both under one name. `api_url` **must be https** — a plaintext answer is refused rather than written into a config file, because whoever answers this decides where your staff's sign-ins are sent. For the same reason the fetch does not follow redirects, times out in 4 seconds and reads at most 64 KB. `http://` is accepted only for `localhost`, `127.0.0.1` and `[::1]`.

If you publish nothing, the client falls back to asking for the server address and shows the reason discovery gave — "acme.example has no igni record published". That works, but it is a URL every new hire has to be told.

### What the developer does

**1. Install the application.** The desktop app is the normal choice. It is the only client a person needs; the CLI is for scripts and CI.

| Platform | Files |
|---|---|
| macOS (Apple silicon, macOS 26 or later) | `.dmg` |
| Windows | `.msi` / `.exe` |
| Linux | `.AppImage` / `.deb` / `.rpm` |

The builds are on each release at [ignite-ember/igni-app](https://github.com/ignite-ember/igni-app/releases). The macOS build is signed with a Developer ID, notarised, and updates itself. The Windows and Linux builds have no OS code signing — Windows shows a SmartScreen "unknown publisher" prompt on first launch — and do not update themselves, so those installs stay on the version they were installed at until somebody installs the next release.

**2. It installs its own backend, on first launch.** The app downloads `uv`, uses it to provision a pinned CPython 3.12, creates a managed virtualenv, installs `igni-core` at the version the app was built against, and downloads igni's decision model. Everything lands in a per-user cache — `~/Library/Caches/igni` on macOS, `%LOCALAPPDATA%\igni` on Windows, `$XDG_CACHE_HOME/igni` on Linux — so later launches skip straight to starting the backend.

Two things to put in the onboarding ticket: it checks for at least **1 GB free** before it starts, and the decision model it then downloads is about 1.6 GB on top (Laya's `typed-decisions` and `english` checkpoints; `multilingual`, about 600 MB more, follows the first time a non-English decision needs it); and it needs **network access on first run**. If your developers cannot reach the internet at all, provision the backend yourself and point the app at it with `runtime_python` — see [Installing igni](/docs/app/installing-igni).

**3. They sign in with their work email.** The app opens on a sign-in wall rather than behind a dismissable prompt — a session with no account has nowhere to put anything. They type the address, discovery finds your server from the domain, and sign-in hands off to **your** deployment's sign-in page, which renders the methods you enabled: password, whichever OAuth providers, your SSO button under the name you chose. Picking an organisation mints an org-scoped token that lasts 30 days.

A developer who is not an active member of the organisation they pick is refused at that step, which is the normal result of installing before you have invited them.

Then two things arrive without being asked for: model discovery registers whatever your nodes serve, and the group pack lands on disk — so the agents, skills and hooks you decided on are simply there.

**Assign the group whenever suits you.** A developer who starts igni before you have assigned them is in Default until you move them; moving them later just works, and their next sync picks up the new group.

### The CLI, for the cases that are not a person

`pip install igni-core` (Python 3.12) gives you `igni`, and it is the right thing for CI, a pre-commit hook or a scripted batch job. `ignite-ember` is the package's old name: its last release, 1.0.4, only installs `igni-core` 1.0.4 (releases before it are the old single package), and there is none for any later version — install `igni-core`.

**Signing `igni` in without a browser.** `/login`, and `igni login` in a terminal, sign in through a browser and write `~/.igni/credentials.json`, mode `0600` — the only thing the CLI authenticates with; it reads no token from the environment. For a script or CI job that already holds an access token, `igni login --token-stdin` reads it on stdin and keeps it once igni server accepts it (never as an argument, which would leave it in the shell's history). The CLI does not exchange a personal API key or sign in as an app itself: a person's **API key** (Your account › API keys › **Create key**, `/settings/keys/new`) is exchanged at `POST /v1/oauth/token` for a 15-minute session as that person (`docs/service-identity.md` §22), which a program of yours uses directly, and an app signs its own token requests (see *Registering an app*). A browser sign-in's token expires after 30 days, so a CI credential made that way is a recurring errand rather than a setup step. Plan for it, or keep CI to the parts that need no server. It is a single command with three non-interactive modes — `-m` for one message, `-p` for stdin → stdout, `-c -m` to resume the last session — and it is not how anybody should be told to start.

## The compliance surface

Four admin-only routes, behind the portal's **Activity & compliance** page, whose tabs are **Activity** (the trail), **Who has access** (the access review), **Data requests** and **Retention**. Data requests' **New request** is a page of its own (`/compliance/requests/new`, `?kind=` picks the kind), where an erasure and a redaction still confirm before they run; a report it starts keeps collecting on the way back.

| Route | What it does |
|---|---|
| `GET /v1/portal/audit-events` | The trail, filterable |
| `GET /v1/portal/audit-events/export` | The same as JSON Lines, for a SIEM |
| `POST /v1/portal/erasure` | GDPR Article 17 |
| `POST /v1/portal/subject-access` | GDPR Article 15 |

Both reach every approved service as well as this server. An erasure that a service does not confirm answers 502 naming it, and is safe to run again; the answer lists the services that confirmed. A subject-access export that a service does not answer comes back marked `truncated`.

The trail records every `POST`, `PUT`, `PATCH` and `DELETE` under `/v1/portal` (which includes `/v1/portal/deployment`), `/v1/admin`, `/v1/directory`, `/v1/service-notifications`, `/v1/nodes`, `/v1/vm`, `/v1/service-events`, `/v1/service-items`, `/v1/service-attachments`, `/v1/me/mcp-approvals`, `/v1/me/cloud` and `/scim/v2` — plus, wherever they are mounted, the paths ending `/vm-credential/pickup`, `/events/fail`, `/events/ack`, `/exports/pull`, `/archive`, `/failed` and `/vm-profile-request`.

The authentication paths are recorded whatever their method and outcome, because a failed sign-in is among the most valuable things a trail holds: `/v1/sign-in`, `/v1/sign-up`, `/v1/sign-in-with-code`, `/v1/send-sign-in-code`, `/v1/send-sign-up-code`, `/v1/send-reset-password-code`, `/v1/reset-password`, `/v1/change-password`, `/v1/auth`, `/v1/cli/token` and `/v1/clients` — the last being where a service or an app registers itself.

Reads are not recorded, with three exceptions that are events in themselves: `GET /v1/portal/audit-events/export`, `GET /v1/portal/access-review`, and a `GET` under `/v1/portal/orgs/` ending `/download`. Two more leave a row of their own: a cloud workspace's read of its named secrets (`GET /v1/me/secrets`, naming the secrets it got, never a value), and each decision relayed to Laya (`/v1/decisions/predict` and `/decide`, unless `DECISIONS_AUDIT=false`; see [Running the decision model](/docs/server/running-the-decision-model)). `/heartbeat` is never recorded — a node beats every 60 seconds, which would bury the rows an administrator reads.

`audit_events` is **append-only in the database**, by a Postgres trigger rather than by convention: an `UPDATE` is refused even to a caller holding the connection. `DELETE` is deliberately left open, because `AUDIT_RETENTION_DAYS` has to be able to do its job.


## Deactivating somebody

```bash
curl -X PATCH https://igni.example.com/v1/portal/team/$USER_ID/status \
  -H "Authorization: Bearer $TOKEN" -H "X-Org-Id: $ORG_ID" \
  -H 'Content-Type: application/json' -d '{"status": "deactivated"}'
```

This sets the membership to `deactivated` **and** sets `users.deactivated_at`, which withdraws every session the person holds in the same statement. Both matter, and the second is the one that does the work: `deactivated_at` is checked at the single point every authenticated request turns a token into a person, so the account is refused everywhere on its next request — not only under `/v1/portal`. Setting the membership alone used to leave somebody holding their documents and their ability to publish for the thirty days their token had left.

It also closes the front door. A deactivated person cannot sign in again with a password, a one-time code, or their identity provider: those paths answer `403 This account has been deactivated.`

Three related levers, which are not the same act:

- **`POST /v1/portal/team/{id}/revoke-sessions`** (admin, same org) refuses every token the member already holds, by comparing each token's `iat` against a watermark. Use this for a suspected leaked credential; it leaves the membership alone.
- **`POST /v1/portal/me/revoke-sessions`** is the self-service version, needing no admin and no organisation — the route somebody takes when they lose a laptop. It signs the calling request out too, which is what "everywhere" means.
- **`DELETE /v1/portal/team/{id}`** removes the membership row permanently. It does not delete the account.

Reactivating clears `deactivated_at` and deliberately leaves the revocation watermark where it is: coming back is not a reason to re-admit tokens that existed before somebody left. Tokens are 30-day JWTs, so without these levers "revoked" would mean "revoked in a month".

Admins cannot change their own role or status, nor remove themselves — the guard exists so the last administrator cannot lock the organisation out. They can revoke their own sessions, since signing in again fixes it.

For the periodic review an auditor asks for, `GET /v1/portal/access-review` (admin, scoped to your org by the token) returns who holds which role with the three signals worth acting on separately: unclaimed invitations, accounts that never signed in at all, and accounts dormant beyond `?dormant_after_days=` (default 90). Deleting an organisation, by contrast, requires that you are its admin, that you have another organisation, and that every other active or invited member has already been removed.

## Where to go next

- **[DocChain](/docs/docchain)** — if you are deploying the documents service, this is what your team gets from it.
- **[Configuration: files, precedence and where igni loads things from](/docs/core/configuration-and-precedence)** — how your group policy interacts with what a developer sets locally.
- **[Building extensions](/docs/core/building-extensions)** — what a service's extension can do on your people's machines, before you approve one.
- **[Licensing and evaluations](/docs/server/licensing-and-evaluations)** — installing the licence file the paid modules check.
