# Portal redesign

Status: draft for implementation, 2026-12-01. Sources: the igni app's design language (Part 2 of this file), a two-critic debate over screenshots of all 23 portal pages as they were before the redesign (not kept in the repo), and the portal source (`portal/src`, `portal/tests`).

Part 1 is the spec. Part 2 is the design language it ports. Part 3 records what the implementation found while checking the spec against the server.

---

# Part 1: the spec

## 1. Principles

1. **The portal looks like the igni app.** Warm greys, dark by default, filled surfaces with no borders, system fonts, 14px body. Someone who opens the desktop app and then the portal should see one product.
2. **Orange means "on, live or waiting on you", never "click me".** The primary button is the inverse of the page (`--fg` fill, `--bg` text), and focus rings are `--accent-blue`. This settles the critics' split: the designer asked for an orange primary, the app's rule wins.
3. **One page, one job, one primary action.** Title, one plain sentence saying what the page is for, and at most one primary button at the top right. Creating, adding and changing settings happen on pages of their own, with breadcrumbs, Cancel beside the one action, refusals at the field and Escape back; lists are the page body. The only dialog is `ConfirmDialog`, asking before one action that cannot be undone (`portal/src/test/noDialogs.test.ts` holds this). Until 2026-12-05 create-forms were dialogs.
4. **Plain words in labels, technical words in help.** No producer, microVM, node, inference, JWK, MiB, VM-seconds, unwoken, scope, route template or UUID as primary text. The technical term can appear in help text or behind a "Details" disclosure.
5. **Every consequential change confirms and names its consequence.** That covers revoke, delete, remove, approve extension, add or remove super admin, change where igni runs, multi-computer commands and removing a domain. Instant-save controls show an inline "Saved" tick next to the control. Banners are for errors only.
6. **Every empty state says whether it is normal, what will fill it, and the next step.** Hide controls (toggles, filters, search) until there is data for them to act on.
7. **One spelling, one name per concept.** British spelling (organisation, licence). The glossary is in section 3.4.
8. **Never promise what the server doesn't do.** Copy describes real behaviour only: no 2FA, no scoped keys, no "type continue", and no data-residency claims.

## 2. Porting approach

Replace Primer with a portal-owned kit built from the app's tokens and classes. Don't re-theme Primer.

- **Why:** the target is literally the app's CSS (`clients/web/src/theme.css`, `components/page/*`), and it drops in with no runtime dependency. Most of the portal's 136 Primer imports in about 107 files are shallow: Stack, Text and Heading become markup, and Button, FormControl and TextInput map one to one. Only DataTable, ActionMenu, the dialogs and SelectPanel need rebuilding. A re-themed Primer would be "GitHub in beige".
- **Where:** `portal/src/ui/` holds `theme.css`, copied from the app with the token names unchanged, plus about 15 components (section 4). Later this can become a shared `@igni/ui` package.
- **Bridge:** while pages migrate, `ui/primer-bridge.css` maps Primer's CSS variables (`--bgColor-*`, `--fgColor-*`, `--borderColor-*`, `--button-primary-*`) onto the app tokens. Un-migrated pages then look roughly right inside the new shell. Keep Primer's `ThemeProvider` until the last Primer import is gone.
- **Theme:** dark by default. Light follows `prefers-color-scheme` and a `data-theme` override on `<html>`, as in the app. Every colour pair is checked for WCAG AA in both themes.
- **Keep:** the visx charts and Monaco, recoloured from the tokens. React Query hooks, the API client, routes and auth flow stay untouched.
- **Remove at the end:** `@primer/react`, `@primer/octicons-react`, `@primer/primitives`, styled-components, and the roughly 1,400 lines of page CSS written against Primer variables.

## 3. Information architecture

### 3.1 New navigation

The sidebar is 260px, the same colour as the page, with one hairline on the right. Rows are 13px muted with a 16px faint icon. The active row gets a raised fill and weight 600, with no coloured bar. Section labels are uppercase and faint. The org switcher is at the top. The account menu sits at the bottom (avatar, name and a chevron) and holds "Your account", "Help & docs ↗" and "Sign out".

| Section | Item (label) | Route | Who sees it | Was |
|---|---|---|---|---|
| — | Home | `/dashboard` | everyone | Dashboard |
| PEOPLE | Team | `/team` | everyone (actions admin) | Team |
| | Groups | `/groups` | everyone (edit admin) | Groups |
| AI | Models | `/models` (alias of `/inference`) | everyone; read-only status card for non-super-admins | Inference |
| | Apps | `/apps` | org admin | Apps |
| | Agent limits | `/agent-limits` (redirect from `/run-limits`) | org admin | Turn limits (not in nav) |
| CLOUD WORKSPACES | Profiles | `/vm-profiles` | org admin | VM profiles |
| | Run commands | `/vm-commands` | everyone (own workspace); admin all | Commands in VMs |
| | Background access | `/vm-credentials` | everyone (own); admin all | VM credentials |
| SECURITY | API keys | `/api-keys` | everyone (own); admin all | API keys |
| | Compliance | `/compliance` | org admin | Compliance + Erasures |
| SERVER · all organisations | Organisations | `/organisations` | super admin | Organisations |
| | Super admins | `/super-admins` | super admin | Super admins |
| | Extensions | `/services` | super admin | Services |
| | Model connections | `/inference` (managing view) | super admin | Inference (manage) |
| | Server limits | `/cloud-limits` | super admin | Cloud limits |
| | Licence | `/licence` | super admin | Licence |
| account menu | Your account | `/settings` | everyone | Settings (in nav) |
| account menu | Help & docs ↗ | external | everyone | Resources section |

Moves, merges and splits:

- **Erasures → Compliance › Retention tab.** `/erasures` redirects to `/compliance?tab=retention`. The current Compliance "Erasure" tab, which redacts one email from stored payloads, becomes part of **Data requests**.
- **Inference splits.** The super admin manages connections under Server › Model connections, at `/inference`, as today. Everyone sees a read-only status card at `/models`. The status card is also embedded on Home.
- **Settings → account menu**, renamed "Your account". There's no empty org-settings page; one is added only once real org-level fields exist.
- **The Resources section is removed.** Docs links go under "Help & docs ↗" in the account menu, each with an external-link icon. The "Inference backends" link becomes "Connecting models ↗" and is also linked from the Model connections page.
- **Turn limits joins the nav** as Agent limits.
- **The SERVER section** is visible only when `me.is_super_admin`, as today. Its label carries a faint "all organisations" caption, and every page in it shows the scope strip (section 4.2).
- **Every nav icon is unique:** home, person (Team), stack (Groups), sparkle (Models), grid (Apps), gauge (Agent limits), box (Profiles), terminal (Run commands), clock-sync (Background access), key (API keys), scale (Compliance), building (Organisations), crown (Super admins), puzzle (Extensions), plug (Model connections), meter (Server limits), document-check (Licence). These are hand-drawn inline 16px SVGs with a 1.6 stroke.
- **No two nav items share a label.** `polish.spec.ts` asserts this.

```mermaid
flowchart LR
  subgraph Account menu
    A1[Your account /settings]
    A2[Help & docs - external]
    A3[Sign out]
  end
  H[Home /dashboard]
  subgraph People
    P1[Team]
    P2[Groups]
  end
  subgraph AI
    I1[Models - status]
    I2[Apps - admin]
    I3[Agent limits - admin]
  end
  subgraph Cloud workspaces
    C1[Profiles - admin]
    C2[Run commands]
    C3[Background access]
  end
  subgraph Security
    S1[API keys]
    S2[Compliance - admin<br/>Activity / Who has access / Data requests / Retention]
  end
  subgraph Server - super admin, all organisations
    D1[Organisations]
    D2[Super admins]
    D3[Extensions]
    D4[Model connections]
    D5[Server limits]
    D6[Licence]
  end
  E[Erasures /erasures] -. redirect .-> S2
  R[/run-limits] -. redirect .-> I3
  D3 <-. licence state .-> D6
  I1 -. super admin manages .-> D4
```

### 3.2 Visibility rules (unchanged in logic)

The existing `adminOnly` and super-admin gating in `sidebarNav.ts` stays: Apps, Profiles, Agent limits and Compliance are for org admins, and the SERVER section is for super admins. Run commands, Background access and API keys serve members too (their own records) and admins (everyone's). Copy on those pages branches by role.

### 3.3 Route table

Every old route keeps working. New aliases are added with `<Navigate replace>`: `/run-limits → /agent-limits`, `/erasures → /compliance?tab=retention`, and `/models` as a new route. `/inference`, `/services`, `/vm-*`, `/cloud-limits` and `/settings` keep their paths, because e2e tests, docs and the desktop app link to them. Detail and edit routes are unchanged (`groups/:id`, `groups/:id/edit`, `groups/:id/entries/*`, `apps/:appId`, `inference/nodes/:nodeId/edit`, `services/:clientId`).

### 3.4 Vocabulary

| Use | Never in UI copy |
|---|---|
| organisation | organization (except the existing "Switch organization" accessible name until its test is updated) |
| cloud workspace | VM, microVM, producer |
| model connection | node, inference backend |
| extension | service, module |
| this server | install, deployment |
| agent limits, step (tool use) | turn limits, run limits, tool call |
| background access | VM credential |
| Allowed / Refused / Failed | success / denied / error 4xx |
| Delete (button) | erase, discard |
| GB, minutes, hours | MiB, seconds (except ≤ 60 s), VM-seconds |
| Created / Last used / Expires / Owner | Made / Whose |
| Default (on) | As igni's default (on), As the platform (on) |

## 4. Component kit (`portal/src/ui/`)

Every component uses only tokens from `theme.css`. Class names reuse the app's where they exist (`.page-*`, `.btn*`, `.chip*`, `.field*`, `.switch`).

| Component | Spec | App source / tokens |
|---|---|---|
| `theme.css` | Copy of the app's tokens: `--bg #262624`, `--surface #30302e`, `--raised #3a3a37`, `--inset #1f1f1d`, `--fg #f0efea`. Light: `#faf9f5 / #ffffff / #f1efe9 / #1f1e1c`. Hue paint and text pairs, `color-mix` tints, type scale 10/11/12/13/14/17/20/30/42, spacing 2–32, radii 8/10/12/18/pill, `--shadow-pop`, motion 0.12–0.24s, reduced-motion off. | `clients/web/src/theme.css` |
| `AppShell` | Sidebar plus a floating 58px app header holding the breadcrumbs and, on SERVER pages, the scope strip. Escape goes back one crumb. | `PageShell.tsx`, `Sidebar.tsx` |
| `Sidebar` / `NavRow` / `NavSection` | As in section 3.1. Collapsible sections are not needed: about 16 rows fit. | `Sidebar.tsx` |
| `AccountMenu` | Bottom of the sidebar: avatar initials, name, chevron. A Menu with Your account, Help & docs ↗, theme (System/Light/Dark), Sign out. | app account row |
| `PageShell` | Centred 900px column with `16px 18px` padding. Header row: `h1` title (17/700) + an optional 12–13px muted subtitle (one sentence, ≤ 20 words) + an actions slot at the top right. No rule under the header. The header stays fixed and the content fades under it (`FadeScroll`). Exactly one `h1` per page (`headings.spec.ts`). | `components/page/*` |
| `ScopeStrip` | Faint 11px line above the title on SERVER pages: "Server settings · apply to every organisation". | new |
| `FadeScroll` | The scroll container with a top fade mask under the fixed header. | app `FadeScroll` |
| `Button` | Variants `primary` (inverse fill), `secondary` (7% fg fill), `danger` (red text, red tint on hover), `ghost`, `icon` (round, 32px, `aria-label` required). 32px tall, 28px small, radius 10, no borders, 0.12s, `busy` shows a spinner and keeps the width. **Primary buttons are never disabled for an empty form**: validate on submit instead. | app `Button` |
| `Field` | 12/600 label, control, 11px faint hint, 11px error saying why (`aria-describedby`). Optional `labelAction` slot (e.g. "Forgot password?" right-aligned). | app fields |
| `TextInput` / `Textarea` / `Select` / `NumberWithUnit` | Inset fill, 1px border, radius 8, 13px. Border turns blue on focus. `PasswordInput` adds a show/hide eye with `aria-pressed`. `CodeInput` is monospace and letter-spaced, with `inputMode="numeric"`, `autocomplete="one-time-code"`, maxLength 6 and submit on the 6th digit. | app inputs |
| `Combobox` | A searchable picker, replacing SelectPanel and long native selects (people, groups, members). | rebuild |
| `Switch` | Fills orange when on and applies immediately, with no Save. Shows an inline "Saved" tick for 2s and announces it through `aria-live`. | app switch |
| `RadioCards` | Stacked cards, each with a title and a one-line explanation. Used for "Where igni runs" and "Start from". | new, from card tokens |
| `InheritedField` | Choose "Use default" or "Custom". With Default, shows read-only "Default: 40 (server maximum 40)". With Custom, shows the input and "Reset to default". Replaces placeholder-as-inherited-value. | new |
| `DetailSection` | Filled section on `--surface`, radius 18, padding 16–20, 11px uppercase faint head, optional footer with a right-aligned Save that is enabled only when dirty. | app `DetailSection` |
| `EntityCard` / `CardGrid` | A filled, borderless tile with radius 18 in a 2-column grid (1 column under 640px). Neutral glyph, 13/600 name, faint meta, chevron, and the whole card clickable. | app entity card |
| `Table` | No outer border. 11px uppercase faint headers, 13px rows, hover gets a raised fill, rows can be clickable or expandable, sticky header. **Never wider than the column**: long cells truncate with a tooltip, and columns set `minmax`. Pagination shows "1–50 of 312" and hides Newer on page 1. Replaces Primer DataTable. | rebuild |
| `Tabs` | The active tab is a raised pill, not an underline. Optional count pill. Syncs with `?tab=`. Tab labels are links (e2e uses `getByRole('link', {name: /general/i})`, so keep tabs as links). | app tabs |
| `StatusDot` | A dot plus a word (`ok`, `attention` amber, `broken` red, `off` faint). Colour is never the only signal. | app status |
| `Chip` | Neutral pill for counts and tags. Soft tint variants: `attention`, `danger`, `info`. Removable chips have a hit target of at least 24px. | app chips |
| `Callout` | A neutral, info-tinted block for one key fact (e.g. "A key acts as its owner"). Not red. | new |
| `Banner` | Errors only (red tint), plus the existing update and "needs you" banners (orange). Dismissible. | app banner |
| `PageEmpty` | Left-aligned in the column (the designer's rule; the app centres, but the portal's empty states sit inside list areas). 16px glyph, 14/700 title, 12px muted hint saying what to do next, optional action. | app `PageEmpty` |
| `Dialog` / `ConfirmDialog` | 560px, radius 18, padding 22, `--shadow-pop`, 0.18s pop, focus trapped, Escape closes. `ConfirmDialog` takes `title`, `consequence` (body), `confirmLabel`, `danger`, and an optional `typeToConfirm` string or required checkbox. | app dialog |
| `Menu` | An overflow "…" menu with `--shadow-pop`, radius 12, keyboard navigable. **Never rendered with zero items.** Replaces ActionMenu. | rebuild |
| `Toast` | Stacks bottom-right as 360px cards with a category badge and a faint corner glow. Used for async results ("Invite sent"). | app `Toasts.tsx` |
| `CodeBlock` | Monospace on `--inset`, 12px padding, a copy icon button at the right with an `aria-live` "Copied". | new |
| `DropZone` | A dashed inset area: "Drop your file here, or choose a file". Wraps a hidden `<input type=file>`. | new |
| `Icons` | Inline SVG set, 16px, 1.6 stroke, `currentColor`. Replaces octicons. | app `Icons.tsx` |
| `AuthShell` | Signed-out frame: logo (40px), `h1` (20/600), muted subtitle (`window.location.host`, or the org name when known), body on `--surface` radius 18, single footer line. Used by login, signup, reset-password, choose-password, cli-auth and authorize. | new |

Rules every page follows: no title icons; sentence case; dates are day-level (`1 Dec 2026`), relative for recent events and expiries, exact time in a tooltip; no "Never" for missing data, use a muted "—" instead.

## 5. Page by page

Each page lists its purpose, the user's first action, layout, copy, the debate verdict (**A** = admin critic, **D** = designer critic, and which side won where they disagreed), and the concrete changes.

### 5.1 Sign-in and first run

**Login `/login`**
- Purpose: get into this server. First action: type email and password.
- Layout: `AuthShell`. Title "Sign in to igni", subtitle the host (`igni.acme.internal`). Email field. Password field with an eye toggle and "Forgot password?" in the label row. Primary button "Sign in", full width, always enabled. Then a divider labelled "or" and secondary buttons: SSO (configured label, only when `/auth/methods` reports it), Google (same rule), and "Email me a sign-in code". Footer: "New to igni? Create an account", shown only when sign-up is open (see server change below; until it lands, always shown).
- Verdict: A 4/3, D 4/3, both understood it in 5s. D won on these points: SSO buttons already appear when configured, so no "not configured" note; the subtitle is the host, not "admin portal", because members and the CLI sign in here too; no "remember me".
- Changes: inline errors on submit ("Enter your email") replace the disabled pale-green button. Keep the accessible names `Sign in`, `Forgot password`, `Create an account`, and `Sign in with email code instead`; the last one becomes the button's `aria-label` while its visible text is "Email me a sign-in code". Keep the footer on one line (`polish.spec.ts` checks "New to igni").

**Signup `/signup`**
- Purpose: create an account. First action: enter email.
- Layout: `AuthShell` with a 11px faint caption "Step 1 of 3" above the title. Step 1 is "Create your account": email, then "Send verification code". The muted line under it reads: "We'll email you a 6-digit code, then you'll choose a name and password." A second line: "Joining your team? Use the invite link from your email instead." Step 2 is "Enter verification code": `CodeInput`, auto-advance, footer "Resend · Use a different email". Step 3 is "Complete your profile": Full name (split server-side, or keep first/last if the API can't change), password with an eye and a live rule checklist, then "Create account". "Confirm password" is dropped.
- Verdict: A 4/3, D 3/3. D won: the flow never asks for an org name; the copy routes invitees rather than promising ownership; no generic legal text.
- Changes: keep the headings `Enter verification code` and `Complete your profile` and the buttons `Send verification code`, `Verify`, `Create account` (e2e). Server change, the only one in the first-run area: add `signup: "open" | "invite_only"` to `/auth/methods` so the "Create an account" link can be hidden.

**Reset password `/reset-password`** (not in shots)
- `AuthShell`. Keep `Send reset code`, `Reset password` and `Back to sign in`. Use the same `CodeInput` and `PasswordInput` as signup.

**Choose password `/choose-password`** (source only)
- Purpose: replace the temporary password an admin issued. First action: type the temporary password.
- Layout: `AuthShell`. Title "Choose your password", subtitle "Your admin gave you a temporary password. Choose your own to continue." Fields: Temporary password, New password (eye toggle plus a live rule checklist instead of "Missing: …"), Confirm new password (kept here, because a mistyped first password locks the person out of an admin-issued account). Primary button "Set password and continue", always enabled; errors go inline on the field ("The two new passwords don't match" on Confirm, "Choose a password different from the temporary one" on New password).
- Keep `data-testid="choose-password"` and the field labels the unit test uses.

**CLI / desktop authorisation `/cli-auth`** (source only)
- Purpose: link the desktop app or CLI to an organisation. First action: pick an organisation.
- Layout: `AuthShell`. Title "Connect igni to an organisation" (drop the gradient span). Subtitle "Choose where the desktop app and command line will work." Below it, a list of `EntityCard` rows: initial glyph, name, faint meta "Admin" or "Member" (drop the slug), chevron, and a spinner on the chosen row.
- Success: a check glyph on a neutral fill, the title "You're connected", the hint "Go back to igni. You can close this tab." Remove the Fireworks canvas, the hard-coded `#F97316` and the "CLI Authenticated" Title Case.
- Missing port: title "This link is incomplete", hint "Start the sign-in again from igni (type /login)." Loading: spinner and "Connecting…".
- Spelling: "organisation". Keep the hook ordering exactly as it is (the comment in the source explains why).

**Authorize `/authorize`** (OAuth): reskin only, inside `AuthShell`.

**Welcome `/welcome`**
- Purpose: tell a new person what to do next. First action: an admin opens the first checklist row; a member downloads the desktop app.
- Layout: `PageShell`. Title "Welcome to igni" (keep it: e2e matches `/Welcome to igni/`), subtitle "{Org name} is ready. Here's how to get started." plus a "Rename" link to org settings when that exists, otherwise none. For admins, a `DetailSection` "Set up {Org}" holds 3 rows with real-state ticks: Connect a model → `/models` ("Choose which model your team uses"), Decide what people get → `/groups`, Invite your team → `/team`. For everyone, a `DetailSection` "Use igni": Desktop app (download, secondary button) and a "For developers" disclosure with `CodeBlock`s for brew and pip, the line "The command-line package is called ignite-ember; it installs the `igni` command.", and "Run igni, then type /login." The footer has a text link "Continue to dashboard" (keep the name for e2e).
- Verdict: A 2/2, D 2/2, not understood in 5s. D won: the page branches by role; no "name your org" gating step; the sidebar stays visible; the Deployment section is already super-admin only.
- Changes: drop the rocket and terminal icons, the padding-less card and the Label captions, and replace "personal organisation".

### 5.2 Overview, people and access

**Home `/dashboard`** (superseded by Part 3, "Home uses what the portal has")
- Purpose: see whether the organisation is set up and healthy. First action: the next unfinished setup step.
- Layout: title "Dashboard" in the `h1` (the e2e heading test expects /Dashboard/; nav label "Home"), subtitle "{Org} · last 30 days". (1) While setup is incomplete, a "Set up {Org}" checklist `DetailSection` with 4 ticked rows: Connect a model, Decide what people get, Invite your team ("5 joined · 2 invited"), Install the desktop app ↗. (2) A row of three quiet status tiles: People "5 active · 2 invited" → Team; Model "{name} · StatusDot" → Models; Licence "N of M seats" (only when a licence band exists). (3) Usage, only when it exists: one `DetailSection` "Usage" with a single chart, the You/Team tabs inside it, the axis "Tokens (≈ words the model read and wrote)", and "Requests to the model" as a secondary number.
- Verdict: A 2/2, D 2/2. D won: 5 vs 7 is a missing qualifier, not bad data; "Requests to the model", not "conversations"; the gloss goes in the visible label, not a tooltip.
- Changes: remove the three zero stat cards and the two "no data" cards, never show a toggle without a chart, sentence case. Keep `data-testid="dashboard"`.

**Team `/team`**
- Purpose: see and manage who is in the organisation. First action: Add people.
- Layout: title "Team", subtitle "5 active · 2 invited", primary button "Add people". A `Table`: Person (initials, name, email muted below; email alone if no name) · Role (plain text, info icon in the header: "Admins manage people, groups, models and settings. Members use igni.") · Groups (read-only chips linking to the group, at most 2 then "+1") · Last active ("—" if none) · Joined · a "…" Menu. Invited rows show an "Invited" chip plus inline text buttons "Resend" and "Cancel". Deactivated rows get a faint chip. Search and a role/status filter appear above 10 rows.
- "Add people" opens the page `/team/add` (Team › Add people): one row per person (address, role, and a display name when the account is made now), "Add another person", then "How they get in" (an emailed invite, or a temporary password) and "Send invite"/"Send N invites" or "Create account"/"Create N accounts". Everyone added is named in a toast back on Team, which shows each temporary password and each unsent invite link once. (Until 2026-12-05 this was a Dialog.)
- Verdict: A 4/3, D 3/3. D won: no inline group editing (it changes toolsets by accident); a multi-address paste box instead of CSV; only Resend needs to be on the row.
- Changes: remove the 4 stat cards and the Requests/Tokens columns (show them only if any value is non-zero); no green "Active" pill; no "…" on your own row (MemberActions currently renders an empty menu for `isSelf`); a "Resend invite" action needs the existing invite endpoint to be called again (verify it exists; if not, Cancel + re-invite). Keep the button names `Send invite` and `Create account` (team-flows e2e).

**Groups `/groups`**
- Purpose: decide what each set of people gets in igni. First action: open or create a group.
- Layout: title "Groups", subtitle "A group decides which agents, tools and connections its members can use." Primary button "New group". A pinned `EntityCard` for Default: "Default · built in · 20 tools and agents · 1 person — What igni ships. It can't be edited; copy it to make your own." with a "Copy" button. Below it, a `CardGrid` (or `Table`) of the other groups: name, description, "N tools & agents", "N people", chevron. A count of 0 shows an amber dot with "Nothing yet: members get no tools". A faint help line under the list describes the membership rules; **verify the union and new-member semantics on the server before writing it**.
- Verdict: A 2/2, D 2/2. D won: Default is a template card, not just another row; no "exactly that set" until the semantics are verified.
- Changes: rename "Entries" to "Tools & agents"; remove the git-branch icon and the Created column. Keep the link names `Default` and `contractors` (exact) for e2e.

**New group `/groups/new`**
- Purpose: create a group. First action: name it.
- Layout: `PageShell` with a 560px form. Name (placeholder "e.g. engineering, contractors"). Description (single line, label "Description (only admins see this)"). "Start from" as `RadioCards`: "Copy an existing group (recommended)", with a Select defaulting to Default, preselected; "Start empty — members get nothing until you add tools". Buttons: Cancel (secondary) and "Create group" (primary).
- Verdict: A 3/3, D 3/3. D won: no "MCP" in this form at all and no departments guidance.
- Changes: the definition appears once; on success, go to the new group's People tab with the toast "Next: add people, then review tools." Keep `Create group`.

**Group detail `/groups/:id`**
- Purpose: see and change what one group gives. First action: read the summary and fix any warning.
- Layout: the header is the group name (rename inline) and its description beneath (pencil to edit), with a "…" Menu at the top right holding Copy group / Delete group. `Tabs` (links): General · People (2) · Configuration · Extensions. Keep these route names because e2e uses `/general/` and `/configuration/`. **Open question for the implementer, decided here:** keep the four tab routes and relabel only where tests allow: "General" stays, "Configuration" stays as the link name, but the tab shows the subtitle "Tools & agents".
- General shows a one-line summary row: "2 people · 0 tools & agents · Model: {resolved name} · Runs on: computers and cloud", each item a link. When the group has 0 tools, an amber Callout reads "Members of Platform have no tools yet" with an "Add tools" button. A "Default model" section: Select "Deployment default ({resolved name})", help "Used when a person or agent doesn't pick one.", and a "How models are chosen" disclosure for the LoRA and override text. A "Where igni runs" section: `RadioCards` "People choose (computer or cloud)", "Only on their own computers", "Only in your igni cloud", with help that describes where igni runs, never where data goes. The existing confirm stays.
- Verdict: A 2/2, D 2/2. D won: the problem is inconsistent feedback, not missing feedback (one instant-save pattern with an inline "Saved"); no "data stays on device" claim.
- **e2e constraint:** `group-mode.spec.ts` clicks buttons named `This computer only`, `Cloud only`, `This computer and the cloud` and `Switch off the cloud`. Either keep those strings as the radio cards' accessible names (with the visible titles above as descriptions), or update the spec in the same PR. The spec recommends keeping the accessible names and changing visible text in a later PR with the test.
- Changes: remove the Members card and the Description card.

**API keys `/api-keys`**
- Purpose: give a program your access. First action: Create key.
- Layout: title "API keys", primary button "Create key". A neutral Callout: "A key acts as its owner, with the same access, except it can't create more keys. Treat it like a password." Admins get a Mine / Everyone chip filter (default Mine). `Table`: Name · Owner (admins only) · Created · Last used · Expires (relative; amber under 7 days) · "…" Menu → Revoke.
- The Dialog has Name ("What will use it? e.g. CI runner") and Expires (30/90/365 days), and states "You'll see the key once." Afterwards, keep the existing shown-once panel, using `CodeBlock`.
- Revoke goes through `ConfirmDialog`: "Revoke "CI runner"? Anything using it stops working within minutes. This can't be undone."
- Verdict: A 3/3, D 3/3. D won: it stays an org security page (admins see everyone's keys), so it doesn't move to the account menu; no promise of scoped keys.
- Changes: today revoke fires without a confirm; the inline form and the title icon go.

**Your account `/settings`**
- Purpose: change your own name and sessions. First action: edit the name.
- Layout: reached from the account menu. Title "Your account", 560px column. Sections: Profile (Name, saved on blur with a "Saved" tick; e2e clicks `Save changes`, so keep a "Save changes" button that appears only when the form is dirty), Email (read-only text with a lock and "Ask a server admin to change your email."), Sign-in method ("Signed in with {provider}" for SSO; otherwise a "Change password" flow if the endpoint exists, otherwise omit), and "Sign out everywhere" ("Lost a laptop? This signs you out of every browser, the command line and paired editors. You can sign back in right away."). That button is secondary danger with a confirm, and keeps the name `Sign out everywhere`.
- Verdict: A 3/2, D 3/2. D won: no 2FA promise and no empty org-settings page.

### 5.3 Models, apps and cloud workspaces

**Models `/models`** (everyone) and **Model connections `/inference`** (super admin)
- Purpose: Models shows whether your team's AI works. Model connections is where the server sends requests. First action: a member reads the status; a super admin fixes a broken connection.
- Models layout: a `DetailSection` "Your team's AI" with a `StatusDot` and plain text: "Working" / "Not responding: {health.detail}". No actions. Super admins also see a link: "Manage connections".
- Model connections layout: `ScopeStrip`, title "Model connections", subtitle "Where igni sends requests. At least one connection must be working." Primary button "Add connection" (the existing NodeDialog, with the provider picker as its first step). A summary line: "1 connection · 0 of 8 request slots busy · 1 needs attention" (clicking it scrolls to and expands the row). `Table`: Connection · Status (dot + word + `health.detail` visible) · Load · Model · "…" (Edit, Remove with confirm). A disclosure "Advanced: let GPU clusters register themselves" holds "Set node_registration_token in the server config" and a docs link.
- Verdict: A 2/2, D 2/2. D won: management moves to Server (canManage = super admin); "8 requests at a time", not conversations; the missing title icon is cosmetic (titles lose their icons anyway).
- Changes: remove the three stat cards; the summary and the row status use the same colour; demo seed data gets one healthy and one failing connection.

**Apps `/apps`**
- Purpose: register bots and automations built with the igni SDK. First action: read what an app is, then Register app.
- Layout: title "Apps", subtitle "Bots and automations your developers build with the igni SDK, like a review bot or a nightly report. Each runs under its own identity, not a person's." Primary button "Register app" opens the page `/apps/new` (Apps › Register app; a Dialog until 2026-12-05): Name, Owner (`Combobox`, help "The person responsible for this app."), "App's public key (from the developer)" (empty placeholder; help "Paste the key the app printed. It starts with {"kty". The private half never leaves the app."; inline JSON/JWK validation). The list is a `CardGrid` of apps. `PageEmpty`: "No apps yet" / "A developer creates an app with the igni SDK, which gives them a key to paste here." with "Read the SDK guide ↗".
- Verdict: A 2/1, D 2/1. D won: don't invent `igni app init` (use the real SDK command only if it exists); don't promise owner duties.
- Changes: after registering, go to `/apps/:appId` with the toast "Next, choose which extensions this app may use." Keep the approve button name pattern `Approve App {name}` on the detail page.

**App detail `/apps/:appId`** (not in shots): reskin into `DetailSection`s (Extensions, Cloud, Cloud workspace profile, Background access with Revoke + confirm, Danger zone → Delete app with confirm).

**Agent limits `/agent-limits`** (was `/run-limits`)
- Purpose: stop runaway agent work in this organisation. First action: check what's in effect.
- Layout: title "Agent limits", subtitle "A turn is everything the assistant does to answer one message. These limits stop runaway work; the server's limits are the maximum." One `DetailSection` with four `InheritedField`s: Max steps per answer (tool uses), Max time per answer (minutes), Max tokens per answer (with a "No limit" checkbox instead of the 0-vs-empty rule), and "Stop if it repeats the same action" (Default (on) / On / Off). Footer: "In effect now: 40 steps, 5 min, no token limit, repeat detection on", plus "Last changed by {name} on {date}" when known. One sentence: "When a limit is hit, the assistant stops and tells the person which limit it reached."
- Verdict: A 2/2, D 2/2. D won: no "type continue" promise; label steps as "steps (tool uses)" so the docs still match.

**Profiles `/vm-profiles`**
- Purpose: set how big each cloud workspace is and whether it reaches the internet. First action: approve pending requests if any, otherwise review the profiles.
- Layout: title "Cloud workspace profiles", subtitle "Each person's assistant works in its own isolated cloud workspace. A profile sets its size and whether it can reach the internet." Primary button "New profile". (1) A banner only when there are requests: "2 setup requests waiting for your approval", with Review. (2) A `Table` of profiles: Name (+ "Org default" chip) · Size ("1 GB, grows to 4 GB · 1 CPU") · Internet (an amber "On" chip / faint "Off") · Sleeps after ("10 s idle") · "…" (Edit, Make default, Delete). App cleanup and packages go in the edit dialog. A faint line underneath: "This server allows up to 8 GB and 4 CPUs per workspace." (3) A `DetailSection` "Who gets which profile" with Groups and Apps tables. The Select's empty option reads "Org default (Standard)". Saves are instant with a "Saved" tick, and a confirm appears when the change turns internet on: "Give Research internet access?"
- Delete goes through `ConfirmDialog`: "Delete Data science? 2 groups use it and will move to Standard."
- Verdict: A 1/2, D 1/2. D won: stacked sections with a conditional banner rather than tabs; 10 s is a real default, so explain it; Internet is amber, not neutral or red.
- Changes: rename the seeded "Default" profile to "Open" and refuse the name "Default" at save; remove the Turn limits sentence (Agent limits is in the nav now).
- Since 2026-12-05, (3) is set where each belongs: a group's profile on the group's General tab (Cloud workspace, after Where igni runs), a group-less app's on its Cloud tab, one picker for both. Cloud workspaces › Assignments (`?tab=assignments`) is the read-only overview: groups with their people, apps (an app in a group from its group), each chip linking to where it is changed; only another organisation's, whose pages a super admin cannot open, keeps pickers. The Groups and Apps cards name each one's profile.

**Run commands `/vm-commands`**
- Purpose: run a fix or install on cloud workspaces. First action: choose where.
- Layout: title "Run commands". Subtitle for admins: "Run a fix or install on cloud workspaces with full admin (root) rights. To keep something installed, add it to a profile." For members: "Run a command on your own cloud workspace." One form `DetailSection`: "Where" as a segmented control: My workspace / One person or app (`Combobox`) / A group or profile / The whole organisation. An organisation's page only ever acts within that organisation, even for a super admin: running across organisations is the Server page **Run across organisations** `/server-commands` (super admin only), the one place the platform scope exists, with the same multi-line editor and the command typed again to confirm. A "When" line that changes with the choice: "Runs now, waking the workspace if it's asleep." vs "Each workspace runs it the next time it wakes." Command (monospace, full width). Primary button "Run" or "Queue for N workspaces". Multi-workspace targets confirm: "Run as admin on every workspace in Research (12)?" A History `DetailSection` with Tabs Commands / Batch jobs; rows expand to show results; `PageEmpty` "Nothing has run yet" / "Everything run here is recorded with who ran it." Scope shows as words ("Group: Research").
- Verdict: A 2/2, D 2/2. D won: members use this page too; merge the forms but keep now-vs-next-wake explicit; no live streaming promise.

**Background access `/vm-credentials`**
- Purpose: see and revoke access that lets an assistant work while nobody is signed in. First action: usually nothing; revoke when needed.
- Layout: title "Background access", subtitle "Lets an assistant keep working while nobody is signed in, for example for scheduled tasks. Unused access ends after 90 days, and you can revoke it at any time." `Table`: Who (person/app) · Last used · Ends if unused on · "Revoke" (confirm: "Scheduled tasks for Alex will stop until they sign in again."). `PageEmpty`: "Nothing here yet" / "This is normal until someone uses scheduled tasks or an app runs in the cloud." with a link "Turn on the cloud for an app".
- Verdict: A 2/2, D 2/2. D won: keep it as a top-level page (members need their own view); group it under Cloud workspaces with a distinct icon.

**Server limits `/cloud-limits`** (super admin)
- Purpose: set the ceilings for every organisation on this server. First action: review the workspace size ceiling.
- Layout: `ScopeStrip`, title "Server limits". Three `DetailSection`s, each with its own dirty-state Save: "Cloud workspace size" (memory GB, CPUs, disk GB, longest idle before sleep in minutes, with an inline "Never sleep" checkbox); "App cleanup" ("Delete an app's workspace after [ ] days unused. Leave empty to keep forever. People's workspaces are never deleted this way.", with an input wide enough for its placeholder); "Agent limits (server maximum)" (4 `InheritedField`s, "Default (on)" wording). Then one line: "Organisations can set stricter limits on their own Agent limits page."
- Verdict: A 1/1, D 1/1, the worst page. D won: one page with three sections, not three pages; usage is read-only, not hidden.
- Also here: "App spaces (server maximum)" (`/space-caps`). The server caps (`/vm-caps`, `/run-caps`, `/space-caps`) live only on this page; each organisation's own limits are on its pages: agent limits on Groups › Agent limits (`/orgs/{id}/run-quota`), spaces and monthly awake time on Cloud workspaces › Limits (`/orgs/{id}/space-quota`, `/vm-quota`), with the server's cap shown read-only beside each. The awake time is a super admin's to set (the server refuses an org admin), so an org admin reads it.
- Changes: remove the per-organisation turn-limit forms (N forms for N orgs) and the quota input; quota usage becomes a read-only column on Organisations, "Cloud time this month: 12 h (tracking only)". "Not changed yet." goes.

**Running at once** (capacity plan §C6, server 0.15.0): how many workspaces may run at once, and the order in which the rest wait for room. The server stores the limits and Fleet 0.1.17 enforces them. Every section saves row by row with an inline "Saved", and has no dialog and no comma list.
- *Server limits*, section "Running at once" (super admin): "Apps running at once in each organisation" (empty: "No limit"), "Count people's workspaces too" (switch), "Longest wait for room" (minutes, 1–60), "Priority of an organisation" (1–9), "Waiting work moves up one priority every" (minutes).
- *Cloud workspaces › Limits*, section "Running at once":
  - The first row is the organisation's own limit, "Your organisation's limit" (empty: "The server's limit, {ceiling}"; at most the ceiling). An org admin or a super admin sets it.
  - Then the super admin's rows: "Limit set by the server's administrator" (empty: "Server's default, {n}"), "Count people's workspaces" (Server's setting / Yes / No), "Priority", "Apps may choose a priority from {min} to {max}" and "Longest wait for room".
  - An org admin reads those as one sentence each.
  - The footer reads "Running now: 7 of 10." with "Waiting: 3." on its own line.
- *App › Cloud* (org admin): "Running at once (this app and its spaces)" (empty: "Organisation's limit"; at most it). "Priority" is a field only when the organisation's range has more than one value; otherwise it reads "Priority 5, set by your organisation".
- *Profile*, General tab, below the form and saved apart from it, so the profile is never saved again: "Workspaces with this profile running at once" (empty: "No limit"). It notes "People's workspaces are not counted in this organisation." when people get the profile and the organisation does not count them.
- *Cloud workspaces › Usage › Now*: a "Waiting for room" list beside "Stopped unexpectedly", plus a "Waiting" figure in the summary.
  - Each row has the name, why (the organisation's, the app's or the profile's limit of {n}, or "The servers are full right now"), "waiting 3 min", "4th in line", and "about 2 min" only when the cloud knows it.
  - Super admins also get the node's sentence under "Details".
  - The empty state reads "Nothing is waiting. When more start than your limits allow, they wait here in order."
- *Server › Organisations*: "3 waiting" on the card of an organisation whose starts wait.
- States:
  - A Fleet before 0.1.17: "These limits take effect once this server runs Fleet 0.1.17 or later.", with the fields still editable.
  - Saved but not yet applied: "Saved. Applying…", read again every 5 s until it is applied.
  - A stale snapshot: the counts read "—".
  - A stored value above a lowered ceiling is kept, and the row says the ceiling applies.
  - A server without the routes (404): the sections are left out.

### 5.4 Server and governance

**Compliance `/compliance`** (org admin)
- Purpose: answer auditors and GDPR requests. First action: open Activity.
- Layout: title "Compliance", subtitle "What auditors and GDPR requests ask for: who did what, who has access, a person's data, and how long it's kept." `Tabs`: Activity · Who has access · Data requests · Retention.
  - **Activity:** filters for date range (Today/7 days/30 days/Custom), person (`Combobox`), result (Any/Allowed/Refused/Failed), and a free-text search. Export is a Menu button: "Export CSV" (default) and "Export JSON Lines (for log tools)", keeping the streaming download. `Table` with 4 columns: When (relative, exact in a tooltip) · Who · What (a sentence: "Alex Chen created profile "Standard"") · Result (dot + word). Rows expand to show method, route, target id and status code. One line of help: "Every change an admin made, newest first. Check Refused weekly."
  - **Who has access:** reskin only.
  - **Data requests:** a header action "New request" opens the page `/compliance/requests/new` (a dialog until 2026-12-05) with the kind, each explained: a person's data export (Art. 15), erasing a former member's workspace now (Art. 17), redacting a person from stored records. Requests are cards, newest first, with a state chip and their own action at the card's top right (Download when ready, Cancel while a report is collecting). Erasure and redaction confirm and name who is affected; redaction wants the address typed again. Workspace exports and erasures come from the server; a report and a redaction are answered on the spot and listed for the visit.
  - **Retention:** see Erasures below.
- Verdict: A 2/2, D 2/2. D won: the Denied filter already exists, so rename the values in both places; CSV, not PDF; replace columns rather than reorder them.
- **Server work needed:** the audit API returns a human sentence and resolved target names per event. Until then, the portal builds the sentence from a client-side route-template → phrase map, and falls back to the raw route in the detail.
- Changes: the table fits the 900px column with no horizontal scroll.

**Retention (was Erasures `/erasures`)**
- Purpose: decide how long a former member's workspace is kept, and hold or delete it. First action: check the retention period.
- Layout (Compliance › Retention tab): a `DetailSection` "Keep former members' workspaces for [30] days" (GET/PUT `/orgs/{id}/retention`), hint "Your server allows up to {cap} days." (from `/retention-caps`), with Save. `Table`: Who or what (name + "Former member" / "Discarded app") · Left on · Deleted on (bold date, or "On hold") · "…" Menu: Hold / Release hold (existing `/legal-holds` endpoints) / Delete now (the existing confirm, reworded: "everything in their workspace (files, memory and saved states)", keeping the pending-export warning). `PageEmpty`: "Nothing is scheduled for deletion" / "When someone leaves or an app is discarded, it appears here with the date it will be deleted." A "What exactly is deleted?" disclosure.
- Verdict: A 2/2, D 2/2. D won: it is not a duplicate of the redaction tab (different GDPR acts), so rename both; "Data retention", not "deletion queue"; "workspace".
- Changes: new UI on two existing APIs (retention, legal holds). The sidebar item goes; `/erasures` redirects.

**Organisations `/organisations`** (super admin)
- Purpose: see every organisation on the server and which email domains join it. First action: Create organisation.
- Layout: `ScopeStrip`, title "Organisations". An info Callout: "Each organisation owns one or more email domains. Anyone who signs in with an address at that domain joins it automatically." Primary button "Create organisation" opens the page `/organisations/new` (domains one row each). Each organisation opens on its own page, `/organisations/{id}`: its name, saved in place, and its domains, added inline (placeholder "yourcompany.com", plus a consequence line) and removed after a confirm ("Stop new @{domain} sign-ins from joining {Org}? Existing members stay."). The card's "…" Menu only switches the portal to it. (Until 2026-12-05 creating, renaming and adding a domain were dialogs.)
- Verdict: A 3/2, D 3/2. D won: no admins column; no approval step for domains (by design); the green button was the one correct primary pattern.
- Changes: one always-visible input per org goes; chip X buttons go; the slug is hidden (shown faint in the detail).

**Super admins `/super-admins`** (super admin)
- Purpose: see and change who manages this whole server. First action: read who has the role.
- Layout: `ScopeStrip`, title "Super admins", subtitle "Super admins manage the whole igni server: every organisation, the licence and extensions. Organisation admins manage one organisation. Keep this to one or two people." Primary button "Add super admin" opens the page `/super-admins/add` (a Dialog until 2026-12-05): Email, hint "They need an igni account first.", and a danger confirm "Give {email} full control of this server?". A `Table` "People who manage this server": name, email, "Added {date}" (only if the field exists), a "You" chip, and Remove (confirm "Remove {name} as super admin? They keep their organisation role."), disabled with the tooltip "The last super admin can't be removed" when only one remains. An unknown email gives the inline error "No account uses {email}. Ask them to sign in once, then add them here." plus "Copy sign-in link".
- Verdict: A 3/2, D 3/2. D won: no invite path (invites are org-scoped); the list exists in code, so fix its order and **investigate why it rendered empty for the seeded super admin**; "Added by" only if stored.

**Licence `/licence`** (super admin)
- Purpose: install the licence that turns on paid extensions. First action: drop the licence file.
- Layout: `ScopeStrip`, title "Licence", subtitle "Your licence turns on paid extensions. igni is made by Ignite Ember; they send you the licence file." A secondary header button "Get a licence ↗" (URL from config; hidden if unset). A status block: "You're on the free plan. igni works without a licence; the extensions below need one." or "Licensed to {licensee} until {date}". A `CardGrid` of extensions, each with a name, one line of description, a status chip (Off / On until {date} / Expired), and seats used/allowed when licensed: CodeIndex "Search and index your git repositories", Artifacts "Shareable pages made by agents", Fleet "A cloud workspace for each person", Factory "Build and fine-tune your own models", Autopilot "Scheduled and unattended agent runs". **Check these descriptions against the module READMEs before shipping.** A `DropZone` for the licence file installs on drop. A "Paste the contents instead" disclosure has an empty textarea. Caption: "To renew, install the new file. Extensions pick it up within a minute; nothing restarts."
- Verdict: A 3/3, D 3/3, understood in 5s (by both). D won: the pale button was Primer's disabled state, not a colour inconsistency; no "Learn more" without real docs.
- Changes: remove the Message column (show a message only when it differs from the default).

**Extensions `/services`** (super admin)
- Purpose: approve extensions that connect to this server. First action: approve a pending extension, or copy the server address.
- Layout: `ScopeStrip`, title "Extensions", subtitle "Extensions such as Fleet and CodeIndex connect to this server when they start. Approve only the ones you started yourself." A faint line: "Anyone who can reach this server can ask to connect; nothing works until you approve it." A `CardGrid` of extensions: name, status (Waiting for approval / Approved / Revoked), the thumbprint in monospace (kept on pending cards), and the licence state ("Licensed" / "Not licensed: it will connect but stay off"). A disclosure "How to check an extension is yours" with 3 steps and a docs link. Approve opens `ConfirmDialog` "Approve {name}?", showing the thumbprint large, a required checkbox "This matches the thumbprint in {name}'s log", and what approval grants. `PageEmpty`: "No extensions yet" / "Start an igni extension (for example Fleet) with this server's address and it will wait here for your approval." with "Copy server address" and the link "Which extensions does my licence include?". Keep the button name `Approve App {name}` wherever e2e uses it (verify which page; it may be the app detail page).
- Verdict: A 1/1, D 1/1. D won: no toggle to block self-registration; say registration is harmless and make approval deliberate; "Extensions", not "Connected modules".

**Service detail `/services/:clientId`** (not in shots): reskin into `DetailSection`s; Revoke and Remove keep their confirms.

**Edit pages** (`groups/:id/edit`, `groups/:id/entries/new|:entryId/edit`, `inference/nodes/:nodeId/edit`): reskin only, as `PageShell` + `DetailSection`s + a sticky footer with Cancel / Save. Keep `data-testid="content-editor"` and `edit-route`, and keep Monaco recoloured from the tokens.

## 6. Delivery order

```mermaid
gantt
  dateFormat X
  axisFormat %s
  section Phase 0
  Branch, tokens, bridge, icons           :p0, 0, 2
  section Phase 1
  AppShell, Sidebar, AccountMenu, PageShell, kit :p1, 2, 5
  section Phase 2
  AuthShell pages                         :p2, 5, 7
  section Phase 3
  Dashboard, Welcome, Team, Groups        :p3, 7, 11
  section Phase 4
  Models / Model connections, Your account, API keys :p4, 11, 13
  section Phase 5
  Apps, Profiles, Run commands, Background access, Agent limits :p5, 13, 16
  section Phase 6
  Compliance + Retention, Server pages    :p6, 16, 19
  section Phase 7
  Remove Primer, octicons, styled-components :p7, 19, 20
```

1. **Phase 0, foundations.** `ui/theme.css`, `ui/primer-bridge.css`, `ui/Icons.tsx`, and theme switching. No visible page changes beyond the colours the bridge shifts.
2. **Phase 1, frame, nav and kit.** AppShell, the new Sidebar (section 3.1), AccountMenu, PageShell/FadeScroll, ScopeStrip, and every kit component from section 4, each with a unit test. Add the route aliases (`/models`, `/agent-limits`, the `/erasures` redirect).
3. **Phase 2, AuthShell pages.** Login, signup, reset, choose-password, cli-auth, authorize. Plus the server change: `signup` in `/auth/methods`.
4. **Phase 3, highest-traffic pages:** Dashboard, Welcome, Team, Groups, New group, Group detail.
5. **Phase 4:** Models / Model connections, Your account, API keys.
6. **Phase 5:** Apps (+ detail), Profiles, Run commands, Background access, Agent limits.
7. **Phase 6:** Compliance (with Retention, which brings the new retention and legal-hold UI), Organisations, Super admins, Licence, Extensions (+ detail), Server limits, and the edit pages. Plus the server change: audit event sentences and resolved names.
8. **Phase 7, cleanup.** Delete Primer, octicons, primitives, styled-components and the old page CSS, once `grep -r "@primer" portal/src` returns nothing. Regenerate the visual snapshots.

Each phase is one PR. Each must pass lint, unit tests and the portal e2e suite, and every commit carries the DCO sign-off.

## 7. What must not change

- **API calls:** every request, its path and its payload stay as they are. React Query keys and the client stay as they are. The only additions are `/auth/methods.signup`, the use of the existing retention and legal-hold endpoints, and audit sentences (later; there's a client-side fallback).
- **Routes:** every current path still resolves (section 3.3). New names are aliases or redirects. `returnTo` handling (`safeReturnTo`) and the `AuthRoute`/`ProtectedRoute` split stay untouched.
- **Test ids:** `data-testid` values `landed`, `landed-on-detail`, `protected`, `dashboard`, `welcome`, `login`, `landing`, `choose-password`, `edit-route`, `content-editor`.
- **Accessible names the e2e suite uses** (`portal/tests/e2e/*.spec.ts`). Keep them, or change them in the same PR as the spec:
  - Buttons: `Sign in`, `Sign in with email code instead`, `Send sign-in code`, `Send verification code`, `Verify`, `Continue`, `Create account`, `Send reset code`, `Reset password`, `Send invite`, `Create group`, `Save changes`, `Sign out everywhere`, `Continue to dashboard`, `Switch organization` (US spelling, regex `/Switch organization/i`), `Approve App {name}`, `Delete…`, `Cancel`, `This computer only`, `Cloud only`, `This computer and the cloud`, `Switch off the cloud`.
  - Links: `Forgot password`, `Create an account`, `Back to sign in`, `configuration`, `general`, `Default` (exact), `contractors` (exact).
  - Headings: `Welcome to igni`, `Dashboard`, `Enter verification code`, `Complete your profile`.
- **Structural guards:** exactly one `h1` per page (`headings.spec.ts`); no text cut off with no way to read the rest, and the sign-in footer on one line with "New to igni" (`polish.spec.ts`); no duplicate nav labels; the accessibility spec (axe) must pass in both themes.
- **Visual snapshots** (`visual.spec.ts-snapshots`, 10 routes × light/dark) are expected to change. Regenerate them in each phase's PR on Linux, never on macOS.
- **The CLIAuthPage hook order** (every conditional return comes after the last hook).

## 8. Scoreboard

| Page | Admin clarity | Designer clarity | Understood in 5s | Top problem |
|---|---|---|---|---|
| login | 4 | 4 | yes | GitHub look; disabled washed-out button; no host shown |
| signup | 4 | 3 | yes | Hidden 3-step flow; invitees create orphan orgs |
| welcome | 2 | 2 | no | Pushes a developer CLI install on every new person |
| dashboard | 2 | 2 | no | A wall of zeros with no next step |
| team | 4 | 3 | yes | Two invite forms and four stat cards push the list below the fold |
| groups | 2 | 2 | no | Never says what a group is; "Entries 0" is silently dangerous |
| groups/new | 3 | 3 | yes | "Empty group" (members get nothing) is preselected |
| group detail | 2 | 2 | no | Internal jargon (LoRA); "Where igni runs" buried; three save patterns |
| api-keys | 3 | 3 | no | Revoke fires with no confirm; "acts as you" buried |
| settings | 3 | 3 | no | Personal profile filed as org "Settings" |
| inference | 2 | 2 | no | Red "needs attention" with no cause; server-wide page under the org |
| apps | 2 | 2 | no | Defined by negation; JWK form before any explanation |
| vm-profiles | 1 | 1 | no | Four meanings of "Default"; jargon; instant saves grant internet |
| vm-commands | 2 | 2 | no | Root commands across many VMs with no confirm |
| vm-credentials | 2 | 2 | no | Purpose unclear; confusable with API keys |
| cloud-limits | 1 | 1 | no | Duplicate forms, four Saves, no "all organisations" warning |
| run-limits | 2 | 2 | no | Not in the nav; three names; "turn" undefined |
| erasures | 2 | 2 | no | Names retention and legal holds but offers neither control |
| compliance | 2 | 2 | no | Audit log of raw routes and UUIDs, clipped on the right |
| super-admins | 3 | 3 | no | No visible list of who holds the role; unconfirmed grants |
| licence | 3 | 3 | yes | Five rows saying "nothing"; module names unexplained |
| organisations | 3 | 3 | no | Domain auto-join rule hidden; domain removal unconfirmed |
| services | 1 | 1 | no | Never says what a service is; a security warning as the description |

Only 5 of 23 pages were understood in 5 seconds by both critics. The average clarity was 2.4/5 (admin) and 2.3/5 (designer).

---

# Part 2: the design language

The igni desktop app's look, read from `igni-app` (`clients/web/src/`). The portal's `portal/src/ui/theme.css` copies its tokens with the names unchanged.

Source: `igni-app` `origin/main`, `clients/web/src/`. Almost everything lives in one file,
`theme.css` (13,033 lines); the React page kit is `components/page/*`, `components/PageShell.tsx`,
`components/Sidebar.tsx`, `components/Toasts.tsx` + `components/toasts/*`, `components/Icons.tsx`.
Line numbers below are `theme.css` on origin/main.

The character in one line (theme.css header comment): *"Claude-chat-like — calm neutral surfaces,
one centered reading column … Brand accents: the igni icon's orange #EE6138."* Warm greys rather than
blue-greys, fills rather than borders, one accent used sparingly, no gradients on controls.

---

## 1. Colour tokens (`theme.css` :root L7–120, light L127–172, OS fallback L177–212)

Dark is the `:root` default; light applies via `[data-theme="light"]`, `[data-theme="auto"][data-os-prefers-light="1"]`,
and a first-paint `@media (prefers-color-scheme: light) :root:not([data-theme="dark"])` fallback.

| Token | Dark | Light | Role |
|---|---|---|---|
| `--bg` | `#262624` | `#faf9f5` | page canvas (also the sidebar — one continuous surface) |
| `--bg-surface` | `#30302e` | `#ffffff` | sections, panels, dialogs, toasts, and cards on the page |
| `--bg-nested` | `--bg-raised` (`#3a3a37`) | 60% `--bg-raised` in `--bg` (≈ `#f5f3ee`) | a card inside a section or panel (owner, 2026-12-05: "use different shades of gray for the card background and the group background"); hover `--bg-nested-hover` (5% `--fg` into `--bg-raised` / `--bg-raised`), icon tile `--bg-nested-tile` (`--bg-inset` / `--bg-surface`) |
| `--bg-raised` | `#3a3a37` | `#f1efe9` | hover fill, active nav row, active tab, count pills |
| `--bg-inset` | `#1f1f1d` | `#f1efe9` | inputs, selects, textareas |
| `--fg` | `#f0efea` | `#1f1e1c` | text; also the **primary button fill** |
| `--fg-muted` | `#b8b5ad` | `#64635d` | secondary text, descriptions, empty-state copy |
| `--fg-faint` | `#a5a49e` | `#64635f` | meta, section labels, icons (computed to pass WCAG AA, F138) |
| `--border` | `#4a4a45` | `#dedcd3` | control borders, dialog border |
| `--border-soft` | `#3d3d39` | `#e9e7df` | card/section hairlines, sidebar rule |
| `--scroll-thumb` | `#4a4a45` | `#b8b5ad` | scroll indicator |
| `--accent-blue` | `#6aa3f7` | `#0969da` | **focus ring** (`outline: 2px solid`, offset 2px), input focus border |
| `--success` | `#4cb05c` | `#1a7f37` | dots/fills |
| `--danger` | `#ef6a5a` | `#cf222e` | dots/fills/tints |
| `--warning` | `#d9a644` | (unchanged) | tints |
| `--*-text` | blue `#8eb9f9`, green `#7cc57f`, red `#f09393`, orange `#f5a088`, danger `#f28376` | blue `#085dc2`, green `#177332`, red `#be1f2a`, orange `#9d4025`, danger `#be1f2a` | the same hues **as text** — "one value for ink, one for paint" |
| `--shadow-pop` | `0 12px 40px rgba(0,0,0,.45)` | `0 12px 40px rgba(0,0,0,.14)` | the only shadow |

Notification category hues (L60–70 / light L162–171), one muted hue each, used for toasts and the
notification sheet: approval = accent (`#d4512a` light), failed = danger, connection `#cf9f5a`,
done `#7fb48a`, background `#8ba7d8`, people `#b39bd9`, update `#5fb3a8`, extension `#b7a78c`, notice `#a5a49e`.

Tints are always `color-mix(in srgb, <hue> N%, transparent)` — 6% (chips), 7%/13% (secondary button rest/hover),
10% (icon hover), 12–14% (danger/warn tints). No hand-picked tint hexes.

## 2. The accent `#EE6138` and how it is used

Tokens: `--igni-orange #ee6138`, `--igni-orange-hover #f18160`, `--accent #ee6138` (same in both themes),
`--igni-red #dc2626`, `--igni-gradient` (135deg orange→red), `--igni-gradient-soft` (10%/6% wash).

The accent is **not** the primary-button colour. Primary buttons are `--fg` on `--bg` (the page's inverse,
like Claude). The accent appears only where something is *live, on, or needs you*:

- `.ui-switch[aria-checked="true"]` fill (L5244)
- live dots / running step markers / spinners' leading edge (`.activity-live-dot` L3094, `.step-marker.state-live` L2996, spinner `border-top-color` L6754)
- the "Needs you" notification hue (`--notify-hue-approval`)
- selection outlines in a few rich views (L2870 etc.)
- the update banner: `--igni-gradient-soft` wash + 35% orange bottom rule (`.update-banner` L845)
- the solid gradient only on tiny badges: `.ui-progress-fill` L5332, `.chip-status-count` L7054
- links inside facts use `--accent-orange-text` (accent at 4.0:1 is too faint for text)

`var(--accent` appears 167 times, the gradient 6 — almost all outlines, dots and small fills. Rule for the portal:
**the brand mark and "on/live/needs attention" states get orange; actions stay neutral.**

## 3. Typography (`theme.css` L72–92, body L228)

- Families: `--font-ui: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif`;
  `--font-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace`. No web fonts.
- Body: `font-size: var(--text-lg)` (14px), `line-height: 1.65`, antialiased.
- Scale (nine steps, "collapsed by role"): `--text-2xs 10` · `xs 11` · `sm 12` · `md 13` · `lg 14` · `xl 17` · `2xl 20` · `3xl 30` · `4xl 42`.
- Roles: page title `.page-title` 17px/700; entity hero title `.entity-hero-title` 20px/600, `letter-spacing -0.01em`;
  dialog title 17px/700; card name `.entity-card-name` 13px/600; section label `.detail-section-head` 11px/700 UPPERCASE
  `letter-spacing .08em` `--fg-faint`; sidebar section `.sidebar-section` 11px/600 uppercase `.06em`; body copy in cards 12px `--fg-muted`;
  meta 11px `--fg-faint`; buttons 12px/500.
- Weights in use: 500 (controls), 600 (names, active nav), 700 (titles, section labels, badges). Mono for identifiers only
  (`.detail-pill`, `dd.is-mono`, agent paths).

## 4. Spacing and radius (`theme.css` L94–117)

- Spacing scale: `--space-1 2` · `2 4` · `3 6` · `4 8` · `5 10` · `6 12` · `7 14` · `8 16` · `10 20` · `12 24` · `16 32`.
  Common pairings: card padding `12px 14px` (`.ui-card`) or `14px` (`.entity-card`); row gaps 8px; list gaps 4px; grid gap 10px.
- Radius: `--radius-sm 8px` (inputs, small buttons, nav rows, tabs) · `10px` (default button, glyph tiles) ·
  `--radius 12px` (cards, notification cards) · `--radius-lg 18px` (entity cards, sections, dialogs) · `--radius-pill 999px` (chips, counts) · `4px` (hero-chip, inline code).
- Layout widths: `--sidebar-w 260px`, chat column `--col 768px`, page measure `min(900px, 100%)` with `16px 18px` padding (`.page-measure` L5999).

## 5. Elevation

Flat by default. Surfaces separate by **fill step** (`--bg` → `--bg-surface` → `--bg-raised`), not by shadow or border.
A card never shares its container's shade: on the page it is `--bg-surface`, inside a `DetailSection` or `Panel` it is
`--bg-nested`, a step lighter in dark and, since the section is white in light, a step back towards the page there. Cards
read `--card-bg`, `--card-bg-hover`, `--card-border-hover` and `--card-tile-bg`, which `kit.css` sets per context, so a
new card kind gets this by using them instead of a surface token. A nested card's hover border is `--border`, since
`--border-soft` is nearly its own fill in dark.
`.entity-card` has a *transparent* border that becomes `--border-soft` only on hover (L9003, comment: "Soft filled cards, no border —
the fill alone separates them … A border on every card … is what made the grid feel busy"). The single shadow `--shadow-pop`
is reserved for things that float: dialogs, toasts, menus. Overlay scrim `rgba(0,0,0,.5)` (`.overlay` L5517).

## 6. Page frame (`PageShell.tsx`, `page/FadeScroll.tsx`, `page/TopBlur.tsx`, `.page*` L5612–6010)

- `.app-header` (L961) floats absolutely over the main column, ~58px tall, transparent; the breadcrumb trail is portaled into it
  next to the sidebar toggle (`.header-crumbs`), truncating rather than wrapping.
- A page (`.page`) sits under the header (`top: 58px`), full pane, `--bg` background.
- `.page-head` (L5842): flex row, same centred column as the content (`width: min(900px,100%)`, `padding: 6px 18px 12px`),
  title left, controls right, **no rule under it** ("the chat has none").
- `.page-measure`: the content column, `min(900px,100%)`, centred, `16px 18px`.
- **Fade rule** (`FadeScroll`, owner rule): pages with a header row keep the header fixed and content scrolls and fades under it
  (`fade-scroll-chrome` measured into `--fade-chrome-h`, a `TopBlur` stack of layered blurs); header-less pages scroll under the
  app header itself, like the chat. `FADE_REST_SHIFT = 24px` — at rest the fade sits 24px lower and slides up as you scroll.
  `scrollbar-gutter: stable both-edges` keeps the header and content on one axis.
- Escape goes back one crumb (`PageShell` keydown handler).
- Loading: `.page-loading` — one quiet centred line, `min-height: 46vh`, 12px `--fg-faint`; skeletons only when the shape is known (`CardGridSkeleton`).

## 7. Navigation / sidebar (`Sidebar.tsx`, `.sidebar*` L370–530)

- 260px, **same `--bg` as the content**, divided only by a 1px `--border-soft` right rule; collapses with `margin-left: -260px` over `.18s ease`.
- Top cluster: a plain-text "New chat" row (no box), then `.sidebar-links` — `nav aria-label="Sections"`, rows `gap: 1px`, padding `6px 8px 0`.
- `.sidebar-link`: flex row, 16px icon slot in `--fg-faint`, label 13px `--fg-muted`, padding `6px 10px`, radius 8px.
  Hover → `--bg-raised` + `--fg`. **Active → `--bg-raised` fill, `--fg`, weight 600** — no coloured bar, no accent.
- `.sidebar-section`: 11px uppercase `--fg-faint` label ("Sessions").
- Account lives in `.sidebar-footer` at the bottom (menu rises upward), not at the top.

## 8. Buttons (`page/Button.tsx`, `.button*` L9618–9757; legacy `.btn*` L5427 same look)

One `<Button variant size icon chevron busy active>` component. 32px tall (`sm` 28px), padding `0 12px` (`sm` `0 10px`),
radius 10px (`sm` 8px), 12px/500, no border, no gradient, transitions `.12s ease` on background/colour/opacity.

| Variant | Rest | Hover |
|---|---|---|
| `primary` | `--fg` fill, `--bg` text (inverse) | `color-mix(--fg 86%, --bg)` |
| `secondary` (default) | `color-mix(--fg 7%)` soft fill | 13% |
| `danger` | transparent, `--danger-text` | `color-mix(--danger 14%)` |
| `icon` | 28px (or 32 `md`) round, transparent, `--fg-faint` | 10% fill, `--fg`; `.is-danger` → red tint |
| legacy `quiet` / `warn` | transparent muted / orange text | 10% / warning 14% |

Disabled `opacity .45`, busy `opacity .7` + spinner replaces the lead icon, focus `2px --accent-blue` outline offset 2.
A card's action is always the 28px icon button (`.card-action`); "added" state is a quiet green check.

## 9. Inputs and forms (`.ui-select`, `.ui-textarea`, `.panel-input`, `.ui-field` L5181–5293)

- Controls: `--bg-inset` fill, 1px `--border` (`--border-soft` for `.panel-input`), radius 8px, 13px text, padding `7px 10px`.
  Focus: border → `--accent-blue`, plus `:focus-visible` outline. Textarea `min-height 72px`, `line-height 1.5`.
- `.ui-field`: column, gap 6px — `.ui-label` 12px/600 `--fg`, control, `.ui-hint` 11px `--fg-muted`, `.ui-error` 11px `--danger-text`
  (comment: "a form that rejects input without saying why is the one people abandon").
- `.ui-switch` 30×17 pill, `--border` off, **orange on**, 13px white knob, `.14s`; a switch is a `role="switch"` button that applies immediately (no Save).
- `.ui-check` inline checkbox row, 13px.

## 10. Cards, lists, tables

- `.ui-card` (L298): column, gap 10px, padding `12px 14px`, `--bg-surface`, 1px `--border-soft`, radius 12px.
- `.entity-card` (`page/EntityCard.tsx`, L9003): borderless filled tile, radius 18px, padding 14px; optional `.entity-glyph`
  (neutral square, a shade darker, 10px radius — "not a per-name colour"); name 13px/600; desc 12px muted 2-line clamp;
  chips row of `HeroChip`; `.entity-card-foot` 11px faint plain words ("never coloured"); hover → `--bg-raised` + soft border.
  `.card-grid` 2 columns, gap 10px, 1 column under 760px. `--stacked` variant for horizontal shelves (250px, `translateY(-1px)` on hover, off under reduced motion).
- `.detail-section` (`page/DetailSection.tsx`, L9760): the settings/detail block — `--bg-surface`, radius 18px, padding `12px 14px`, **no border**;
  head is an 11px uppercase faint label + optional count pill + right-aligned actions.
- `.detail-facts` (`DetailFacts.tsx`): two-column `dl`, `dt` faint, `dd` muted, `is-mono` for ids, links in `--accent-orange-text`.
- `.entity-hero` (`EntityHero.tsx`): detail-page header — glyph, 20px/600 title, chip row, bottom `--border-soft` rule.
- `.page-tabs` / `.page-tab` (`PageTabs.tsx`, L8899): text tabs 12px/600 `--fg-faint`; **active = `--bg-raised` pill**, not an underline; count in a raised pill.
- Lists: `.ui-list` column gap 4px; `.ui-item` rows padding `6px 8px`, radius 8px, hover `--bg-raised`.
- Tables: only `.ui-table` (`width:100%; border-collapse; 12px`) — the app has no data-grid look; it prefers cards and rows.
  For the portal's genuinely tabular data (members, audit trail, keys) the consistent translation is: no outer box, no zebra,
  faint 11px header, hairline `--border-soft` row separators, row hover `--bg-raised`, 12–13px cells, actions as icon buttons.

## 11. Status chips and badges

- `.hero-chip` (L9579): 11px/500 `--fg-muted` on `color-mix(--fg 6%)`, radius 4px, padding `1px 7px` — the default neutral tag.
- `.detail-pill`: mono 11px on `--bg-raised`, pill; `.is-flagged` → danger text on 12% danger tint.
- `.ui-badge`: pill, 11px/700, padding `2px 6px`.
- `.chip` (L1206): 30px pill header control, `--bg-surface`, `--border-soft`, 12px muted.
- Status is expressed as **a 5px dot + plain word** (`.dot.connected` = `--success`), or a tinted pill with `--*-text`
  ink — never a solid saturated fill with white text.
- Counts: `.detail-section-count` / `.page-tab-count` — raised neutral pill, tabular numerals ("The brand gradient is not a count's colour").

## 12. Empty states (`page/PageEmpty.tsx`, `.page-empty` L9307)

Centred column, `min-height: 46vh`, padding `24px 8px`: title 14px/700 `--fg`, hint 12px `--fg-muted` (wraps at 60ch, inline
`code` chips), optional action below with 12px gap. The hint says what to do next; it is content, not chrome (`.ui-empty` comment).

## 13. Toasts and banners (`Toasts.tsx`, `toasts/ToastCard.tsx`, `.ncard*` L4310, `.toasts` L4481)

- Bottom-right stack, `right 16px`, width `min(360px, 100vw-32px)`, gap 8px.
- A toast is an `.ncard`: 32px category badge (icon on 14% hue wash + 22% inset ring), title 13px/600, one-line body 12px muted
  (ellipsis), meta line 11px faint dot-separated with the category name in its hue; `--bg-surface` with a radial 11% hue glow in the
  top-left corner, `--border-soft`, `--shadow-pop`, radius 12px. Prominent (needs you) = filled badge, hued edge, primary button.
- Buttons in notifications are promises: they name the concrete target and exist only while it does (owner rule).
- Banners: `.update-banner` — full-width thin strip, 12px muted text, soft gradient wash, 35% orange bottom rule, orange-text link.

## 14. Dialogs (`.overlay` / `.dialog` L5517–5610)

Scrim `rgba(0,0,0,.5)`, fade-in `.16s`; dialog `min(560px,94vw)`, max-height 86vh, `--bg-surface`, 1px `--border`, radius 18px,
`--shadow-pop`, padding 22px, entrance `dialog-pop .18s cubic-bezier(.2,.9,.3,1.2)` (scale .96 + 6px rise). Title 17px/700,
sub 13px muted, actions row gap 8px. Larger feature panels use `.drawer` (`min(620px,94vw)`, fixed 82vh) or a full page.

## 15. Icons (`components/Icons.tsx`)

Hand-drawn inline SVG on a 16×16 viewBox, `fill: none; stroke: currentColor; strokeWidth: 1.6; round caps/joins`
(some glyphs 1.3–2). Default 16px; colour inherits, normally `--fg-faint`, `--fg` on hover/active. "UI chrome never uses emoji glyphs."
Brand mark: the igni cat on its coral tile (`assets/igni-icon.svg`, `FlameIcon`); the eyeless mark outside the desktop icon.

## 16. Motion

Hover/colour `.12s ease`; switch `.14s`; overlay fade `.16s`; sidebar slide and dialog pop `.18s`; toast in `.24s cubic-bezier(.2,.8,.2,1)`
(10px rise + .98 scale), badge pop `.36s` with slight overshoot, toast out `.16s ease-in`. Hover lifts are ≤1px. Every transform
animation is switched off under `prefers-reduced-motion`.

## 17. Tone of copy

Plain, short, second person, sentence case; says what a thing does and what happens next. Labels are concrete nouns
("Sessions", "Needs you"); meta is "plain words, spaced, never coloured"; empty states give the next step; errors say why.
Section labels are quiet uppercase; page titles are one or two words. No exclamation marks, no emoji.

---

## What the portal uses today

**Stack** (`portal/package.json`, `src/main.tsx`, `src/App.tsx`): `@primer/react ^39.0.0-rc`, `@primer/octicons-react`, Primer
primitives CSS (`primitives.css` + `functional/themes/light.css` + `dark.css`) imported in `main.tsx`, `ThemeProvider colorMode="auto"`
+ `BaseStyles` in `App.tsx`; also `styled-components` (Primer peer), `@visx/*` charts, Monaco, react-query, react-router.

**Depth of Primer**: 136 Primer import statements across ~107 `.tsx` files (no `sx` props). Most used: `Stack` 86, `Text` 80,
`Button` 56, `Banner` 48, `FormControl` 45, `TextInput` 41, `PageHeader` 28, `Blankslate` 21, `Label` 19, `ConfirmationDialog` 14,
`Heading` 13, `Spinner` 13, `DataTable`/`Table` 12, `ActionList`/`ActionMenu` 11, `Select` 10, `Textarea` 9, `Breadcrumbs` 7,
`Dialog` 6, plus one-offs (`UnderlineNav`, `SegmentedControl`, `SelectPanel`, `ToggleSwitch`, `Pagination`, `PageLayout`, `NavList`).
46 distinct octicons. ~1,424 lines of own CSS across 18 files, written against Primer variables (`--base-size-*` 53,
`--fgColor-muted` 39, `--borderColor-default` 35, `--borderRadius-medium` 23 …) with GitHub hex fallbacks (`#1f2328`, `#d1d9e0`),
plus a stray old brand orange `#F97316`.

**What the screenshots show** (23 pages): it reads as GitHub, not igni. White canvas with blue-grey bordered boxes everywhere
(stat cards, every section, every table); GitHub-green filled primary buttons ("Send invite", "Make key", "New profile",
"Create organization"), which disabled turn pale mint; blue links, blue org avatar and blue active-nav bar; solid green "Active" and
grey "Invited" labels, outlined red "Internet"/"error" labels; underline tabs with an orange underline (the only brand trace besides the
cat on login). Layout: an 18-item sidebar in four groups with an identity card at the top; content full-width to ~960px with no
measure, page titles with octicon prefixes on some pages and not others; inline create-forms stacked above the list on Team, API keys,
Apps, Commands, Licence; long explanatory paragraphs at full width; Cloud limits/Turn limits are rows of bare inputs with a Save per
block and "Not changed yet." status lines; the audit table overflows horizontally (Outcome column cut off); empty states vary
(centred Blankslate on Services/VM credentials/Apps, a bare sentence on Erasures/VM profiles' Apps); Welcome mixes a 17px body
paragraph with grey boxed code rows.

**Distance from the app**
- *Component library*: total — the app has no Primer; it is plain React + its own CSS classes and a ~15-component page kit.
- *Tokens*: different families of everything — cool GitHub greys vs warm Claude greys; blue focus/links vs neutral + orange "live";
  green primary vs inverse primary; borders everywhere vs fill-separated surfaces; 6px radii vs 8/10/12/18; Primer type ramp vs the 9-step 10–42px scale.
- *Layout*: Primer `PageLayout` + full-width content vs the app's floating header, 900px centred measure, fade-under-header and bottom-anchored account.

**Porting options**
1. *Re-theme Primer (thin layer over Primer)* — override Primer's functional variables (`--bgColor-*`, `--fgColor-*`, `--button-primary-*`,
   `--borderRadius-*`) with app values. Cheap (one CSS file) and instantly warmer, but Primer's structure stays: bordered boxes,
   underline tabs, Label/Banner/Blankslate/DataTable shapes, PageHeader spacing. It would look like "GitHub in beige", not like the app.
2. *Reuse the app's CSS tokens and classes, own components* — copy the token block and the page-kit/ui-* rules (buttons, fields,
   switch, sections, entity cards, chips, empty, dialog, toast, sidebar, page frame) into `portal/src/ui/theme.css` and write the
   portal's small component set over them (`Button`, `PageShell`/`PageHead`, `FadeScroll`, `DetailSection`, `DetailFacts`, `EntityCard`,
   `HeroChip`/`StatusDot`, `Field`/`Input`/`Select`/`Switch`, `PageEmpty`, `Dialog`/`ConfirmDialog`, `Toast`, `Table`, `Tabs`, `Menu`).
3. *Replace Primer with another library* (Radix/shadcn etc.) — a second foreign vocabulary to re-skin; no gain over option 2.

**Recommendation: option 2 — replace Primer with a portal-owned kit built from the app's tokens and classes, migrated page by page.**
Reasons: (a) the target *is* the app's CSS, so copying its tokens and class rules is the shortest path to a faithful match, and keeps
the two products from drifting (ideally later extracted into a shared `@igni/ui` CSS package both import); (b) the app's kit is plain
CSS + tiny React components with no runtime dependency, so it drops into the portal's Vite/React 19 build as-is; (c) Primer usage is
broad but shallow — `Stack`/`Text`/`Heading` (~180 of the imports) become divs/classes mechanically, and `Button`, `TextInput`,
`FormControl`, `Select`, `Textarea`, `Blankslate`, `Label`, `Banner` map 1:1 onto app equivalents; (d) the costly pieces are few and
known — `DataTable` (members, audit, keys), `ActionMenu`/`ActionList` (row menus, org switcher), `ConfirmationDialog`/`Dialog`,
`SelectPanel` — and can be rebuilt once; (e) dropping Primer also drops `styled-components` and Primer's CSS, shrinking the bundle.
Sequence: (1) add `ui/theme.css` + kit, switch the shell (sidebar, header, page frame, fade) and remove `ThemeProvider`/primitives
CSS last; (2) as a bridge, map Primer's functional variables to the app tokens so un-migrated pages already sit in the warm palette;
(3) migrate pages in order of traffic (Dashboard, Team, Groups + detail, Inference, Settings, then the rest); (4) delete Primer and
octicons (replace with the app's 16px 1.6-stroke SVG set) when the import count reaches zero. Keep visx charts and Monaco; re-colour
them from the tokens.

---

# Part 3: what the implementation found

Branch `redesign/portal-claude-ui`. The checks below were read from the server code; the portal copy says what the code does.

## Confirmed against the server

- **Group membership.** Each person is in exactly one group (`uq_org_group_members_user_one_group`); putting someone in a group moves them out of the old one. There is no union. People are placed in Default lazily, only when they are in no group (on their first pack fetch, or when an admin opens the groups list); removing someone from a group, or deleting the group, sends them back to Default. A group with no entries gives its members nothing: it does not fall back to Default. The Groups help line and the empty-group warnings say exactly this.
- **Resend invite.** There is no resend endpoint, and inviting an address that already has a pending invite returns 409. Resend therefore withdraws the invite (`DELETE /portal/team/{invited id}`) and invites again with the same role, which sends a fresh email and link. Cancel is the same delete, behind a confirmation.
- **Super admins list empty.** `GET /portal/super-admins` lists users whose row has `is_super_admin`. Under the portal auth bypass (the demo stack), the synthetic user is treated as super admin per request, but its row is created by `UserDB.ensure_exists`, which never sets the flag, so the page unlocks and the list is empty. On a real install the list is correct. There is no "added at" or "added by" field, so the spec's "Added {date}" column is not built.
- **Sign-up open/closed.** `/auth/methods` has no sign-up flag (the spec's server ask), so "Create an account" is always shown, as the spec allows until it lands. Sign-up is limited by claimed domain on the server.
- **Change password.** `POST /auth/change-password` exists, but the portal has never called it and this branch adds no API use, so Your account shows the sign-in method only.

## Not confirmed (TODO before shipping)

- [ ] **Licence extension descriptions.** CodeIndex, Artifacts and Fleet match their READMEs. Factory is carried in the licence but nothing enforces it yet. Autopilot has no code or README in the repo, so "Scheduled and unattended agent runs" is unbacked: confirm with the owner before the Licence card grid uses it.
- [ ] **Models status for members.** `/portal/inference` is admin-only, so a member's Models page and Home tile say "Only admins can see whether the model is answering" instead of the read-only status the spec wants. A member-readable status needs a server change.
- [ ] **Team groups column.** `/portal/team` does not return each member's group, so the spec's Groups column is not shown.
- [ ] **Audit sentences.** Built client-side (`components/compliance/auditSentence.ts`) from the server's route templates; the server ask for real sentences and resolved names stands. The audit API has no date-range or person filter, so Activity filters by result and target only.
- [ ] **Organisations' cloud time.** The spec's read-only "Cloud time this month" column needs each organisation's quota usage, which `/deployment/organizations` does not return; the per-organisation quota inputs were removed from Server limits.

## Tokens: what the portal adds to ui-css

`@ignite-ember/ui-css` (^0.2.4) is imported once in `main.tsx` and supplies igni's tokens and base classes. `ui/theme.css` keeps only what it lacks; each is a candidate to move into ui-css:

- **The light theme.** ui-css has dark fallbacks only, because inside the app the host pushes live values. A standalone page needs both themes.
- **Tokens:** `--accent`, `--igni-gradient-soft`, `--warning-text`, `--radius-md` (the app's 10px button corner), `--sidebar-w`, `--measure`, `--control-h`, `--control-h-sm`, `--header-h`, `--ease-quick`, `--ease-pop`, the feed hues `--notify-hue-*`, and the rank hues `--rank-*` (gold, blue, purple, teal, neutral; both themes).
- **Classes in `ui/kit.css`** that ui-css lacks: the app's page kit (`.button--*`, whose primary is the inverse of the page, where ui-css's `.btn-primary` is the extension gradient; `.page-*`, `.detail-section*`, `.page-empty*`, `.tab`, `.hero-chip`, `.count-pill`), the page model (`.panel-group*`, `.panel-shelf`, `.panel-grid`, `.card*`, `.header-tabs`, `.page-search*`, `.ncard*` feed rows, `.setting-row*`), and `.rank-pip`, `.rank-chip`, `.checklist*`, `.tiles`, `.scope-strip`, `.radio-card*`, `.segmented`, `.drop-zone`, `.code-block`, `.callout`, `.auth-*`, `.sidebar*`.
- `--inset-top` stays at ui-css's own standalone fallback (0px).

## Final structure (owner-approved consolidation, 2026-12-01)

This supersedes the navigation table in Part 1 §3.1. One kind of thing per page; any split is header tabs kept in `?tab=`; every page has one `h1` equal to its nav label.

| Nav (org) | Route | Tabs (`?tab=`) | Who |
|---|---|---|---|
| Home | `/dashboard` | — | everyone |
| Team | `/team` | all / admins / members / password / invited / deactivated | everyone (actions admin) |
| Groups | `/groups` | yours / builtin / **limits** (Agent limits, admin) | everyone |
| Models | `/models` | — | everyone |
| Apps | `/apps` | — | org admin |
| Extensions | `/extensions` | all / enabled / not-enabled | org admin (a super admin acting in the organisation too) |
| Cloud workspaces | `/cloud-workspaces` | profiles (admin) / commands / access | everyone (members: commands, access) |
| Activity & compliance | `/compliance` | activity / access / data-requests / retention | org admin |

| Nav (Server · all organisations) | Route | Tabs |
|---|---|---|
| Organisations | `/organisations` | — |
| Super admins | `/super-admins` | — |
| All extensions | `/services` | installed / available / **licence** |
| Models & limits | `/inference` | connections / limits |

Your account (`/settings`, account menu) has tabs account / keys (API keys) / everyone (Everyone's keys, admin).

**Agent limits** went to Groups: `org_run_quotas` is one row per organisation and reaches igni in each member's group pack (`RunLimitsEntry`), for local and cloud sessions alike, so Cloud workspaces would have implied it only limits the cloud.

**Old addresses** redirect (`components/layout/MovedTo.tsx`, keeping the query and hash): `/vm-profiles` → `/cloud-workspaces?tab=profiles`, `/vm-commands` → `?tab=commands`, `/vm-credentials` → `?tab=access`, `/agent-limits` and `/run-limits` → `/groups?tab=limits`, `/api-keys` → `/settings?tab=keys`, `/erasures` → `/compliance?tab=retention`, `/licence` → `/services?tab=licence`, `/cloud-limits` → `/inference?tab=limits`.

**Extensions are two pages, never mixed** (owner, 2026-12-04). The organisation's Extensions (`/extensions`, `/extensions/:clientId`) is strictly the organisation in the switcher, for its admin and for a super admin alike: what the server offers it, *New*, its own Enable / Disable, what an extension is and what enabling it allows. It shows nothing of the server or of other organisations — no registrations or thumbprints, licences, "Enabled in N organisations", revoking for every organisation, priority, or where the service runs — and asks for none of it. Server › All extensions (`/services`, `/services/:clientId`, super admin) is the deployment's side: registrations waiting for approval with their thumbprints, approved ones ("Approved for this server") with how many organisations enabled them, linking to which on an extension's page, each with its own **Disable** for that organisation alone (owner, 2026-12-05: "How can I revoke for a single organization then?"), revoking ("for the whole server") and removing, revoked ones, the priority order, the service's address and registration, and the Available and Licence tabs. Home's waiting registrations, held updates and licence warnings link there.

### What the final round did

- The consolidation above; tab pages are thin parents (`CloudWorkspacesPage`, `ModelsAndLimitsPage`, `SettingsPage`, `GroupsPage`, `ServicesPage`) that hand a `PageFrame` (title + header tabs) to the tab's own page.
- The app's actual components: the sidebar foot is the app's AccountChip and `.dropdown.account-menu` (Signed in as, Appearance with the cycling theme toggle, then Your account, help links, Delete account, Sign out as a secondary button); no igni mark in the sidebar (only the favicon and the signed-out pages); text inputs are the app's `.panel-input` exactly; menus tick the chosen row at the far end with small-capital section labels.
- Consistency: one title-row height on every page; the server scope line sits in the floating header row so titles do not move; every page has a one-line subtitle; form pages keep the column's left edge; one card layout (tile beside the name) everywhere including Home's steps and Welcome; every empty state has a glyph; no link-blue chips; plain words (Server default, steps, Password, Admin / Member).
- `ui/legacy.tsx`, `ui/legacyIcons.tsx`, their CSS, `StatCard` and the `react-is` dependency are gone.
- No native `<select>` anywhere: `ui/Select.tsx` is the app's picker (a field-shaped trigger and the app's `.control-menu` list, chosen row ticked), a select-only combobox opening a listbox, keyboard-operable, written with `<option>` children like a native select. Tests pick through `test/chooseOption.ts`.
- The sidebar's hairline runs the page's full height while the sidebar stays sticky; rank pips sit on the tile's corner edge, clear of the initials; the account menu's Appearance label uses the rows' own type.
- One focus treatment for fields (the border turns orange-text and thickens to a ring, no browser outline on top); buttons, tabs, menu rows and card links keep the single blue keyboard ring. Every input and picker trigger is one height, disabled or not.
- A fixed app shell, as in the app: signed in, the window never scrolls (body locked, no overscroll), the sidebar is a fixed full-height column, and the content pane (`.shell-main`) is the only vertical scroller, contained so it never bounces the frame; inner scrollers (menus, pickers, dialogs, tables, shelves) contain their own scroll. A new page starts at the pane's top and the pane takes focus, so PageUp/PageDown/Space work at once. Signed-out pages still scroll the window. E2E `fullPage` shots grow the viewport to the pane first (`portal/tests/e2e/pane.ts`, which waits for the pane's height to settle).
- The breadcrumbs (and the server scope line) sit in the page's centred column at one step up the type scale, fixed in the header while the pane scrolls; crumbs, title, tabs and cards share one left edge at every width (checked at 900, 1280, 1440, 1920).
- Every dialog was opened and checked in light and dark (add people, new / delete profile, register app, add / remove connection, create / revoke key, sign out everywhere, delete account, copy Default, create / rename organisation, add super admin, move someone into a group, remove a member).
- Checked by eye from screenshots of every route and tab, light and dark, at 1440×900.

## Home uses what the portal has (2026-12-01)

Owner: "the dashboard could have been way more helpful. We have a ton of information and we just do not use it at all." Home now reads from the GET endpoints the portal already calls; no server change. Where the server does not send a number, it is left out rather than estimated.

**Header tabs** (`?tab=`, `components/home/homeTabs.ts`). Org admin: Overview · Usage · People & access · Cloud & models. Super admin adds Extensions & licence · Server. Member: Overview · Usage. The Overview tab carries the Needs-you count; a tab a role does not get falls back to the Overview.

| Tab | What it shows | From |
|---|---|---|
| Overview | **Needs you**, only while something waits (else one line, "Nothing needs you"): app/extension workspace requests pending; model connections degraded or unreachable with the server's reason; exports in progress (`requested`, `handed_out`) and workspaces waiting to be deleted (`scheduled`, `erasing`); invites older than 7 days; temporary passwords not changed (`must_change_password`); API keys expiring within 14 days (yours by name, others together). Super admin also: extensions waiting for approval, held extension updates, licence warnings and a clock behind, server warnings. Each row has one button naming its target. Then **at-a-glance tiles** (usage, people, cloud workspaces, models, licence days left for a super admin), each linking to its tab; **recent activity** (last 8, a run of the same act folded into "· N times", Activity's sentences); the **setup checklist**. | `vm-profile-requests`, `inference`, `orgs/{id}/exports`, `orgs/{id}/erasures`, `team`, `api-keys`, `clients`, `held-updates`, `licence/notice`, `deployment/notices`, `audit-events?limit=8` |
| Usage | Totals (tokens with read/written, requests, days used of 30, busiest day), a hand-drawn SVG trend (tokens as the app's orange line over a soft area, faint grid, the latest day emphasised, requests as bars on the same days, hover readout), and for the team the busiest people (rank pips, 30-day tokens from the team list) and usage by group. You / Team toggle; an admin starts on Team. | `usage?days=30&scope=…`, `team`, `group-memberships` |
| People & access | Used igni in the last 7 days of those who joined, invited, password not set, rank mix (each a link to its Team tab); API keys in use and the ones expiring within 14 days with owners. | `team`, `api-keys` |
| Cloud & models | Each profile with the groups, people and apps on it (a group or app without one uses the default), "Over server limits" when `within_caps` is false; app spaces against the smaller of the org's and the server's limit; background access count and how many are not picked up. Each model connection with its chip (Connected / Having trouble / Not checked yet / Failed) and reason. | `orgs/{id}/vm-profiles`, `group-memberships`, `orgs/{id}/space-quota`, `vm-credentials`, `inference` |
| Extensions & licence | Licence holder; each paid module's state chip, days left (valid: "Expires in", grace: "Read-only in"), the band ("Up to N people"), and the registration's state when one matches. | `licence`, `clients` |
| Server | Organisations and their people, server-wide model health, workspace and agent-turn limits, whether this org's profiles fit, and the server's warnings as sentences. | `deployment/organizations`, `inference`, `vm-caps`, `run-caps`, `orgs/{id}/vm-profiles`, `deployment/notices` |
| Member Overview | Their own key expiries (Needs you), their 30-day usage tile, their group (description, tools & agents, where igni runs, model, people in it), their keys, and the desktop app. | `usage?scope=personal`, `me/group` + `groups` (members may read the list), `api-keys` |

**Setup checklist** (Home and Welcome, `components/home/SetupChecklist.tsx`): steps still to do first, each with an empty circle and its one action ("Connect a model ›"); the desktop app as each person's step (info mark, "Each person", Download ↗, not counted); done steps last, dimmed, with a filled green check and "Done". The head says "2 of 3 done". Once every countable step is done it folds to one line, "Setup complete", with "Show steps".

**Each section reads on its own** (`homeQueries.ts`, keys shared with the other pages), with a skeleton while loading, "Could not load … · Try again" on failure and a calm empty state, so one failing endpoint costs one card. Needs you names the sources it could not check. Super-admin endpoints are never asked for by anyone else.

**Left out for lack of data**

- Most-used models: `/usage` has no per-model breakdown.
- Cloud time used against the monthly quota: `vm-quota` stores `awake_vm_seconds_per_month` but it is not measured or enforced yet, so neither a used figure nor a meter is shown. `run-quota` is a per-turn limit, not a quota with usage, so it appears only as the server's agent-turn limit.
- People counted against the licence band: `/licence` gives the band (`users`) but not the count it is checked against; only "Up to N people" is shown (an over-band warning still arrives through `licence/notice`).
- Licence warnings for an org admin who is not a super admin: they cannot act on them (the shell's banner still shows them).
- "Password not set" on the demo stack: its image predates `must_change_password` on `/team`; the item appears on a current server.
- A member's model status: `/inference` is admin-only (unchanged from Part 3).

**Checked**: unit tests for every mapping (`homeData.test.ts`, `setupSteps.test.ts`, `SetupChecklist.test.tsx`) and the page by role and tab (`DashboardPage.test.tsx`); 79 hand-written mutants against them, 77 killed, the 2 survivors equivalent (a super-admin gate behind a query that is already disabled for others, and the Server tab gate behind `useTabParam`'s own fallback). Screenshots light and dark per role and tab at 1440, and at 900.

## Still to do on this branch

- [x] **Visual baselines** (`portal/tests/e2e/visual.spec.ts-snapshots`) regenerated in the Linux Playwright container; the e2e suites (hermetic, accessibility, polish, functional against the API) run green.
- [ ] Server-sent problem text still says "node" ("The node rejected our credentials"); the wording lives in the server, not the portal.
- [ ] Below about 640px the fixed 260px sidebar leaves the page too little room (every page, not only Home); the shell has no narrow layout yet.
- [ ] The CLI sign-in organisation picker (`auth/CLIAuthPage.tsx`) still uses the older `entity-card` row.
