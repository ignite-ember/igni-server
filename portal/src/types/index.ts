// ─── Usage ──────────────────────────────────────────────────────────

export interface UsageDataPoint {
  date: string
  input_tokens: number
  output_tokens: number
  total_tokens: number
  request_count: number
}

// ─── User ───────────────────────────────────────────────────────────

// ─── Inference nodes ────────────────────────────────────────────────

/**
 * Where a node came from. The two are operated differently — a
 * configured node changes by editing config and redeploying, a
 * registered one by whatever started the cluster — so the portal shows
 * which, to tell an operator where to go looking.
 */
export type NodeSource = 'static' | 'registered' | 'pinned'

/**
 * Whether a node is answering.
 *
 * ``unknown`` means we have not managed to probe it yet. It is rendered
 * the same amber as ``degraded`` rather than getting a fourth colour:
 * somebody asking "is my cluster up?" is not helped by grey.
 */
export type HealthState = 'healthy' | 'degraded' | 'unreachable' | 'unknown'

export interface NodeHealth {
  state: HealthState
  /** Written for a person: "No response within 3s", not a status code. */
  detail: string | null
  latency_ms: number | null
}

/**
 * The node's own gauges, from its `/metrics` endpoint.
 *
 * `running` differs from `in_flight` whenever igni is not the GPU's only
 * client — someone calling it directly, or another service sharing it —
 * and where they disagree the node is right. Every field is optional
 * because not every node is vLLM; absent means "could not ask", never
 * "zero".
 */
export interface NodeMetrics {
  running: number | null
  waiting: number | null
  kv_cache_percent: number | null
  /** hits / queries over the node's lifetime — whether sticky routing pays off. */
  prefix_cache_hit_percent: number | null
  /** Sequences discarded and redone for want of KV blocks. */
  preemptions: number | null
}

/** Who serves a backend: the customer's own (or anything OpenAI-compatible), or a cloud's. */
export type BackendKind =
  'openai' | 'azure_openai' | 'vertex_openai' | 'anthropic' | 'bedrock' | 'vertex_anthropic' | 'azure_anthropic'

/** How requests to a backend are authenticated. Each kind offers its own set. */
export type AuthMethod =
  | 'none'
  | 'api_key'
  | 'ambient'
  | 'managed_identity'
  | 'client_secret'
  | 'impersonate'
  | 'service_account_key'
  | 'assume_role'
  | 'access_keys'

/** A setting an auth method needs — not secret, shown back in the portal. */
export type AuthSetting = 'client_id' | 'tenant_id' | 'service_account' | 'role_arn' | 'external_id' | 'access_key_id'

/** The API a backend speaks, and so the endpoint its models are served on. */
export type Wire = 'openai' | 'anthropic'

/** One method a kind offers: the settings it needs (not secret) and where its secret goes. */
export interface AuthMethodInfo {
  method: AuthMethod
  settings: AuthSetting[]
  /** Settings it takes but does not need, such as a role's external ID. */
  optional: AuthSetting[]
  secret: 'api_key' | 'credential' | null
  /** Signs as the server itself: offered for shared connections only. Absent from a server before per-organisation connections. */
  server_identity?: boolean
}

/** Whose a model connection is: every organisation's, or one organisation's own. */
export type ConnectionScope = 'shared' | 'organization'

/** A kind and its methods, from the server's own table — the first is its default. */
export interface BackendKindInfo {
  kind: BackendKind
  wire: Wire
  methods: AuthMethodInfo[]
}

export interface NodeStatus {
  id: string
  /** What the admin called it; absent from an older server, where the id is the name. */
  name?: string
  base_url: string
  kind: BackendKind
  /** Every id this node answers to: the base model, plus any LoRA adapters. */
  models: string[]
  multimodal: boolean
  source: NodeSource
  in_flight: number
  max_concurrent: number
  utilization: number
  health: NodeHealth
  metrics: NodeMetrics | null
  /** Registered nodes only; a configured node has no heartbeat to be late on. */
  last_seen_seconds_ago: number | null
  registered_at: number | null
  /**
   * Set when an operator took this node out of rotation. The node is
   * still listed — a switch whose subject disappears cannot be switched
   * back — so this is what tells the two states apart.
   */
  drain: NodeDrain | null
  /** Absent from a server before per-organisation connections, where every connection is shared. */
  scope?: ConnectionScope
  /** The owning organisation; null for a shared connection. */
  owner_org_id?: string | null
}

/** A super admin's read-only view of every organisation's connections, and the deployment's own backends. */
export interface InferenceOverview {
  organisations: { org_id: string; name: string; connections: NodeStatus[] }[]
  /** Static config and self-registered GPU nodes: they serve every organisation. */
  deployment: NodeStatus[]
}

export interface NodeDrain {
  by: string
  by_email: string | null
  at: string
  reason: string | null
}

/** One model's own settings on a connection; null takes the connection's default. */
export interface ModelSettings {
  model: string
  /** False: switched off, its settings kept. Null: on. */
  enabled: boolean | null
  multimodal: boolean | null
  max_output_tokens: number | null
  /** Its requests at a time, within the connection's. Null: only the connection's limit. */
  max_concurrent: number | null
  /** How long Claude keeps its prompt cache; a Claude connection only. Null: five minutes. */
  prompt_cache_ttl?: '5m' | '1h' | null
}

/** What an own server's model listing reported of one model; null where it said nothing. */
export interface DetectedLimits {
  model: string
  /** The longest reply the server says the model may write. */
  max_output_tokens: number | null
  /** The prompt and reply together the server says it holds. */
  context_length: number | null
}

/** A node an admin added by hand. The api_key is never returned. */
export interface PinnedNode {
  /** The id the server gave it: the name chosen plus a random suffix, or the id typed before names. */
  node_id: string
  /** What the admin called it; absent from an older server, where the id is the name. */
  name?: string
  base_url: string
  /** The models it serves; a model with `enabled: false` in `model_settings` is listed but switched off. */
  models: string[]
  /** What an own server listed when last asked, served or not; null when never asked (always, for a cloud). */
  discovered_models?: string[] | null
  /** What that listing reported of each model's limits; absent from an older server. */
  detected_limits?: DetectedLimits[]
  /** Requests at a time: the default for each of its models. */
  max_concurrent: number
  multimodal: boolean
  /** The longest reply a request may ask of it; null (or absent) leaves each model to what its server reported. */
  max_output_tokens?: number | null
  /** How long Claude keeps a prompt cache for its models; null (or absent) is five minutes. Claude only. */
  prompt_cache_ttl?: '5m' | '1h' | null
  /** Each served model's own settings; a model left out has none. */
  model_settings?: ModelSettings[]
  enabled: boolean
  has_api_key: boolean
  kind: BackendKind
  region: string | null
  project: string | null
  model_ids: Record<string, string>
  auth: AuthMethod
  auth_settings: Partial<Record<AuthSetting, string>>
  /** Whether a credential is stored — never what it is. */
  has_credential: boolean
  scope?: ConnectionScope
  owner_org_id?: string | null
}

/**
 * A partial edit of a node added here. Absent leaves a field alone; an
 * empty `api_key` or `credential` clears it, and an absent one keeps the
 * stored secret, which is never sent back.
 */
export interface PinnedNodeUpdate {
  base_url?: string
  models?: string[]
  max_concurrent?: number
  multimodal?: boolean
  /** Null leaves each model to what its server reported. */
  max_output_tokens?: number | null
  /** Null goes back to five minutes. */
  prompt_cache_ttl?: '5m' | '1h' | null
  /** Replaces every model's own settings; an empty list clears them. */
  model_settings?: ModelSettings[]
  enabled?: boolean
  region?: string
  project?: string
  model_ids?: Record<string, string>
  auth?: AuthMethod
  auth_settings?: Partial<Record<AuthSetting, string>>
  api_key?: string
  credential?: string
}

export interface PinnedNodeInput {
  /** The name chosen; the server gives the connection its own id. */
  node_id: string
  /** The organisation it is added to: a super admin may name any; absent is the caller's own. */
  org_id?: string
  base_url?: string
  models: string[]
  /** Each served model's own settings; a model left out takes the connection's defaults. */
  model_settings?: ModelSettings[]
  api_key?: string
  /** An own server: everything its /models listed, served or not. */
  discovered_models?: string[]
  /** An own server: the limits its listing reported. */
  detected_limits?: DetectedLimits[]
  /** The defaults for each of its models. */
  max_concurrent?: number
  multimodal?: boolean
  /** Absent leaves each model to what its server reported. */
  max_output_tokens?: number
  kind?: BackendKind
  region?: string
  project?: string
  model_ids?: Record<string, string>
  auth?: AuthMethod
  auth_settings?: Partial<Record<AuthSetting, string>>
  credential?: string
}

/** An address to ask what it serves, before adding it as a node. */
export interface NodeProbeRequest {
  base_url: string
  api_key?: string
}

/**
 * What an address turned out to be, when asked directly.
 *
 * ``reachable: false`` arrives as a 200 with a reason, not an error:
 * "I could not reach that" is a successful answer to "what is here?".
 */
export interface NodeProbeResult {
  reachable: boolean
  models: string[]
  /** The limits the listing reported, for each model that reported any; absent from an older server. */
  detected?: DetectedLimits[]
  detail: string | null
  latency_ms: number | null
  /**
   * It answered, but refused without a token — the likely outcome of
   * pasting a vLLM node started with `--api-key`, which protects `/v1`.
   */
  needs_credentials: boolean
}

/** A connection before it is added: where it is and how it signs in (`POST /inference/nodes/draft/test`). */
export interface ConnectionDraft {
  kind: BackendKind
  base_url?: string
  api_key?: string
  region?: string
  project?: string
  auth?: AuthMethod
  auth_settings?: Partial<Record<AuthSetting, string>>
  credential?: string
}

/** One model a provider listed, by the id it is called with. */
export interface ListedModel {
  id: string
  display_name: string | null
}

/** Whether the provider said which models it offers. */
export type ListingState = 'listed' | 'not_listable' | 'failed'

/** What is known of the credentials after a connection test. */
export type CredentialCheck = 'accepted' | 'refused' | 'obtained' | 'not_checked'

/** What testing a draft connection came to: its listing, its credentials, whether anything answered. */
export interface ConnectionCheck {
  listing: ListingState
  credentials: CredentialCheck
  /** True when something answered, false when nothing did, null when nothing was asked. */
  reachable: boolean | null
  models: ListedModel[]
  detected: DetectedLimits[]
  detail: string | null
  latency_ms: number | null
}

/** How a one-token request to one model went. */
export type ModelTestOutcome = 'ok' | 'not_found' | 'no_access' | 'bad_credentials' | 'unreachable' | 'other'

export interface ModelTestResult {
  /** The provider's own id that was tested. */
  model: string
  outcome: ModelTestOutcome
  latency_ms: number | null
  status_code: number | null
  /** The provider's own message, without addresses or secrets. */
  message: string | null
}

export interface InferenceStatus {
  nodes: NodeStatus[]
  total_in_flight: number
  total_capacity: number
  utilization: number
  /**
   * Whether this deployment accepts self-registration at all. Without
   * it, "nothing has registered" and "registration is switched off" look
   * identical, and they call for completely different fixes.
   */
  registration_enabled: boolean
  heartbeat_interval_seconds: number
}

/** GET /portal/inference/models: every model id the nodes serve, for choosing one. */
export interface AvailableModels {
  models: string[]
  /**
   * The ones served on /v1/chat/completions: what a group's model can route
   * to, since only a chat-completions request may name no model. Absent
   * from an older server.
   */
  chat_completions?: string[]
}

export interface OrgSummary {
  id: string
  slug: string
  display_name: string
  role: 'admin' | 'member'
}

/** POST /portal/organizations. */
export interface CreateOrgRequest {
  display_name: string
  domains: string[]
}

/** POST and PATCH /portal/organizations: the organisation as it now is. */
export interface OrgChanged {
  id: string
  slug: string
  display_name: string
}

/** DELETE /portal/organizations/{id}. */
export interface DeleteOrgResponse {
  message: string
}

/** DELETE /portal/me. */
export interface DeleteAccountResponse {
  message: string
}

export interface UserMe {
  user_id: string
  email: string | null
  full_name: string | null
  created_at: string | null
  role?: 'admin' | 'member'
  pending_email?: string | null
  auth_provider?: 'email' | 'google' | 'oidc' | 'scim'
  org_id?: string | null
  org_slug?: string | null
  org_display_name?: string | null
  organizations?: OrgSummary[]
  /** Owns the install: creates organisations, makes other super admins. */
  is_super_admin?: boolean
}

/** POST /v1/cli/token. The page forwards only `handoff_code`; the CLI redeems it. */
/** A session from /sign-in, /sign-in-with-code or /change-password. */
export interface SignInResponse {
  access_token: string
  /** The account holds an admin-issued password: every route but /change-password refuses until it is replaced. */
  password_change_required?: boolean
}

export interface CLITokenResponse {
  access_token: string
  handoff_code: string
}

// ─── Super admins ───────────────────────────────────────────────────

/** An organisation as a super admin sees it: what it is and what it owns. */
export interface DeploymentOrg {
  id: string
  slug: string
  display_name: string
  domains: string[]
  members: number
  /** Starts waiting for room now, from the last snapshot; null while it is stale, absent from a server before 0.15.0. */
  waiting?: number | null
}

export interface SuperAdmin {
  user_id: string
  email: string | null
  full_name: string | null
}

// ─── Licence ────────────────────────────────────────────────────────

/** The paid modules a licence can name (`app.services.licence.Module`). */
export type LicensedModule = 'codeindex' | 'docchain' | 'fleet' | 'factory' | 'autopilot'
export type LicenceState = 'valid' | 'grace' | 'read_only' | 'unlicensed'
export type LicenceKind = 'commercial' | 'evaluation'

/** One paid module that needs attention, in a sentence anybody can act on. */
export interface LicenceWarning {
  module: LicensedModule
  state: LicenceState
  message: string
}

/**
 * What everybody signed in is told (`GET /portal/licence/notice`): the
 * banner, and whose licence this is. `customer` and `licence_id` are
 * null with no verified licence; older servers leave them out. `clock`
 * is set while the system clock is behind a time the deployment has
 * already seen, at which the licence is then evaluated.
 */
export interface LicenceNotice {
  warnings: LicenceWarning[]
  customer?: string | null
  licence_id?: string | null
  clock?: string | null
}

/** One module's standing under the installed licence (`ModuleStatus`). */
export interface LicenceModuleStatus {
  module: LicensedModule
  state: LicenceState
  reason: string | null
  licence_id: string | null
  customer: string | null
  kind: LicenceKind | null
  users: number | null
  expires: string | null
  read_only_from: string | null
  days_left: number | null
  message: string | null
}

/** The installed file and each module's standing, as a super admin sees it (`GET /portal/licence`). */
export interface LicenceOverview {
  path: string
  /** A file is installed, good or not. */
  installed: boolean
  /** Why there is no usable licence, when there is none. */
  problem: string | null
  licence_id: string | null
  customer: string | null
  kind: LicenceKind | null
  issued: string | null
  /** Set while the system clock is behind a time the deployment has already seen. */
  clock?: string | null
  modules: LicenceModuleStatus[]
}

/**
 * One paid module's count against its band, as the module last reported it
 * (`GET /portal/licence/seats`). A module that never reported is absent.
 */
export interface LicenceSeatReport {
  module: LicensedModule
  /** The people counted against the band in the licence's term. */
  people: number
  /** The band the module checks against; null: no band. */
  band: number | null
  over_band: boolean
  grace_ends: string | null
  term_start: string | null
  client_id: string
  reported_at: string
}

export interface LicenceSeatsResponse {
  modules: LicenceSeatReport[]
}

// ─── Registered clients ─────────────────────────────────────────────

/** `platform`: Fleet's gateway and node agents, approved by a super admin like a service. */
export type RegisteredClientKind = 'service' | 'app' | 'platform'
export type RegisteredClientState = 'pending' | 'approved' | 'revoked'

/**
 * A service or app that registered itself with this install.
 *
 * `thumbprint` identifies the key it registered with. The service
 * prints the same value in its own log, and a super admin compares the
 * two before approving: a match means the registration came from the
 * service they deployed and not from somebody else on the network.
 */
export interface RegisteredClient {
  client_id: string
  kind: RegisteredClientKind
  name: string
  base_url: string
  redirect_uris: string[]
  thumbprint: string
  state: RegisteredClientState
  created_at: string
  decided_at: string | null
  /** What it ships to people's machines; `null` until it uploads one. */
  extension: ServiceExtensionSummary | null
  /** A newer version that asks for more, waiting for a super admin. */
  held_version?: string | null
  /** How many organisations approve it for themselves; absent from an older server. */
  approved_organisations?: number
}

/** The calendar period a usage budget counts over, in UTC. */
export type BudgetPeriod = 'day' | 'month'

/** A budget with what was used of it in the period now running; a null limit counts nothing. */
export interface ModelBudget {
  model: string
  period: BudgetPeriod
  /** Input plus output tokens. */
  max_tokens: number | null
  max_requests: number | null
  used_tokens: number
  used_requests: number
  resets_at: string
  /** Who last changed it; absent from an older server, null once they are gone. */
  updated_by?: string | null
  updated_at?: string
}

/**
 * PATCH /portal/orgs/{org_id}/model-budgets: one model's budget for one
 * period. A limit sent is set, or removed as null; one left out is kept.
 * A budget left with neither limit is removed.
 */
export interface ModelBudgetChange {
  model: string
  period: BudgetPeriod
  max_tokens?: number | null
  max_requests?: number | null
}

/** GET /portal/orgs/{org_id}/model-budgets. */
export interface ModelBudgets {
  org_id: string
  budgets: ModelBudget[]
  updated_by: string | null
  updated_at: string | null
}

/** Who a shared connection is available to. */
export type AvailableTo = 'all' | 'chosen'

/** The extension a service ships, as the list of services shows it. */
export interface ServiceExtensionSummary {
  extension_id: string
  version: string
  name: string
  description: string
  published_at: string
}

/** One of the plugin's own agents, under the extension's namespace. */
export interface ExtensionPluginAgent {
  file: string
  name: string
  description: string
}

/** An agent the extension overrides, as its own file defines it while it runs. */
export interface ExtensionAgentOverride {
  agent: string
  file: string
  description: string
  exclusive: boolean
  when: string | null
}

export interface ExtensionPluginSkill {
  name: string
  description: string
}

export interface ExtensionPlugin {
  agents?: ExtensionPluginAgent[]
  agent_overrides?: ExtensionAgentOverride[]
  skills?: ExtensionPluginSkill[]
}

/** A whole prompt an extension brings: `main`, `plan_mode`, `agent:<name>`. */
export interface ExtensionImpactOverride {
  target: string
  /** Its sections; an agent's `frontmatter` is implied. */
  sections: string[]
  exclusive: boolean
  when: string | null
}

/** One change an extension makes to a prompt. */
export interface ExtensionImpactEdit {
  target: string
  op: 'append' | 'insert' | 'replace'
  /** The section replaced, or inserted against. */
  section: string | null
  position: 'before' | 'after' | null
  /** The new section's name, for an insert or an append. */
  name: string | null
  when: string | null
}

/** What an extension changes in igni, read off its manifest by igni server. */
export interface ExtensionImpact {
  extension_id: string
  name: string
  version: string
  prompt_overrides: ExtensionImpactOverride[]
  prompt_edits: ExtensionImpactEdit[]
  anchors: string[]
  commands: string[]
}

/** An edit that would land nowhere, and whose override leaves it out. */
export interface ExtensionDropped {
  claim: string
  reason: string
  by: string
}

/** Two or more extensions claiming one thing, and who has it by priority. */
export interface ExtensionCollision {
  claim: string
  extensions: string[]
  /**
   * The highest in the priority order. `null` only for an exclusive
   * override a higher extension's edits switched off, with no other
   * override left — then nobody holds the whole prompt.
   */
  winner: string | null
  /** The extensions that lost something in it. */
  losers: string[]
}

/** One thing an extension does not get, and why — `lower priority than <extension>`. */
export interface ExtensionSwitchedOff {
  claim: string
  reason: string
}

export interface ExtensionReview {
  impact: ExtensionImpact
  unknown_targets: string[]
  igni_commands: string[]
  collisions: ExtensionCollision[]
  /** What it does not get, and why. */
  switched_off: ExtensionSwitchedOff[]
  /** Its edits another extension's override leaves out. */
  dropped: ExtensionDropped[]
  /** Other extensions' edits its own overrides leave out, by extension. */
  drops_others: Record<string, ExtensionDropped[]>
}

/** One extension in the priority order. */
export interface ExtensionPriorityEntry {
  extension_id: string
  name: string
  service: string
}

/**
 * The super admin's priority order of extensions, highest first,
 * deployment-wide. The higher one wins every collision; prompt edits
 * stack and extensions' hooks are asked in it.
 */
export interface ExtensionPriority {
  entries: ExtensionPriorityEntry[]
  /** Who set it; empty while it is the order services were approved in. */
  set_by: string
  set_at: string | null
}

/**
 * Everything the extension would put on people's machines.
 *
 * `manifest` is the whole manifest as the service sent it, so it is read
 * defensively (see `lib/extensionManifest`): any key may be missing.
 */
export interface ServiceExtensionDetail extends ServiceExtensionSummary {
  sha256: string
  manifest: Record<string, unknown>
  plugin: ExtensionPlugin
  /** Its impact on igni and every collision it is in. */
  review?: ExtensionReview | null
}

/** One registration, with its extension in full. */
export interface RegisteredClientDetail extends RegisteredClient {
  extension_detail: ServiceExtensionDetail | null
  /** The held version and what it adds, if one is waiting. */
  held_update?: HeldExtensionUpdate | null
  /** The organisations that enabled it for themselves; absent from an older server. */
  enabled_in?: EnabledOrganisation[]
}

/** An organisation that enabled an extension for itself. */
export interface EnabledOrganisation {
  org_id: string
  slug: string
  display_name: string
}

/** One thing a held version asks for that the approved version did not. */
export interface AddedGrant {
  kind: string
  /** The kind in words: "Network egress", "Secret", "Prompt section". */
  label: string
  /** What is asked for: a host, a path, a tool's name, `main#rules`. */
  item: string
  /** What the approved version had, where this widens something it had. */
  was: string | null
}

/**
 * An approved service's upload that asks for more than the approved
 * version. Machines keep receiving `approved_version` until a super
 * admin approves this one; rejecting it discards it.
 */
export interface HeldExtensionUpdate {
  client_id: string
  service: string
  extension_id: string
  name: string
  approved_version: string | null
  version: string
  sha256: string
  uploaded_at: string
  comparison: { wider: boolean; added: AddedGrant[] }
}

/** What a registered client is asking a person to sign in to. */
export interface AuthorizationAsk {
  client_name: string
  organisations: { org_id: string; name: string }[]
}

// ─── Team ───────────────────────────────────────────────────────────

export type TeamRole = 'admin' | 'member'
export type TeamMemberStatus = 'active' | 'invited' | 'deactivated'

export interface TeamMember {
  id: string
  user_id: string
  email: string
  full_name: string | null
  role: TeamRole
  status: TeamMemberStatus
  total_requests: number
  total_tokens: number
  /** Input the prompt cache served them over the 30 days; null when no provider reported its cache. Absent from an older server. */
  cache_read_tokens?: number | null
  /** Input the prompt cache stored for them over the 30 days; null when no provider reported a write. */
  cache_write_tokens?: number | null
  /** The input of their requests whose provider reported its cache: what `cache_read_tokens` is a share of. */
  cache_reported_input_tokens?: number | null
  last_active: string | null
  joined_at: string
  /** Still holds a temporary password an admin issued: has not signed in and chosen their own. */
  must_change_password?: boolean
}

/**
 * The answer to POST /portal/team/invite.
 *
 * ``invite_url`` is always populated, not only when email is off: it is
 * not a secret — the invite is claimed by signing up with the invited
 * address, so the link is derivable from the address alone — and an
 * admin who would rather send it over Slack should not have to
 * reconstruct it.
 *
 * ``emailed`` is false when this deployment has no SMTP relay, which is
 * a supported configuration. Passing the link on is then the admin's
 * job, and the UI has to say so rather than claiming a message was
 * sent.
 */
export interface InvitedMember extends TeamMember {
  invite_url: string
  emailed: boolean
}

export interface TeamMemberList {
  members: TeamMember[]
  total: number
}

/** The answer to POST /portal/team/accounts: the temporary password is in this response and nowhere else. */
export interface CreatedAccount extends TeamMember {
  temporary_password: string
  invitation_converted: boolean
}

/** The answer to POST /portal/team/{id}/reset-password: shown once, and every session they held has ended. */
export interface MemberPasswordReset {
  user_id: string
  temporary_password: string
  tokens_valid_after: string
}

// ─── Groups ─────────────────────────────────────────────────────────

/** What a group can hold. Mirrors app/services/portal/entry_kinds.py; lib/entryKinds.ts describes each. */
export type EntryKind =
  | 'agents'
  | 'skills'
  | 'commands'
  | 'workflows'
  | 'rules'
  | 'output-styles'
  | 'hooks'
  | 'tools'
  | 'mcps'
  | 'plugins'
  | 'scripts'
  | 'settings'

/**
 * The format an entry's content is in. Not a choice: igni's loaders honour
 * exactly one per kind, and anything else is dropped rather than rejected.
 */
export type ContentType = 'markdown' | 'json' | 'yaml' | 'javascript' | 'python' | 'shell'

/**
 * Brand overrides a group's people see in the igni client.
 *
 * Every field is optional and every unset one falls back to what igni
 * ships, so a theme that sets only `accent` leaves the rest alone. The
 * server validates all of it: colours must be hex, and `brand_mark`
 * must be a base64 `data:` URI — not a URL, because the desktop
 * client's CSP only allows images from `data:`.
 */
export interface GroupTheme {
  accent?: string | null
  danger?: string | null
  success?: string | null
  brand_name?: string | null
  brand_mark?: string | null
}

export interface OrgGroup {
  id: string
  org_id: string
  name: string
  description: string | null
  /**
   * Which model this group's people get when they do not name one —
   * usually a LoRA adapter. Null means the deployment default, whatever
   * the chosen node advertises first.
   */
  default_model: string | null
  /**
   * Brand overrides for this group's people. Null is igni's palette,
   * which is every group that has not set one.
   */
  theme: GroupTheme | null
  /**
   * The group seeded with what igni ships. One per org, and the one
   * people usually mean when they copy a group.
   */
  is_default: boolean
  /**
   * Where igni runs for this group's people: on their computers, in
   * their cloud VM, or either, as each person chooses in the desktop
   * app. Optional because a server older than the field leaves it out,
   * and that means `local_and_cloud` — what every group did before.
   */
  mode?: GroupMode
  /**
   * Whether the group's people may switch igni into unchecked mode, where
   * every tool call runs with no check at all. Off by default; optional
   * because a server older than the field leaves it out, which means off.
   */
  allow_unchecked?: boolean
  created_by_user_id: string
  created_at: string
  updated_at: string
}

/** Where igni runs for a group's people (`org_groups.mode`). */
export type GroupMode = 'local' | 'cloud' | 'local_and_cloud'

/** One tier rule of a group's approval settings: the agent requests it matches get its tier (0 to 3). */
export interface ApprovalTierRule {
  /** A permission category (`shell_execute`), or a `Tool` / `Tool(pattern)` rule. */
  match: string
  tier: number
}

/** A group's approval settings: GET and PUT /portal/groups/{group_id}/approvals (docs/group-approvals.md). */
export interface GroupApprovalSettings {
  /** In order; the first rule a request matches gives its tier. */
  tiers: ApprovalTierRule[]
  /** From which tier a decision has to be signed on a phone; null is never. */
  require_signed_from_tier: number | null
  /** The DocChain project requests are published to; null keeps them on the computer. */
  docchain_project: string | null
  /** Who decides: user ids of people in the organisation. */
  approvers: string[]
}

export interface OrgGroupDetail extends OrgGroup {
  member_count: number
  entry_count: number
  /** How many of its people use igni in the cloud now; only the single-group read counts it. */
  cloud_member_count?: number | null
}

export interface OrgGroupList {
  // The list endpoint counts members and entries for each group, and
  // both are shown — on the row, and when picking a group to copy.
  groups: OrgGroupDetail[]
  total: number
  offset?: number
  limit?: number
}

export interface OrgGroupMember {
  id: string
  group_id: string
  user_id: string
  added_by_user_id: string
  added_at: string
  email: string | null
  full_name: string | null
}

export interface OrgGroupMemberList {
  members: OrgGroupMember[]
  total: number
}

export interface OrgGroupEntry {
  id: string
  group_id: string
  kind: EntryKind
  entry_name: string
  content: string
  content_type: ContentType
  enabled: boolean
  created_by_user_id: string
  created_at: string
  updated_at: string
  source_url: string | null
  source_ref: string | null
  source_subdir: string | null
  /**
   * Agents only: which model this one runs against. Null falls back to
   * the group's default, then the deployment's.
   */
  model: string | null
  /** The group's main agent, igni itself: edited and reset, never deleted. */
  is_main?: boolean
  /** Main agent only: the agents it may call, by name. Null is all of the group's. */
  agents?: string[] | null
}

/**
 * POST /portal/groups/{id}/entries.
 *
 * The server tells an absent key from a null one, so the source fields
 * ride along only for plugins and `model` only for an agent that names one.
 */
export interface CreateOrgGroupEntryRequest {
  kind: EntryKind
  entry_name: string
  content: string
  content_type: ContentType
  enabled: boolean
  source_url?: string | null
  source_ref?: string | null
  source_subdir?: string | null
  model?: string
}

export interface OrgGroupEntryList {
  entries: OrgGroupEntry[]
  total: number
  /**
   * After a create or update: anything worth saying about what was just
   * written, such as a mistyped tool name. The write still succeeded.
   */
  warnings?: string[]
}

/** One approved extension, and whether this group's people get it (off by default). */
export interface GroupExtension {
  extension_id: string
  name: string
  description: string
  service_url: string
  enabled: boolean
}

/** One named secret as the portal sees it: its name and who set it when, never its value. */
/** A scheduled task or workflow in a cloud VM that runs with a secret by name. */
export interface SecretUsedBy {
  use_kind: 'scheduled_task' | 'workflow'
  use_name: string
  producer_kind: 'person' | 'app' | 'space'
  /** The person's address, the app's name or the space's external id. */
  producer_name: string
}

export interface NamedSecret {
  name: string
  updated_at: string
  /** The address of the person who last set it; null when an app set it. */
  updated_by: string | null
  /** The jobs that name it, as their VMs last reported. Absent on servers before 0.19. */
  used_by?: SecretUsedBy[]
  /** True when no workspace gets it and nobody can read it; absent for a normal secret, as are the next two. */
  sealed?: boolean
  /** The services a sealed one may be used by, by client id. */
  services?: string[]
  /** The systems it may be used with. */
  addresses?: EndpointAddress[]
  /** True when no level below may replace it. */
  locked?: boolean
}

export interface EndpointAddress {
  host: string
  port: number
}

/** A function package a service uploaded to this organisation. */
export interface OrganisationFunction {
  sha256: string
  name: string
  state: 'uploaded' | 'preparing' | 'ready' | 'failed'
  reason: string | null
  uploaded_at: string
  size: number
  handlers: string[]
  addresses: EndpointAddress[]
  secrets: string[]
  apt: string[]
  memory_mb: number
  timeout_s: number
}

export interface OrganisationFunctions {
  functions: OrganisationFunction[]
  /** An admin stopped every function of the service here. */
  stopped: boolean
  /** Systems its functions may reach though no sealed secret names them. */
  addresses: EndpointAddress[]
}

/** A service a sealed secret may name. */
export interface SecretService {
  client_id: string
  name: string
}

/** GET /portal/secret-services, /portal/orgs/{org}/secret-services. */
export interface SecretServices {
  services: SecretService[]
}

/** GET /portal/groups/{id}/secrets, /portal/apps/{id}/secrets, /portal/orgs/{org}/vm-profiles/{id}/secrets. */
export interface NamedSecretList {
  secrets: NamedSecret[]
  /** The levels that let no new normal secret in here; absent when none does. */
  sealed_only?: ('profile' | 'group')[]
}

export interface GroupExtensionList {
  extensions: GroupExtension[]
}

/** One extension approved for the server, with this organisation's own decision. */
export interface OrganisationExtension {
  client_id: string
  /** The service's name. */
  name: string
  service_url: string
  extension: ServiceExtensionSummary | null
  /** What its service may send people's agents beyond events. */
  service_grants: string[]
  approved: boolean
  decided_at: string | null
  /** Offered and never decided on here; absent from an older server. */
  new?: boolean
}

export interface OrganisationExtensionList {
  org_id: string
  extensions: OrganisationExtension[]
  /** Offered but not approved here. */
  awaiting: number
  /** Offered and never decided on here; absent from an older server. */
  new?: number
}

export interface OrgGroupSummary {
  id: string
  org_id: string
  name: string
}

/** The one group a person of the organisation is in. Everybody is in exactly one. */
export interface OrgGroupMembership {
  user_id: string
  group_id: string
  group_name: string
  is_default: boolean
}

export interface OrgGroupMembershipList {
  memberships: OrgGroupMembership[]
}

// ─── The cloud: apps, VM profiles, commands ─────────────────────────

/** An app: the organisation's other kind of producer, acting only as itself. */
export interface OrgApp {
  app_id: string
  client_id: string
  name: string
  owner_user_id: string | null
  owner_email: string | null
  thumbprint: string
  /** Null: the organisation's default VM profile. */
  vm_profile_id: string | null
  /** The group whose setup the app gets in place of its own; null is none. Optional: older servers leave it out. */
  group_id?: string | null
  group_name?: string | null
  /** How the tool calls in its workspaces are approved. Optional: older servers leave it out (ask). */
  approvals?: AppApprovalsMode
  /** The modes besides Ask (always open) the people using it may switch to. Optional: older servers leave it out. */
  user_modes?: AppUserMode[]
  created_at: string
}

/** `ask` a connected client, decide by the group's `rules`, or approve every call in the `sandbox`. */
export type AppApprovalsMode = 'ask' | 'rules' | 'sandbox'

/** igni's mode names: `dontAsk` (Strict), `plan`, `acceptEdits` (Accept edits), `bypassPermissions` (Auto). */
export type AppUserMode = 'dontAsk' | 'plan' | 'acceptEdits' | 'bypassPermissions'

export interface OrgAppList {
  apps: OrgApp[]
}

export interface VmPackages {
  apt: string[]
  pip: string[]
  npm: string[]
}

/** Everything a VM profile says, as an org admin writes it. */
export interface VmProfileSettings {
  name: string
  /** The most memory the VM may have: its size at boot. */
  memory_mib: number
  /** What it normally has; the node gives more, up to `memory_mib`, while it needs it. */
  normal_memory_mib: number
  /** What the node expects the VM to use, for placing it; null: the node's rule. */
  expected_memory_mib: number | null
  vcpus: number
  /** Null: never paused. */
  idle_before_pause_s: number | null
  packages: VmPackages
  setup_script: string | null
  /**
   * Apps and their spaces only: an app's VM not woken for this many days
   * has its memory, snapshots, volume and keys erased. Null: never.
   */
  erase_after_idle_days?: number | null
  /** The volume a new VM of this profile gets, in GiB. Absent: the platform's standard. */
  volume_gib?: number
  /** How far an org admin may grow one VM's volume, in GiB. Absent: the platform's standard. */
  volume_max_gib?: number
  /**
   * Whether a VM with the profile may reach the internet. False: only what
   * its node allows. A security grant; a node that may not grant it
   * (air-gapped, or without the capability) keeps the VM internal-only.
   */
  internet?: boolean
  /** With `internet`, the only hosts its workspaces reach; empty: the whole internet. Absent before 0.19. */
  egress_hosts?: EgressHost[]
  /** Whether app and space workspaces of the profile run Docker (root inside the workspace); a person's always do. */
  docker?: boolean
  /** Whether the people using its workspaces may open a terminal there; an app's users only when it is assigned to the app itself. */
  terminal?: boolean
  /** Whether they may browse and open the workspace's files; the agent's own work with files is unaffected. Absent: they may. */
  files?: boolean
  /** Seconds a paused VM stays in memory before it goes to disk; null: 300. At most the server's `max_pause_s`. */
  pause_max_s?: number | null
  /**
   * Dangerous guest paths the profile's layer may change. Only a super admin
   * adds one; an org admin may remove. Left out on a save: kept as it is.
   */
  privileged_paths?: string[] | null
}

/** A privileged path a layer build changed that the profile does not list, and the Debian package owning it (null: the setup script). */
export interface NeededPrivilegedPath {
  path: string
  package: string | null
}

/** The latest build of a profile's layer, as the cloud's gateway reported it. */
export interface LastLayerBuild {
  layer_id: string
  packages_version: string
  /** `building`: the layer is being built now; `started_at` and `step` say when and where it is. */
  state: 'ready' | 'failed' | 'building'
  at: string
  node: string | null
  dropped: string[]
  privileged_paths: string[]
  /** R5: it changed privileged paths the profile does not list; R3: another rule. */
  refused: 'R3' | 'R5' | null
  needs_privileged: NeededPrivilegedPath[]
  /** The build log's words on why it failed. */
  reason: string | null
  received_at: string
  /** The paths of a build refused for R5 the profile does not list yet: what waits for a super admin. */
  awaiting_approval: NeededPrivilegedPath[]
  /** When a build that is still running started, and the step it is in. */
  started_at?: string | null
  step?: string | null
}

export interface VmProfile extends VmProfileSettings {
  id: string
  is_default: boolean
  version: string
  packages_version: string
  within_caps: boolean
  created_at: string
  updated_at: string
  /** Null before the gateway reported a build. */
  last_build?: LastLayerBuild | null
  /** When its layer was last asked to be built again; null when never. */
  layer_rebuild_at?: string | null
}

export interface PlatformVmCaps {
  max_memory_mib: number
  max_vcpus: number
  max_idle_before_pause_s: number | null
  /** The largest volume a profile may let a VM grow to, in GiB. */
  max_volume_gib?: number
  /** The longest `erase_after_idle_days` a profile may have; null: no maximum. */
  max_erase_after_idle_days?: number | null
  /** The longest a profile may keep a paused VM in memory, in seconds. */
  max_pause_s?: number
  updated_at?: string | null
}

export interface OrgVmQuota {
  org_id: string
  /** The super admin's ceiling; null is the server's default. */
  awake_vm_seconds_per_month: number | null
  /** The organisation's own allowance, at most the ceiling; null is the ceiling. */
  own_awake_vm_seconds_per_month?: number | null
  server_default_vm_seconds_per_month?: number | null
  /** What is enforced; null is unlimited. */
  effective_vm_seconds_per_month?: number | null
  /** This month's is used up: new workspaces do not wake. */
  exhausted?: boolean
  enforced: boolean
  updated_at: string | null
}

/** The server's default awake allowance per organisation per month (GET/PUT /portal/awake-allowance). */
export interface ServerAwakeAllowance {
  awake_vm_seconds_per_month: number | null
  updated_at: string | null
}

/** The four limits on one agent turn; null leaves a value to the level below. */
export interface RunLimitsValues {
  max_tool_calls: number | null
  max_turn_seconds: number | null
  /** 0 is no ceiling. */
  max_turn_tokens: number | null
  detect_loops: boolean | null
}

/** The limits a turn runs under, every value decided. */
export interface EffectiveRunLimits {
  max_tool_calls: number
  max_turn_seconds: number
  max_turn_tokens: number
  detect_loops: boolean
}

/** GET /portal/run-caps. */
export interface PlatformRunCaps extends RunLimitsValues {
  effective: EffectiveRunLimits
  updated_by: string | null
  updated_at: string | null
}

/** GET /portal/orgs/{org_id}/run-quota. */
export interface OrgRunQuota extends RunLimitsValues {
  org_id: string
  /** The server's values, which apply where the organisation sets nothing. */
  defaults: PlatformRunCaps
  effective: EffectiveRunLimits
  updated_by: string | null
  updated_at: string | null
}

export interface ProducerAssignment {
  id: string
  name: string
  vm_profile_id: string | null
}

/** A group's profile, which every person in it gets. */
export interface GroupAssignment extends ProducerAssignment {
  member_count: number
  /** The profiles, besides its own, its people may pick for a further space (service-identity §12.9). */
  space_profile_ids?: string[]
  /** How many spaces each of its people may keep, their default one included; 1 is no further one. */
  max_spaces?: number
}

/** PUT /portal/orgs/{org_id}/groups/{group_id}/space-profiles: a group's spaces settings, as stored. */
export interface GroupSpaceProfiles {
  group_id: string
  vm_profile_id: string | null
  space_profile_ids: string[]
  max_spaces: number
}

/** An app's own profile, which it gets only while it is in no group. */
export interface AppAssignment extends ProducerAssignment {
  /** The group whose profile the app gets in place of its own; null is none. */
  group_id: string | null
}

export interface VmProfilesOverview {
  org_id: string
  caps: PlatformVmCaps
  quota: OrgVmQuota
  default_profile_id: string
  profiles: VmProfile[]
  groups: GroupAssignment[]
  apps: AppAssignment[]
}

/** What an app or an extension asked its VM to get: everything a profile says but its name. */
export type VmProfileRequested = Omit<VmProfileSettings, 'name'> & {
  volume_gib?: number
  volume_max_gib?: number
}

/** One request, pending until an org admin approves or rejects it (service-identity §12.3). */
export interface VmProfileRequest {
  id: string
  org_id: string
  subject: { kind: 'app' | 'extension'; id: string; name: string }
  state: 'pending' | 'approved' | 'rejected'
  /** Exactly what would run. */
  requested: VmProfileRequested
  /** What an approval names: it covers exactly this version. */
  version: string
  packages_version: string
  within_caps: boolean
  requested_by: { kind: 'app' | 'service'; id: string }
  requested_at: string
  decided_by: { kind: string; id: string; acting_as: string } | null
  decided_at: string | null
  reason: string | null
  /** The profile an approval made. */
  profile_id: string | null
}

export type ProducerKind = 'person' | 'app'

export interface ProducerRef {
  kind: ProducerKind
  id: string
}

export interface VmRequester {
  kind: string
  id: string
  acting_as: 'producer' | 'org_admin' | 'super_admin'
}

/** A host name a profile's workspaces may reach, and its ports (empty: every port). */
export interface EgressHost {
  host: string
  ports?: number[]
}

/** One command in one VM — and its audit record. */
export interface VmCommandRecord {
  command_id: string
  org_id: string
  producer: ProducerRef
  command: string
  timeout_s: number
  job_id: string | null
  wake: boolean
  requested_by: VmRequester
  state: 'queued' | 'handed_out' | 'running' | 'finished' | 'cancelled'
  handed_to: string | null
  created_at: string
  handed_out_at: string | null
  started_at: string | null
  finished_at: string | null
  exit_code: number | null
  output: string | null
  error: string | null
}

export type JobScopeKind = 'group' | 'profile' | 'org' | 'platform'

export interface VmJobRecord {
  job_id: string
  org_id: string
  scope: { kind: JobScopeKind; id: string | null }
  command: string
  timeout_s: number
  requested_by: VmRequester
  created_at: string
  cancelled_at: string | null
  handed_out: number
  finished: number
}

/** A producer's VM credential, as the portal shows it — never the secret. */
export interface VmCredential {
  credential_id: string
  org_id: string
  producer: ProducerRef
  created_at: string
  last_used_at: string | null
  idle_expires_at: string
  awaiting_pickup: boolean
  picked_up_at: string | null
  generation: number
}

/** How long a personal API key lives, chosen when it is made. */
export type ApiKeyLifetime = 30 | 90 | 365

/** A personal API key as the portal lists it: never the key itself. */
export interface ApiKey {
  key_id: string
  name: string
  user_id: string
  created_at: string
  expires_at: string
  last_used_at: string | null
  expired: boolean
}

/** A key just made — the one time the key itself is shown. */
export interface CreatedApiKey extends ApiKey {
  api_key: string
}

/** A legal hold on an app: its VM (and its spaces') is not erased while it stands. */
export interface AppHold {
  org_id: string
  app_id: string
  reason: string
  placed_by_user_id: string | null
  placed_at: string
}

/** One removed incarnation of a held person, and when it is erased (null while held). */
export interface HeldIncarnation {
  incarnation: string
  removed_at: string | null
  erase_at: string | null
}

/** A legal hold on a person in an organisation. */
export interface PersonHold {
  org_id: string
  user_id: string
  reason: string
  placed_by_user_id: string
  placed_at: string
  /** Their removed incarnations in this organisation not yet erased. */
  incarnations: HeldIncarnation[]
}

/** An organisation's legal holds: on people, and on apps. */
export interface LegalHoldList {
  holds: PersonHold[]
  apps: AppHold[]
}

export type ErasureState = 'scheduled' | 'held' | 'erasing' | 'erased'

/** A removed producer's VM on its way to erasure: a former member, a discarded app or space. */
export interface Erasure {
  producer: { kind: 'person' | 'app' | 'space'; id: string }
  /** Whose space it was, for a person's own; null or absent for anything else. */
  owner?: { kind: 'person'; id: string } | null
  name: string | null
  incarnation: string
  removed_at: string | null
  erase_at: string | null
  state: ErasureState
  erased_at: string | null
  legal_hold: boolean
  /** Exports of this incarnation's data pending or ready. */
  exports: number
  discarded_by_user_id: string | null
  discarded_at: string | null
}

/** A removed member's data on its way out (`GET /portal/orgs/{id}/exports`). */
export interface ProducerExport {
  export_id: string
  org_id: string
  producer: ProducerRef
  incarnation: string
  state: 'requested' | 'handed_out' | 'ready' | 'failed'
  requested_by_user_id: string
  requested_at: string
  handed_out_at: string | null
  finished_at: string | null
  size: number | null
  error: string | null
  expires_at: string | null
}

/** The server's caps on app spaces (`GET /portal/space-caps`); null is none. */
export interface PlatformSpaceCaps {
  max_spaces_per_app: number | null
  max_spaces_per_org: number | null
  updated_at: string | null
}

/** A further space a person made for themselves (`GET /portal/orgs/{id}/spaces`). */
export interface PersonSpace {
  id: string
  name: string
  owner: { id: string; email: string | null; full_name: string | null }
  /** The profile it runs on. */
  profile: { id: string; name: string }
  /** Its VM may run: false while its person is deactivated or their group runs igni only on their computers. */
  active: boolean
  legal_hold: boolean
  created_at: string
  last_used_at: string | null
}

/** The organisation's app spaces against its own limit and the server's (`GET /portal/orgs/{id}/space-quota`). */
export interface OrgSpaceQuota {
  org_id: string
  max_spaces_per_app: number | null
  max_spaces: number | null
  caps: PlatformSpaceCaps
  /** How many spaces the organisation has now. */
  spaces: number
  updated_at: string | null
}

export interface ErasureList {
  org_id: string
  erasures: Erasure[]
}

/** An app discarded: gone at once, its VM erased in the background. */
export interface DiscardedApp {
  /** Where its erasure stands; null for an app whose VM never existed. */
  discarded: Erasure | null
  /** The new app, when a fresh start was asked for. */
  fresh_app: OrgApp | null
}

// ─── Compliance ─────────────────────────────────────────────────────

/** How the server classified an audited request: `denied` is a refusal, `error` a failure. */
export type AuditOutcome = 'success' | 'denied' | 'error'

/** One privileged action, as GET /portal/audit-events returns it. */
export interface AuditEvent {
  id: string
  occurred_at: string
  actor_email: string | null
  actor_user_id: string | null
  method: string
  route: string
  target_type: string | null
  target_id: string | null
  status_code: number
  outcome: AuditOutcome
  client_host: string | null
  detail: Record<string, unknown> | null
  /** The event's place in the trail's hash chain, and its links. */
  seq?: number | null
  prev_hash?: string | null
  hash?: string | null
}

/** Why the audit chain stops verifying: a gap, a link to the wrong event, or changed contents. */
export type AuditChainFault = 'missing' | 'relinked' | 'altered'

/** GET /portal/audit-events/verify: the trail walked as a hash chain. */
export interface AuditChainReport {
  intact: boolean
  verified: number
  first_seq: number
  head_seq: number | null
  head_hash: string | null
  checkpoint_seq: number | null
  broken: { seq: number; event_id: string | null; reason: AuditChainFault } | null
}

/** A page of audit events, newest first; `next_before` is the cursor for the next one. */
export interface AuditEventPage {
  events: AuditEvent[]
  next_before: string | null
}

/** Why an access review row is worth a second look. */
export type AccessFlag = 'invitation_pending' | 'never_signed_in' | 'dormant' | 'suspended'

/** One person's access to the organisation. */
export interface AccessReviewRow {
  user_id: string | null
  email: string | null
  full_name: string | null
  auth_provider: string | null
  role: TeamRole
  status: TeamMemberStatus
  granted_at: string | null
  granted_by: string | null
  last_sign_in_at: string | null
  days_since_sign_in: number | null
  flags: AccessFlag[]
}

/** The access review report, plus the counts an auditor writes down. */
export interface AccessReview {
  generated_at: string
  dormant_after_days: number
  total: number
  active: number
  needs_review: number
  rows: AccessReviewRow[]
}

/**
 * The subject access report, kept as the whole JSON document.
 *
 * It is a legal artefact shown and downloaded verbatim, so the portal
 * deliberately does not model its parts.
 */
export type SubjectAccessReport = Record<string, unknown>

/** What POST /portal/erasure redacted. */
export interface ErasureResult {
  email: string
  events_redacted: number
  logins_included: number
}

// ─── Home insights ──────────────────────────────────────────────────

/** Tokens and requests for one model over the window (`GET /portal/usage/models`). */
export interface ModelUsage {
  model: string
  input_tokens: number
  output_tokens: number
  total_tokens: number
  request_count: number
  /** Input its prompt cache served; null when no provider reported its cache. Absent from an older server. */
  cache_read_tokens?: number | null
  /** Input its prompt cache stored; null when no provider reported a write. */
  cache_write_tokens?: number | null
  /** The input of the requests whose provider reported its cache: what `cache_read_tokens` is a share of. */
  cache_reported_input_tokens?: number | null
}

export interface ModelUsageResponse {
  days: number
  scope: 'personal' | 'team'
  /** Busiest first. */
  models: ModelUsage[]
}

/** An organisation's cloud time this month against its allowance (`GET /portal/orgs/{id}/awake-time`). */
export interface OrgAwakeTime {
  org_id: string
  /** `YYYY-MM`, UTC. */
  month: string
  used_vm_seconds: number
  /** Null: no allowance set, unlimited. */
  allowance_vm_seconds: number | null
  /** True from igni server 0.19: once the allowance is used up, new wakes are refused. */
  enforced: boolean
  /** This month's allowance is used up. Absent on servers before 0.19. */
  exhausted?: boolean
  /** The current UTC day's part; 0 for a past month. Absent on servers before it. */
  today_vm_seconds?: number
  /** The last report that added to this month; null: nothing reported yet. */
  reported_at: string | null
}
