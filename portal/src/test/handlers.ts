/**
 * Default MSW request handlers — match the real backend just well enough
 * that components mount happily. Individual tests entry these with
 * `server.use(...)` when they need specific responses.
 */
import { http, HttpResponse } from 'msw'

import type { AuthMethodInfo, BackendKindInfo } from '../types'
import { OVERVIEW } from './fixtures/vmProfiles'

const ME_DEFAULT = {
  user_id: 'demo-user-001',
  email: 'alex@ember.sh',
  full_name: 'Alex Chen',
  created_at: '2026-01-01T00:00:00Z',
  role: 'admin',
  pending_email: null,
  auth_provider: 'email',
  org_id: 'demo-org-001',
  org_slug: 'demo',
  org_display_name: 'Demo Org',
  organizations: [{ id: 'demo-org-001', slug: 'demo', display_name: 'Demo Org', role: 'admin' }],
}

const UNLICENSED_MODULES = (
  [
    ['codeindex', 'CodeIndex'],
    ['docchain', 'DocChain'],
    ['fleet', 'Fleet'],
    ['factory', 'The Factory'],
    ['autopilot', 'Autopilot'],
  ] as const
).map(([module, name]) => ({
  module,
  state: 'unlicensed',
  reason: 'no_licence',
  licence_id: null,
  customer: null,
  kind: null,
  users: null,
  expires: null,
  read_only_from: null,
  days_left: null,
  message: `${name} is not licensed on this deployment. No licence is installed.`,
}))

/** `GET /portal/licence` on a deployment with no licence file. */
export const NO_LICENCE = {
  path: '/etc/igni/licence/licence.json',
  installed: false,
  problem: 'no_licence',
  licence_id: null,
  customer: null,
  kind: null,
  issued: null,
  modules: UNLICENSED_MODULES,
}

const AZURE_METHODS: AuthMethodInfo[] = [
  { method: 'ambient', settings: [], optional: [], secret: null },
  { method: 'managed_identity', settings: ['client_id'], optional: [], secret: null },
  { method: 'client_secret', settings: ['tenant_id', 'client_id'], optional: [], secret: 'credential' },
  { method: 'api_key', settings: [], optional: [], secret: 'api_key' },
]
const VERTEX_METHODS: AuthMethodInfo[] = [
  { method: 'ambient', settings: [], optional: [], secret: null },
  { method: 'impersonate', settings: ['service_account'], optional: [], secret: null },
  { method: 'service_account_key', settings: [], optional: [], secret: 'credential' },
]

/** What `GET /portal/inference/auth-methods` answers: the server's table, as it stands. */
export const AUTH_METHODS = [
  {
    kind: 'openai',
    wire: 'openai',
    methods: [
      { method: 'none', settings: [], optional: [], secret: null },
      { method: 'api_key', settings: [], optional: [], secret: 'api_key' },
    ],
  },
  { kind: 'azure_openai', wire: 'openai', methods: AZURE_METHODS },
  { kind: 'vertex_openai', wire: 'openai', methods: VERTEX_METHODS },
  {
    kind: 'anthropic',
    wire: 'anthropic',
    methods: [{ method: 'api_key', settings: [], optional: [], secret: 'api_key' }],
  },
  {
    kind: 'bedrock',
    wire: 'anthropic',
    methods: [
      { method: 'ambient', settings: [], optional: [], secret: null },
      { method: 'assume_role', settings: ['role_arn'], optional: ['external_id'], secret: null },
      { method: 'access_keys', settings: ['access_key_id'], optional: [], secret: 'credential' },
    ],
  },
  { kind: 'vertex_anthropic', wire: 'anthropic', methods: VERTEX_METHODS },
  { kind: 'azure_anthropic', wire: 'anthropic', methods: AZURE_METHODS },
] satisfies BackendKindInfo[]

export const defaultHandlers = [
  http.get('/v1/portal/me', () => HttpResponse.json(ME_DEFAULT)),

  // A deployment with local accounts only: what the chart installs by
  // default, and every air-gapped one (no Google, no SSO).
  http.get('/v1/auth/methods', () =>
    HttpResponse.json({
      password: true,
      oauth_providers: [],
      sso: { enabled: false, label: 'SSO', start_url: '/v1/auth/oidc' },
    }),
  ),

  // The free base with no paid modules: nothing to say about a licence,
  // and nobody to name as its licensee.
  http.get('/v1/portal/licence/notice', () => HttpResponse.json({ warnings: [], customer: null, licence_id: null })),
  // What a super admin sees there: no file, and every module unlicensed.
  http.get('/v1/portal/licence', () => HttpResponse.json(NO_LICENCE)),

  // A deployment its startup checks have nothing to say about.
  http.get('/v1/portal/deployment/notices', () => HttpResponse.json({ notices: [] })),

  http.get('/v1/portal/team', () =>
    HttpResponse.json({
      members: [
        {
          id: 'm-1',
          user_id: 'demo-user-001',
          email: 'alex@ember.sh',
          full_name: 'Alex Chen',
          role: 'admin',
          status: 'active',
          total_requests: 0,
          total_tokens: 0,
          last_active: null,
          joined_at: '2026-01-01T00:00:00Z',
          assigned_by: null,
        },
      ],
      total: 1,
    }),
  ),

  http.get('/v1/portal/groups', () => HttpResponse.json({ groups: [], total: 0 })),
  // The server's default awake allowance (Server limits): none set.
  http.get('/v1/portal/awake-allowance', () => HttpResponse.json({ awake_vm_seconds_per_month: null, updated_at: null })),
  http.get('/v1/portal/groups/:groupId', () =>
    HttpResponse.json({
      id: 'g-1',
      org_id: 'demo-org-001',
      name: 'Engineering',
      description: 'Engineering team',
      created_by_user_id: 'demo-user-001',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      member_count: 0,
      entry_count: 0,
    }),
  ),
  http.get('/v1/portal/groups/:groupId/members', () => HttpResponse.json({ members: [], total: 0 })),
  http.get('/v1/portal/group-memberships', () => HttpResponse.json({ memberships: [] })),
  http.get('/v1/portal/groups/:groupId/entries', () => HttpResponse.json({ entries: [], total: 0 })),
  http.get('/v1/portal/groups/:groupId/approvals', () =>
    HttpResponse.json({ tiers: [], require_signed_from_tier: null, docchain_project: null, remote: false, approvers: [] }),
  ),
  // No named secrets anywhere.
  http.get('/v1/portal/groups/:groupId/secrets', () => HttpResponse.json({ secrets: [] })),
  http.get('/v1/portal/apps/:appId/secrets', () => HttpResponse.json({ secrets: [] })),
  // The org's profiles, with nobody given one: a group page reads them for its own.
  http.get('/v1/portal/orgs/:orgId/vm-profiles', () => HttpResponse.json({ ...OVERVIEW, groups: [], apps: [] })),
  http.get('/v1/portal/orgs/:orgId/vm-profiles/:profileId/secrets', () => HttpResponse.json({ secrets: [] })),
  http.get('/v1/portal/me/secrets', () => HttpResponse.json({ secrets: [] })),
  http.get('/v1/portal/members/:userId/secrets', () => HttpResponse.json({ secrets: [] })),
  http.get('/v1/portal/me/group', () => HttpResponse.json(null)),
  // No app or extension has asked for a VM profile.
  http.get('/v1/portal/orgs/:orgId/vm-profile-requests', () => HttpResponse.json({ requests: [] })),
  http.get('/v1/portal/orgs/:orgId/extensions', ({ params }) => HttpResponse.json({ org_id: params.orgId, extensions: [], awaiting: 0 })),
  http.get('/v1/portal/me/group/pack', () => HttpResponse.json(null)),
  // The organisation picker of an extension's or a shared connection's "Available to".
  http.get('/v1/portal/deployment/organizations', () => HttpResponse.json([])),
  // No usage budget on any model.
  http.get('/v1/portal/orgs/:orgId/model-budgets', ({ params }) =>
    HttpResponse.json({ org_id: params.orgId, budgets: [], updated_by: null, updated_at: null }),
  ),

  // The inference page polls this; a deployment with no GPUs configured
  // is a legitimate state, so the default is an empty fleet rather than
  // an error.
  http.get('/v1/portal/inference', () =>
    HttpResponse.json({
      nodes: [],
      total_in_flight: 0,
      total_capacity: 0,
      utilization: 0,
      registration_enabled: false,
      heartbeat_interval_seconds: 60,
    }),
  ),
  // The server's own table of each kind's auth methods (`providers/auth.py`).
  http.get('/v1/portal/inference/auth-methods', () => HttpResponse.json(AUTH_METHODS)),

  // A server before running limits (0.15.0): every "Running at once" section is left out.
  http.get('/v1/portal/capacity-caps', () => new HttpResponse(null, { status: 404 })),
  http.get('/v1/portal/orgs/:orgId/capacity', () => new HttpResponse(null, { status: 404 })),
  http.get('/v1/portal/apps/:appId/capacity', () => new HttpResponse(null, { status: 404 })),
  http.get('/v1/portal/orgs/:orgId/vm-profiles/:profileId/capacity', () => new HttpResponse(null, { status: 404 })),
]
