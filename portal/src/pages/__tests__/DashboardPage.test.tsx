/**
 * Home (DashboardPage): what needs you, usage, people, cloud workspaces,
 * models, licence, recent activity and setup for an admin; the server
 * strip for a super admin; a member's own Home. Each section reads on its
 * own, so one failing endpoint costs one section.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { BROWSER, REFUSED_BUILD } from '../../test/fixtures/vmProfiles'
import { DashboardPage } from '../DashboardPage'

const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()
const ahead = (days: number) => new Date(Date.now() + days * DAY).toISOString()
const today = new Date().toISOString().slice(0, 10)

const ME = {
  user_id: 'u1',
  email: 'alex@ember.sh',
  full_name: 'Alex Chen',
  created_at: '2026-01-01T00:00:00Z',
  role: 'admin',
  org_id: 'org-1',
  org_display_name: 'Demo',
  organizations: [{ id: 'org-1', slug: 'demo', display_name: 'Demo', role: 'admin' }],
  is_super_admin: false,
}

const HEALTHY = { id: 'n1', models: ['igni-1'], health: { state: 'healthy', detail: null, latency_ms: 10 } }
const TROUBLE = { id: 'openai-main', models: ['gpt-5.1'], health: { state: 'degraded', detail: 'The node rejected our credentials', latency_ms: 10 } }

function person(id: string, over: Record<string, unknown> = {}) {
  return { id, user_id: id, email: `${id}@x.com`, full_name: null, role: 'member', status: 'active', total_requests: 0, total_tokens: 0, last_active: null, joined_at: ago(30), ...over }
}

const TEAM = [
  person('u1', { full_name: 'Alex', role: 'admin', total_tokens: 900, total_requests: 9, last_active: ago(1), cache_read_tokens: 880, cache_reported_input_tokens: 1000 }),
  person('u2', { full_name: 'Bob', total_tokens: 300, total_requests: 3, last_active: ago(2) }),
  person('u3', { status: 'invited', joined_at: ago(10) }),
  person('u4', { full_name: 'Cara', must_change_password: true }),
]

interface Opts {
  role?: 'admin' | 'member'
  superAdmin?: boolean
  usage?: 'some' | 'none' | 'error'
  /** What the usage totals say of the prompt cache: reported, reported by nobody (null), from an older server (absent), or a sliver. */
  cache?: 'some' | 'unreported' | 'absent' | 'sliver'
  customGroups?: number
  nodes?: unknown[] | 'error'
  team?: unknown[] | 'error'
  calm?: boolean
  /** The newer insight reads: answered, absent (a server older than them: 404), or refused. */
  insights?: 'some' | 'absent' | 'forbidden'
}

const MODELS = [
  {
    model: 'igni-1',
    input_tokens: 600_000,
    output_tokens: 300_000,
    total_tokens: 900_000,
    request_count: 30,
    cache_read_tokens: 528_000,
    cache_write_tokens: 40_000,
    cache_reported_input_tokens: 600_000,
  },
  { model: 'gpt-5.1', input_tokens: 200_000, output_tokens: 100_000, total_tokens: 300_000, request_count: 12 },
]
const SEATS = [{ module: 'fleet', people: 12, band: 50, over_band: false, grace_ends: null, term_start: '2026-01-01', client_id: 'gw', reported_at: ago(0.0001) }]
const AWAKE = { org_id: 'org-1', month: '2026-12', used_vm_seconds: 34_200, allowance_vm_seconds: 360_000, enforced: false, today_vm_seconds: 3_600, reported_at: ago(0.0001) }

function useHome(opts: Opts = {}) {
  const fail = () => HttpResponse.json({ detail: 'boom' }, { status: 500 })
  const groups = [{ id: 'g0', name: 'Default', description: 'What igni ships.', is_default: true, member_count: 3, entry_count: 20, mode: 'local_and_cloud', default_model: null as string | null }]
  for (let i = 0; i < (opts.customGroups ?? 1); i++) groups.push({ id: `g${i + 1}`, name: `Group ${i + 1}`, description: '', is_default: false, member_count: 1, entry_count: 4, mode: 'cloud', default_model: 'igni-1' })
  const calm = opts.calm ?? false
  const insight = (body: Record<string, unknown>) => () =>
    opts.insights === 'absent'
      ? HttpResponse.json({ detail: 'Not Found' }, { status: 404 })
      : opts.insights === 'forbidden'
        ? HttpResponse.json({ detail: 'Forbidden' }, { status: 403 })
        : HttpResponse.json(body)
  server.use(
    http.get('/v1/portal/usage/models', insight({ days: 30, scope: 'team', models: MODELS })),
    http.get('/v1/portal/licence/seats', insight({ modules: SEATS })),
    http.get('/v1/portal/orgs/:orgId/awake-time', insight(AWAKE)),
    http.get('/v1/portal/me', () => HttpResponse.json({ ...ME, role: opts.role ?? 'admin', is_super_admin: opts.superAdmin ?? false })),
    http.get('/v1/portal/usage', ({ request }) => {
      if (opts.usage === 'error') return fail()
      const scope = new URL(request.url).searchParams.get('scope')
      const none = opts.usage === 'none'
      const cache = opts.cache ?? 'some'
      const [read, of] = cache === 'sliver' ? [3, 1_000_000] : scope === 'team' ? [910_000, 1_000_000] : [300_000, 400_000]
      return HttpResponse.json({
        data: none ? [] : [{ date: today, input_tokens: 1000, output_tokens: 500, total_tokens: 1500, request_count: 7 }],
        total_tokens: none ? 0 : scope === 'team' ? 2_500_000 : 1_500_000,
        total_input_tokens: none ? 0 : 1_000_000,
        total_output_tokens: none ? 0 : 500_000,
        total_requests: none ? 0 : 42,
        ...(cache === 'absent'
          ? {}
          : cache === 'unreported' || none
            ? { total_cache_read_tokens: null, total_cache_write_tokens: null, total_cache_reported_input_tokens: null }
            : { total_cache_read_tokens: read, total_cache_write_tokens: 20_000, total_cache_reported_input_tokens: of }),
      })
    }),
    http.get('/v1/portal/team', () => (opts.team === 'error' ? fail() : HttpResponse.json({ members: calm ? TEAM.slice(0, 2) : (opts.team ?? TEAM), total: 4 }))),
    http.get('/v1/portal/group-memberships', () =>
      HttpResponse.json({
        memberships: [
          { user_id: 'u1', group_id: 'g0', group_name: 'Default', is_default: true },
          { user_id: 'u2', group_id: 'g1', group_name: 'Group 1', is_default: false },
        ],
      }),
    ),
    http.get('/v1/portal/groups', () => HttpResponse.json({ groups, total: groups.length })),
    http.get('/v1/portal/me/group', () => HttpResponse.json({ id: 'g1', org_id: 'org-1', name: 'Group 1' })),
    http.get('/v1/portal/inference', () => {
      if (opts.nodes === 'error') return fail()
      return HttpResponse.json({ nodes: opts.nodes ?? (calm ? [HEALTHY] : [HEALTHY, TROUBLE]), total_in_flight: 0, total_capacity: 8, utilization: 0, registration_enabled: false, heartbeat_interval_seconds: 30 })
    }),
    http.get('/v1/portal/api-keys', () =>
      HttpResponse.json({
        keys: calm
          ? []
          : [
              { key_id: 'k1', name: 'CI runner', user_id: 'u1', created_at: ago(80), expires_at: ahead(5), last_used_at: null, expired: false },
              { key_id: 'k2', name: 'Bob laptop', user_id: 'u2', created_at: ago(80), expires_at: ahead(3), last_used_at: null, expired: false },
            ],
      }),
    ),
    http.get('/v1/portal/orgs/:orgId/vm-profile-requests', () =>
      HttpResponse.json({ requests: calm ? [] : [{ id: 'r1', subject: { kind: 'app', id: 'a1', name: 'Triage bot' }, state: 'pending' }] }),
    ),
    http.get('/v1/portal/orgs/:orgId/vm-profiles', () =>
      HttpResponse.json({
        org_id: 'org-1',
        default_profile_id: 'p1',
        caps: {},
        quota: {},
        profiles: [
          { id: 'p1', name: 'Standard', within_caps: true },
          { id: 'p2', name: 'Data science', within_caps: false },
        ],
        groups: [
          { id: 'g0', name: 'Default', vm_profile_id: null },
          { id: 'g1', name: 'Group 1', vm_profile_id: 'p2' },
        ],
        apps: [{ id: 'a1', name: 'Bot', vm_profile_id: null }],
      }),
    ),
    http.get('/v1/portal/orgs/:orgId/space-quota', () => HttpResponse.json({ org_id: 'org-1', max_spaces: 10, max_spaces_per_app: null, caps: { max_spaces_per_org: 50 }, spaces: 4, updated_at: null })),
    http.get('/v1/portal/vm-credentials', () => HttpResponse.json({ credentials: [{ credential_id: 'c1', awaiting_pickup: true }, { credential_id: 'c2', awaiting_pickup: false }] })),
    http.get('/v1/portal/orgs/:orgId/exports', () => HttpResponse.json({ exports: calm ? [] : [{ export_id: 'e1', state: 'requested' }] })),
    http.get('/v1/portal/orgs/:orgId/erasures', () => HttpResponse.json({ org_id: 'org-1', erasures: [] })),
    http.get('/v1/portal/audit-events', () =>
      HttpResponse.json({
        events: [
          { id: 'ev1', occurred_at: ago(0.01), actor_email: 'alex@ember.sh', actor_user_id: 'u1', method: 'POST', route: '/v1/portal/groups', outcome: 'success', status_code: 201 },
          { id: 'ev2', occurred_at: ago(0.02), actor_email: 'alex@ember.sh', actor_user_id: 'u1', method: 'POST', route: '/v1/portal/team/{user_id}/reset-password', target_id: 'u2', outcome: 'success', status_code: 200 },
          { id: 'ev3', occurred_at: ago(0.03), actor_email: 'gone@x.com', actor_user_id: 'u9', method: 'DELETE', route: '/v1/portal/apps/{app_id}', outcome: 'denied', status_code: 403 },
          { id: 'ev4', occurred_at: ago(0.04), actor_email: 'alex@ember.sh', actor_user_id: 'u1', method: 'POST', route: '/v1/portal/api-keys', outcome: 'error', status_code: 500 },
        ],
        next_before: null,
      }),
    ),
    http.get('/v1/portal/clients', () => HttpResponse.json(calm ? [] : [{ client_id: 'c9', name: 'CodeIndex', state: 'pending', kind: 'service' }])),
    http.get('/v1/portal/held-updates', () => HttpResponse.json([])),
    http.get('/v1/portal/licence', () =>
      HttpResponse.json({
        installed: true,
        customer: 'Acme',
        modules: [{ module: 'fleet', state: 'valid', users: 50, days_left: 40, expires: ahead(40), message: null }],
      }),
    ),
    http.get('/v1/portal/licence/notice', () => HttpResponse.json({ warnings: [] })),
    http.get('/v1/portal/deployment/notices', () => HttpResponse.json({ notices: calm ? [] : ['Sign-in codes are written to the log.'] })),
    http.get('/v1/portal/deployment/organizations', () => HttpResponse.json([{ id: 'org-1', members: 4 }, { id: 'org-2', members: 3 }])),
    http.get('/v1/portal/vm-caps', () => HttpResponse.json({ max_memory_mib: 8192, max_vcpus: 4, max_volume_gib: 200 })),
    http.get('/v1/portal/run-caps', () => HttpResponse.json({ effective: { max_tool_calls: 40, max_turn_seconds: 300, max_turn_tokens: 0, detect_loops: true } })),
  )
}

const needsList = () => screen.findByRole('list', { name: 'Needs you' })
const tabNames = () => within(screen.getByRole('group', { name: 'Home' })).getAllByRole('button').map((b) => b.textContent)

describe('Home', () => {
  test('one h1, the org and the period beneath, the test id kept', async () => {
    useHome()
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByText('Demo · last 30 days')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Home')
    expect(screen.getByTestId('dashboard')).toBeInTheDocument()
  })

  test('says so when the account itself cannot be read', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ detail: 'x' }, { status: 500 })))
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByText('Could not load your account')).toBeInTheDocument()
  })
})

describe('Needs you (admin)', () => {
  test('each waiting thing is a row with one action to the exact place', async () => {
    useHome()
    renderWithProviders(<DashboardPage />)
    const list = await needsList()
    const link = async (name: string) => within(list).findByRole('link', { name })
    expect(await link("Review Triage bot's request")).toHaveAttribute('href', '/cloud-workspaces?tab=profiles')
    expect(await link('Open Models')).toHaveAttribute('href', '/models')
    expect(within(list).getByText('The node rejected our credentials')).toBeInTheDocument()
    expect(await link('Open Retention')).toHaveAttribute('href', '/compliance?tab=retention')
    expect(await link('Open Invited')).toHaveAttribute('href', '/team?tab=invited')
    expect(await link('Open Password not set')).toHaveAttribute('href', '/team?tab=password')
    expect(await link('Open your API keys')).toHaveAttribute('href', '/settings?tab=keys')
    expect(await link("Open everyone's keys")).toHaveAttribute('href', '/settings?tab=everyone')
    expect(within(list).getByText('Your key “CI runner” expires in 5 days')).toBeInTheDocument()
    // Only a super admin is asked about extensions and server warnings.
    expect(within(list).queryByText(/CodeIndex/)).not.toBeInTheDocument()
    expect(within(list).queryByText(/Sign-in codes/)).not.toBeInTheDocument()
    expect(within(list).getAllByRole('listitem')).toHaveLength(7)
  })

  test('one calm line when nothing waits', async () => {
    useHome({ calm: true })
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByTestId('nothing-needs-you')).toHaveTextContent('Nothing needs you')
    expect(screen.queryByRole('list', { name: 'Needs you' })).not.toBeInTheDocument()
  })

  test('a source that fails is named, and the others still show', async () => {
    useHome({ nodes: 'error' })
    renderWithProviders(<DashboardPage />)
    const list = await needsList()
    expect(await within(list).findByRole('link', { name: 'Open Invited' })).toBeInTheDocument()
    expect(await screen.findByText(/Could not check model connections/)).toBeInTheDocument()
  })
})

describe('Usage', () => {
  test('the most-used models, busiest first, with tokens and requests', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    const models = await screen.findByRole('list', { name: 'Most-used models' })
    const rows = within(models).getAllByRole('listitem')
    // A model whose provider reports its cache says how much of its input the cache served; one that does not, nothing.
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^igni-130 requests · 88% from cache.*900\.0K$/),
      expect.stringMatching(/^gpt-5\.112 requests[^·]*300\.0K$/),
    ])
  })

  test('the models follow the You / Team switch', async () => {
    useHome()
    const scopes: (string | null)[] = []
    server.use(
      http.get('/v1/portal/usage/models', ({ request }) => {
        scopes.push(new URL(request.url).searchParams.get('scope'))
        return HttpResponse.json({ days: 30, scope: 'team', models: MODELS })
      }),
    )
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    await screen.findByRole('list', { name: 'Most-used models' })
    await userEvent.click(screen.getByRole('button', { name: 'You' }))
    await screen.findByText('1.5M')
    expect(scopes).toEqual(['team', 'personal'])
  })

  test('no model used: no model list', async () => {
    useHome()
    server.use(http.get('/v1/portal/usage/models', () => HttpResponse.json({ days: 30, scope: 'team', models: [] })))
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('2.5M')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Most-used models' })).not.toBeInTheDocument()
    expect(screen.queryByText(/not available on this server version/)).not.toBeInTheDocument()
  })

  test('an older server without the models read says so calmly, and the rest of usage stands', async () => {
    useHome({ insights: 'absent' })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('Most-used models: not available on this server version.')).toBeInTheDocument()
    expect(screen.getByText('2.5M')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('a refused models read is an error with a retry, not a version note', async () => {
    useHome({ insights: 'forbidden' })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('Could not load the models.')).toBeInTheDocument()
    expect(screen.queryByText(/not available on this server version/)).not.toBeInTheDocument()
  })

  test('totals with their gloss, the trend, and the busiest people and groups for the team', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('2.5M')).toBeInTheDocument()
    expect(screen.getByText('Tokens (≈ words the model read and wrote)')).toBeInTheDocument()
    expect(screen.getByText('Requests to the model')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('1 of 30')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Tokens and requests per day/ })).toBeInTheDocument()
    const people = await screen.findByRole('list', { name: 'Busiest people' })
    expect(within(people).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringContaining('Alex'), expect.stringContaining('Bob')])
    const groups = await screen.findByRole('list', { name: 'Usage by group' })
    expect(within(groups).getByText('75%')).toBeInTheDocument()
  })

  test("the organisation's share of input from the prompt cache sits with the totals", async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    const stat = (await screen.findByText('From the prompt cache')).closest('.home-stat') as HTMLElement
    expect(stat.textContent).toBe('91%From the prompt cacheShare of input, where the provider reports it')
  })

  test('switched to their own usage, the share is theirs', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('91%')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'You' }))
    expect(await screen.findByText('75%')).toBeInTheDocument()
    expect(screen.queryByText('91%')).not.toBeInTheDocument()
    expect(screen.getByText('From the prompt cache')).toBeInTheDocument()
  })

  test.each(['unreported', 'absent'] as const)('a cache nobody reported (%s) is no figure, never 0%%', async (cache) => {
    useHome({ cache })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('2.5M')).toBeInTheDocument()
    expect(screen.queryByText('From the prompt cache')).not.toBeInTheDocument()
    expect(screen.queryByText('0%')).not.toBeInTheDocument()
  })

  test('a sliver from the cache is "under 1%", not a rounded 0%', async () => {
    useHome({ cache: 'sliver' })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('under 1%')).toBeInTheDocument()
  })

  test('each person and group says what the cache served them, only where a provider reported it', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    const people = await screen.findByRole('list', { name: 'Busiest people' })
    expect(within(people).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Alex9 requests · 88% from cache900$/),
      expect.stringMatching(/^Bob3 requests300$/),
    ])
    const groups = await screen.findByRole('list', { name: 'Usage by group' })
    expect(within(groups).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Default1 person · 88% from cache75%$/),
      expect.stringMatching(/^Group 11 person25%$/),
    ])
  })

  test('an admin starts on the team and can switch to their own usage, which has no people list', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    const team = await screen.findByRole('button', { name: 'Team' })
    expect(team).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'You' }))
    expect(await screen.findByText('1.5M')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Busiest people' })).not.toBeInTheDocument()
  })

  test('no usage says what will fill it', async () => {
    useHome({ usage: 'none' })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('Nobody has used igni yet')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /Tokens and requests/ })).not.toBeInTheDocument()
  })

  test('a failing usage read costs only its card, with a retry', async () => {
    useHome({ usage: 'error' })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('Could not load usage.')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Home' })).toBeInTheDocument()
    let calls = 0
    server.use(
      http.get('/v1/portal/usage', () => {
        calls += 1
        return HttpResponse.json({ data: [], total_tokens: 5000, total_input_tokens: 0, total_output_tokens: 0, total_requests: 1 })
      }),
    )
    const usage = screen.getByRole('region', { name: 'Usage, last 30 days' })
    await userEvent.click(within(usage).getByRole('button', { name: 'Try again' }))
    expect(await within(usage).findByText('5.0K')).toBeInTheDocument()
    expect(calls).toBe(1)
  })
})

describe('People, workspaces, models, activity', () => {
  test('people: active this week of those who joined, the invited, passwords, and the rank mix linking to Team tabs', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=people' })
    const region = await screen.findByRole('region', { name: 'People' })
    expect(await within(region).findByRole('link', { name: /2 of 3\s*Used igni in the last 7 days/ })).toHaveAttribute('href', '/team?tab=all')
    expect(within(region).getByRole('link', { name: /1\s*Invited, not joined/ })).toHaveAttribute('href', '/team?tab=invited')
    // The stat and the rank chip both lead to the same tab.
    for (const l of within(region).getAllByRole('link', { name: /^1\s*Password not set$/ })) expect(l).toHaveAttribute('href', '/team?tab=password')
    const mix = within(region).getByRole('list', { name: 'Who is who' })
    expect(within(mix).getByRole('link', { name: /1\s*Admin$/ })).toHaveAttribute('href', '/team?tab=admins')
    expect(within(mix).getByRole('link', { name: /1\s*Member$/ })).toHaveAttribute('href', '/team?tab=members')
  })

  test('a failing team read says so in People and keeps the rest', async () => {
    useHome({ team: 'error' })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=people' })
    const region = await screen.findByRole('region', { name: 'People' })
    expect(await within(region).findByText('Could not load the team.')).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'API keys' })).toBeInTheDocument()
  })

  test('workspaces: each profile with who uses it, app spaces against the limit, background access', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=cloud' })
    const profiles = await screen.findByRole('list', { name: 'Profiles' })
    const rows = within(profiles).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Standard')
    expect(rows[0]).toHaveTextContent('Default')
    expect(await within(profiles).findByText('1 group · 1 person · 1 app')).toBeInTheDocument()
    expect(rows[1]).toHaveTextContent('Over server limits')
    expect(await screen.findByRole('progressbar', { name: 'App spaces: 4 of 10' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: '2 workspaces · 1 not picked up' })).toHaveAttribute('href', '/cloud-workspaces?tab=access')
  })

  test('cloud time: used this month against the allowance, today, and that nothing enforces it', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=cloud' })
    const cloud = await screen.findByRole('region', { name: 'Cloud time' })
    expect(await within(cloud).findByRole('progressbar', { name: /^Used in December 2026: 9\.5 h of 100 h$/ })).toBeInTheDocument()
    expect(within(cloud).getByText('1 h')).toBeInTheDocument()
    expect(within(cloud).getByText(/At the allowance, new workspaces stop waking/)).toHaveTextContent('Fleet reported just now.')
  })

  test('cloud time with no allowance is unlimited, and nothing reported says so', async () => {
    useHome()
    server.use(http.get('/v1/portal/orgs/:orgId/awake-time', () => HttpResponse.json({ ...AWAKE, used_vm_seconds: 0, allowance_vm_seconds: null, today_vm_seconds: 0, reported_at: null })))
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=cloud' })
    const cloud = await screen.findByRole('region', { name: 'Cloud time' })
    expect(await within(cloud).findByText('0 h · no allowance set')).toBeInTheDocument()
    expect(within(cloud).queryByRole('progressbar')).not.toBeInTheDocument()
    expect(within(cloud).queryByText('Today')).not.toBeInTheDocument()
    expect(within(cloud).getByText(/Fleet has not reported any time yet\./)).toBeInTheDocument()
  })

  test('cloud time on an older server says so calmly; a refusal is an error', async () => {
    useHome({ insights: 'absent' })
    const { unmount } = renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=cloud' })
    const cloud = await screen.findByRole('region', { name: 'Cloud time' })
    expect(await within(cloud).findByText('Cloud time used: not available on this server version.')).toBeInTheDocument()
    expect(within(cloud).queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Cloud workspaces' })).toBeInTheDocument()
    unmount()
    useHome({ insights: 'forbidden' })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=cloud' })
    const refused = await screen.findByRole('region', { name: 'Cloud time' })
    expect(await within(refused).findByText('Could not load cloud time.')).toBeInTheDocument()
  })

  test('models: each connection with its health chip and reason', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=cloud' })
    const list = await screen.findByRole('list', { name: 'Model connections' })
    expect(within(list).getByText('Connected')).toBeInTheDocument()
    expect(within(list).getByText('Having trouble')).toBeInTheDocument()
    expect(within(list).getByText('The node rejected our credentials')).toBeInTheDocument()
  })

  test('no connection says nobody can use igni yet', async () => {
    useHome({ nodes: [] })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=cloud' })
    expect(await screen.findByText('No model is connected')).toBeInTheDocument()
  })

  test('recent activity reads as sentences and links to all of it', async () => {
    useHome()
    renderWithProviders(<DashboardPage />)
    const region = await screen.findByRole('region', { name: 'Recent activity' })
    // The actor and the person acted on read as their names from the team; someone not in it keeps their address.
    expect(await within(region).findByText('Alex created a group')).toBeInTheDocument()
    expect(within(region).getByText("Alex reset Bob's password")).toBeInTheDocument()
    expect(within(region).getByText('gone@x.com deleted an app')).toBeInTheDocument()
    expect(within(region).queryByText('Allowed')).not.toBeInTheDocument()
    // Refused is amber, Failed is red; each a chip.
    expect(within(region).getByText('Refused')).toHaveClass('hero-chip--attention')
    expect(within(region).getByText('Failed')).toHaveClass('hero-chip--danger')
    expect(within(region).getByRole('link', { name: 'See all' })).toHaveAttribute('href', '/compliance')
  })

  test('recent activity names the invitee, the person moved and the group', async () => {
    useHome()
    server.use(
      http.get('/v1/portal/audit-events', () =>
        HttpResponse.json({
          events: [
            { id: 'ev1', occurred_at: ago(0.01), actor_email: 'alex@ember.sh', actor_user_id: 'u1', method: 'POST', route: '/v1/portal/team/invite', target_type: 'user', target_id: 'u3', detail: { person: 'u3', role: 'member' }, outcome: 'success', status_code: 201 },
            { id: 'ev2', occurred_at: ago(0.02), actor_email: 'alex@ember.sh', actor_user_id: 'u1', method: 'POST', route: '/v1/portal/groups/{group_id}/members', target_type: 'user', target_id: 'u2', detail: { person: 'u2', group_id: 'g1' }, outcome: 'success', status_code: 200 },
            { id: 'ev3', occurred_at: ago(0.03), actor_email: 'alex@ember.sh', actor_user_id: 'u1', method: 'DELETE', route: '/v1/portal/groups/{group_id}/members/{user_id}', target_type: 'user', target_id: 'u2', detail: { person: 'u2', group_id: 'g1' }, outcome: 'success', status_code: 204 },
          ],
          next_before: null,
        }),
      ),
    )
    renderWithProviders(<DashboardPage />)
    const region = await screen.findByRole('region', { name: 'Recent activity' })
    // u3 is invited: in the team list by address, with no name yet.
    expect(await within(region).findByText('Alex invited u3@x.com')).toBeInTheDocument()
    expect(await within(region).findByText('Alex moved Bob into “Group 1”')).toBeInTheDocument()
    expect(within(region).getByText('Alex took Bob out of “Group 1”')).toBeInTheDocument()
  })
})

describe('Setup', () => {
  test('incomplete: what is left first with its action, done steps after, the desktop app as each person\'s step', async () => {
    useHome({ customGroups: 0 })
    renderWithProviders(<DashboardPage />)
    const list = await screen.findByRole('list', { name: 'Setup steps' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['Decide what people get', 'Install the desktop app', 'Connect a model', 'Invite your team'])
    expect(within(rows[0]).getByRole('link', { name: 'Make a group' })).toHaveAttribute('href', '/groups')
    expect(within(rows[1]).getByRole('link', { name: 'Download' })).toHaveAttribute('href', 'https://igni.sh/download')
    expect(within(rows[2]).getByText('Done')).toBeInTheDocument()
    expect(screen.getByText('2 of 3 done')).toBeInTheDocument()
  })

  test('complete: one line, with the steps behind Show steps', async () => {
    useHome({ customGroups: 1 })
    renderWithProviders(<DashboardPage />)
    const line = await screen.findByTestId('setup-complete')
    expect(line).toHaveTextContent('Setup complete')
    expect(screen.queryByRole('list', { name: 'Setup steps' })).not.toBeInTheDocument()
    await userEvent.click(within(line).getByRole('button', { name: 'Show steps' }))
    expect(screen.getByRole('list', { name: 'Setup steps' })).toBeInTheDocument()
  })

  test('no model connected leaves the first step to do', async () => {
    useHome({ nodes: [] })
    renderWithProviders(<DashboardPage />)
    const list = await screen.findByRole('list', { name: 'Setup steps' })
    expect(await within(list).findByRole('link', { name: 'Connect a model' })).toHaveAttribute('href', '/models')
  })
})

describe('Tabs', () => {
  test('an org admin gets four tabs; the Overview counts what waits', async () => {
    useHome()
    renderWithProviders(<DashboardPage />)
    await screen.findByRole('button', { name: 'Overview7' })
    expect(tabNames()).toEqual(['Overview7', 'Usage', 'People & access', 'Cloud & models'])
    expect(screen.getByRole('button', { name: /Overview/ })).toHaveAttribute('aria-pressed', 'true')
  })

  test('nothing waiting, no count', async () => {
    useHome({ calm: true })
    renderWithProviders(<DashboardPage />)
    await screen.findByTestId('nothing-needs-you')
    expect(tabNames()[0]).toBe('Overview')
  })

  test('a tab is kept in the address and shows only its own sections', async () => {
    useHome()
    renderWithProviders(<DashboardPage />)
    await needsList()
    await userEvent.click(screen.getByRole('button', { name: 'Cloud & models' }))
    expect(await screen.findByRole('list', { name: 'Profiles' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Needs you' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cloud & models' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('a tab the role does not get falls back to the Overview', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=server' })
    expect(await needsList()).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'This server · every organisation' })).not.toBeInTheDocument()
  })

  test('the at-a-glance tiles each lead to their tab', async () => {
    useHome()
    renderWithProviders(<DashboardPage />)
    const tiles = await screen.findByRole('list', { name: 'At a glance' })
    expect(await within(tiles).findByRole('link', { name: /Usage\s*2\.5M\s*tokens · 42 requests/ })).toHaveAttribute('href', '/dashboard?tab=usage')
    expect(await within(tiles).findByRole('link', { name: /People\s*2 of 3\s*used igni this week · 1 invited/ })).toHaveAttribute('href', '/dashboard?tab=people')
    expect(await within(tiles).findByRole('link', { name: /Cloud workspaces\s*4 of 10\s*app spaces · 2 with background access/ })).toHaveAttribute('href', '/dashboard?tab=cloud')
    expect(await within(tiles).findByRole('link', { name: /Models\s*Working\s*1 of 2 connected/ })).toHaveAttribute('href', '/dashboard?tab=cloud')
    expect(within(tiles).queryByRole('link', { name: /Licence/ })).not.toBeInTheDocument()
  })

  test('people & access lists the keys that expire within 14 days with their owners', async () => {
    useHome()
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=people' })
    const list = await screen.findByRole('list', { name: 'Keys expiring soon' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Bob laptop')
    expect(rows[0]).toHaveTextContent('Owner: Bob')
    expect(rows[1]).toHaveTextContent('Owner: You')
  })
})

describe('Roles', () => {
  test("an org admin is not shown the licence's warnings, which only a super admin can act on", async () => {
    useHome({ calm: true })
    server.use(http.get('/v1/portal/licence/notice', () => HttpResponse.json({ warnings: [{ module: 'fleet', state: 'grace', message: 'Fleet lapsed.' }] })))
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByTestId('nothing-needs-you')).toBeInTheDocument()
  })

  test("a waiting platform component's Review opens it on the Platform page", async () => {
    useHome({ superAdmin: true })
    server.use(
      http.get('/v1/portal/clients', () =>
        HttpResponse.json([
          { client_id: 'c9', name: 'CodeIndex', state: 'pending', kind: 'service' },
          { client_id: 'gw 1', name: 'Fleet gateway', state: 'pending', kind: 'platform' },
        ]),
      ),
    )
    renderWithProviders(<DashboardPage />)
    const list = await needsList()
    expect(await within(list).findByRole('link', { name: 'Review Fleet gateway' })).toHaveAttribute('href', '/platform/gw%201')
    expect(within(list).getByRole('link', { name: 'Review CodeIndex' })).toHaveAttribute('href', '/services/c9')
  })

  test('a super admin gets the licence and server tabs, and extensions and server warnings to act on', async () => {
    useHome({ superAdmin: true })
    renderWithProviders(<DashboardPage />)
    const list = await needsList()
    await screen.findByRole('button', { name: 'Overview9' })
    expect(tabNames()).toEqual(['Overview9', 'Usage', 'People & access', 'Cloud & models', 'Extensions & licence', 'Server'])
    expect(await within(list).findByRole('link', { name: 'Review CodeIndex' })).toHaveAttribute('href', '/services/c9')
    expect(within(list).getByRole('link', { name: /Open the self-hosting guide/ })).toHaveAttribute('target', '_blank')
    // A super admin manages connections, so the action opens the connection itself.
    expect(within(list).getByRole('link', { name: 'Open openai-main' })).toHaveAttribute('href', '/inference/nodes/openai-main/edit')
    const tiles = screen.getByRole('list', { name: 'At a glance' })
    expect(await within(tiles).findByRole('link', { name: /Licence\s*40 days left\s*Fleet · 1 extension licensed/ })).toHaveAttribute('href', '/dashboard?tab=licence')
  })

  test("a super admin is asked to review a profile whose build waits for approval; an org admin is not", async () => {
    const waiting = {
      org_id: 'org-1',
      default_profile_id: 'p-default',
      caps: { max_memory_mib: 8192, max_vcpus: 4, max_idle_before_pause_s: null },
      quota: { org_id: 'org-1', awake_vm_seconds_per_month: null, enforced: false, updated_at: null },
      profiles: [{ ...BROWSER, last_build: REFUSED_BUILD }],
      groups: [],
      apps: [],
    }
    useHome({ superAdmin: true })
    server.use(http.get('/v1/portal/orgs/:orgId/vm-profiles', () => HttpResponse.json(waiting)))
    const { unmount } = renderWithProviders(<DashboardPage />)
    const list = await needsList()
    expect(await within(list).findByRole('link', { name: 'Review Browser' })).toHaveAttribute('href', '/cloud-workspaces/profiles/p-browser')
    expect(within(list).getByText('Browser is waiting for your approval')).toBeInTheDocument()
    unmount()

    useHome({ calm: true })
    server.use(http.get('/v1/portal/orgs/:orgId/vm-profiles', () => HttpResponse.json(waiting)))
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByTestId('nothing-needs-you')).toBeInTheDocument()
  })

  test('the server tab: organisations, model health, limits and warnings', async () => {
    useHome({ superAdmin: true })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=server' })
    const strip = await screen.findByRole('region', { name: 'This server · every organisation' })
    expect(await within(strip).findByText('7 people')).toBeInTheDocument()
    expect(within(strip).getByText('2')).toBeInTheDocument()
    expect(await within(strip).findByText(/8 GB · 4 CPUs · 200 GB per workspace/)).toBeInTheDocument()
    expect(await within(strip).findByText('40 steps · 5 min per agent turn')).toBeInTheDocument()
    expect(await within(strip).findByText('1 profile here asks for more')).toBeInTheDocument()
    expect(within(strip).getByText('1 warning')).toBeInTheDocument()
    expect(within(strip).getByText('1 of 2 connected')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Server warnings' })).getByText('Sign-in codes are written to the log.')).toBeInTheDocument()
  })

  test('the licence tab: each module, its days left and its band', async () => {
    useHome({ superAdmin: true })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=licence' })
    const licence = await screen.findByRole('region', { name: 'Extensions & licence' })
    expect(await within(licence).findByText('Acme')).toBeInTheDocument()
    expect(await within(licence).findByText('Expires in 40 days · 12 of 50 people · reported just now')).toBeInTheDocument()
    expect(within(licence).getByText('Licensed')).toBeInTheDocument()
    expect(within(licence).queryByText('Over the band')).not.toBeInTheDocument()
  })

  test('the licence tab: a module that has not reported says so, never a number', async () => {
    useHome({ superAdmin: true })
    server.use(http.get('/v1/portal/licence/seats', () => HttpResponse.json({ modules: [] })))
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=licence' })
    const licence = await screen.findByRole('region', { name: 'Extensions & licence' })
    expect(await within(licence).findByText('Expires in 40 days · Up to 50 people · count not reported')).toBeInTheDocument()
  })

  test('the licence tab: over the band says so', async () => {
    useHome({ superAdmin: true })
    server.use(http.get('/v1/portal/licence/seats', () => HttpResponse.json({ modules: [{ ...SEATS[0], people: 64, over_band: true }] })))
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=licence' })
    const licence = await screen.findByRole('region', { name: 'Extensions & licence' })
    expect(await within(licence).findByText('Over the band')).toBeInTheDocument()
    expect(within(licence).getByText(/64 of 50 people/)).toBeInTheDocument()
  })

  test('the licence tab on an older server: the band alone, and why there is no count', async () => {
    useHome({ superAdmin: true, insights: 'absent' })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=licence' })
    const licence = await screen.findByRole('region', { name: 'Extensions & licence' })
    expect(await within(licence).findByText('People counted against the band: not available on this server version.')).toBeInTheDocument()
    expect(within(licence).getByText('Expires in 40 days · Up to 50 people')).toBeInTheDocument()
    expect(within(licence).queryByRole('alert')).not.toBeInTheDocument()
  })

  test("a member sees their own Home: two tabs, their group, the app and their keys, nobody else's", async () => {
    useHome({ role: 'member' })
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => seen.push(new URL(request.url).pathname))
    renderWithProviders(<DashboardPage />)
    const list = await needsList()
    await screen.findByRole('button', { name: 'Overview1' })
    expect(tabNames()).toEqual(['Overview1', 'Usage'])
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(within(list).getByText('Your key “CI runner” expires in 5 days')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /Your usage\s*1\.5M\s*tokens · 42 requests, last 30 days/ })).toHaveAttribute('href', '/dashboard?tab=usage')
    const group = screen.getByRole('region', { name: 'Your group' })
    expect(await within(group).findByText('Group 1')).toBeInTheDocument()
    expect(within(group).getByText('In the cloud')).toBeInTheDocument()
    expect(within(group).getByText('igni-1')).toBeInTheDocument()
    expect(within(group).getByText('4')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'The desktop app' })).toBeInTheDocument()
    const keys = screen.getByRole('region', { name: 'Your API keys' })
    expect(await within(keys).findByText('Key in use')).toBeInTheDocument()
    for (const admin of ['People', 'Cloud workspaces', 'Models', 'Recent activity']) expect(screen.queryByRole('region', { name: admin })).not.toBeInTheDocument()
    expect(seen.filter((p) => /\/portal\/(team|inference|audit-events|group-memberships|orgs\/|clients|licence$)/.test(p))).toEqual([])
    server.events.removeAllListeners()
  })

  test("a member's usage tab is their own, with no toggle", async () => {
    useHome({ role: 'member' })
    renderWithProviders(<DashboardPage />, { route: '/dashboard?tab=usage' })
    expect(await screen.findByText('1.5M')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Whose usage' })).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Busiest people' })).not.toBeInTheDocument()
  })
})
