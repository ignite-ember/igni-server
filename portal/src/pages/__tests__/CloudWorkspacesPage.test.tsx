/**
 * Cloud workspaces: one page whose header tabs are Usage, Profiles and
 * Assignments (an admin's), Commands, Background access and Limits, kept
 * in `?tab=`.
 */
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { useLocation } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { CloudWorkspacesPage } from '../CloudWorkspacesPage'

function meAs(role: 'admin' | 'member', isSuperAdmin = false) {
  return {
    is_super_admin: isSuperAdmin,
    user_id: 'demo-user-001',
    email: 'alex@ember.sh',
    full_name: 'Alex',
    created_at: '2026-01-01T00:00:00Z',
    role,
    org_id: 'demo-org-001',
    organizations: [{ id: 'demo-org-001', slug: 'demo', display_name: 'Demo', role }],
  }
}

const OVERVIEW = {
  profiles: [],
  groups: [],
  apps: [],
  caps: { max_memory_mib: 8192, max_vcpus: 4, max_idle_before_pause_s: null, max_erase_after_idle_days: null },
}

const SPACE_QUOTA = {
  org_id: 'demo-org-001',
  max_spaces_per_app: null,
  max_spaces: 20,
  caps: { max_spaces_per_app: 5, max_spaces_per_org: null, updated_at: null },
  spaces: 7,
  updated_at: null,
}
const VM_QUOTA = {
  org_id: 'demo-org-001',
  awake_vm_seconds_per_month: 40 * 3600,
  own_awake_vm_seconds_per_month: null,
  server_default_vm_seconds_per_month: null,
  effective_vm_seconds_per_month: 40 * 3600,
  exhausted: false,
  enforced: true,
  updated_at: null,
}

/** Every request the page makes, as "METHOD path". */
const seen: string[] = []

function serve(role: 'admin' | 'member', isSuperAdmin = false) {
  seen.length = 0
  server.events.removeAllListeners()
  server.events.on('request:start', ({ request }) => {
    seen.push(`${request.method} ${new URL(request.url).pathname}`)
  })
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(meAs(role, isSuperAdmin))),
    http.get('/v1/portal/orgs/demo-org-001/space-quota', () => HttpResponse.json(SPACE_QUOTA)),
    http.get('/v1/portal/orgs/demo-org-001/vm-quota', () => HttpResponse.json(VM_QUOTA)),
    http.get('/v1/vm/commands', () => HttpResponse.json({ commands: [] })),
    http.get('/v1/vm/jobs', () => HttpResponse.json({ jobs: [] })),
    http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [] })),
    http.get('/v1/portal/team', () => HttpResponse.json({ members: [] })),
    http.get('/v1/portal/groups', () => HttpResponse.json({ groups: [{ id: 'g1', name: 'Legal' }], total: 1 })),
    http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
    http.get('/v1/portal/orgs/demo-org-001/vm-profile-requests', () => HttpResponse.json({ requests: [] })),
    http.get('/v1/portal/vm-credentials', () => HttpResponse.json({ credentials: [] })),
    http.get('/v1/portal/orgs/demo-org-001/cloud-live', () => HttpResponse.json(LIVE)),
    http.get('/v1/portal/orgs/demo-org-001/cloud-usage', () => HttpResponse.json(USAGE)),
  )
}

const LIVE = {
  reported_at: '2026-12-04T10:00:00Z',
  stale: false,
  interval_s: 5,
  summary: { awake: 1, producers_total: 1, memory_used_mib: 1024, memory_capacity_mib: null, awake_seconds_today: 60 },
  producers: [
    { producer_id: 'p1', kind: 'person', name: 'Ada', user_id: null, state: 'working', awake_since: '2026-12-04T09:50:00Z', profile: 'Standard', node_id: 'node-a', cpu_pct: 20, memory_used_mib: 1024, memory_ceiling_mib: 4096 },
  ],
}
const USAGE = { start: '2026-12-04T09:45:00Z', end: '2026-12-04T10:00:00Z', step_s: 60, resolution_s: 60, times: [], figures: ['cpu', 'memory'], vms: [], nodes: [] }

/** Where the router is, shown for the test to read. */
function Where() {
  const { search } = useLocation()
  return <output data-testid="where">{search}</output>
}

describe('CloudWorkspacesPage', () => {
  test('an admin lands on Usage, first of eight tabs, under one h1, and switches tabs', async () => {
    serve('admin')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces' })

    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).getAllByRole('button').map((b) => b.textContent?.replace(/\d+$/, ''))).toEqual(['Usage', 'Profiles', 'Assignments', "People's spaces", 'Commands', 'Background access', 'Secrets', 'Limits'])
    expect(within(tabs).getByRole('button', { name: 'Usage' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Cloud workspaces')
    const now = await screen.findByRole('region', { name: 'Now' })
    expect(await within(now).findByRole('button', { name: /^Ada — working/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Live' })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(within(tabs).getByRole('button', { name: /^Profiles/ }))
    expect(await screen.findByRole('button', { name: 'New profile' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Now' })).not.toBeInTheDocument()

    await userEvent.click(within(screen.getByRole('group', { name: 'Cloud workspaces' })).getByRole('button', { name: /^Background access/ }))
    expect(await screen.findByText('No background access yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New profile' })).not.toBeInTheDocument()
  })

  test.each(['live', 'usage'])('an old ?tab=%s link lands on Usage, keeping the rest of the address', async (old) => {
    serve('admin')
    renderWithProviders(
      <>
        <CloudWorkspacesPage />
        <Where />
      </>,
      { route: `/cloud-workspaces?org=demo-org-001&tab=${old}` },
    )
    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).getByRole('button', { name: 'Usage' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(tabs).queryByRole('button', { name: 'Live' })).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('?org=demo-org-001&tab=usage'))
    expect(await screen.findByRole('region', { name: 'Now' })).toBeInTheDocument()
  })

  test('who gets which profile is a tab of its own, kept in ?tab=, and no longer on Profiles', async () => {
    serve('admin')
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, groups: [{ id: 'g1', name: 'Legal', vm_profile_id: null, member_count: 2 }] }),
      ),
    )
    renderWithProviders(
      <>
        <CloudWorkspacesPage />
        <Where />
      </>,
      { route: '/cloud-workspaces?tab=profiles' },
    )

    expect(await screen.findByRole('button', { name: 'New profile' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Profile of Legal' })).not.toBeInTheDocument()
    expect(screen.queryByText('Who gets which profile')).not.toBeInTheDocument()

    await userEvent.click(within(screen.getByRole('group', { name: 'Cloud workspaces' })).getByRole('button', { name: 'Assignments' }))
    expect(await screen.findByRole('link', { name: /Change it on the Legal group/ })).toHaveAttribute('href', '/groups/g1')
    expect(screen.getByTestId('where')).toHaveTextContent('?tab=assignments')
    expect(screen.getByRole('button', { name: 'Assignments' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: 'New profile' })).not.toBeInTheDocument()
  })

  test('?tab=assignments opens Assignments', async () => {
    serve('admin')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=assignments' })
    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).getByRole('button', { name: 'Assignments' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('region', { name: /^Groups/ })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: /^Apps/ })).toBeInTheDocument()
  })

  test('opens the tab named in ?tab=', async () => {
    serve('admin')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=commands' })
    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).getByRole('button', { name: /^Commands/ })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByText('Run a command')).toBeInTheDocument()
  })

  test.each(['profiles', 'assignments', 'usage', 'live'])('a member gets Commands and Background access, never ?tab=%s', async (asked) => {
    serve('member')
    renderWithProviders(<CloudWorkspacesPage />, { route: `/cloud-workspaces?tab=${asked}` })
    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).getAllByRole('button').map((b) => b.textContent?.replace(/\d+$/, ''))).toEqual(['Commands', 'Background access'])
    expect(screen.queryByRole('region', { name: 'Now' })).not.toBeInTheDocument()
    expect(within(tabs).getByRole('button', { name: /^Commands/ })).toHaveAttribute('aria-pressed', 'true')
  })

  test.each([
    ['an org admin', false],
    ['a super admin', true],
  ])('%s on Commands is offered only targets in this organisation', async (_who, superAdmin) => {
    serve('admin', superAdmin)
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=commands' })
    const where = await screen.findByRole('group', { name: 'Where' })
    expect(within(where).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'My workspace',
      'One person or app',
      'A group or profile',
      'The whole organisation',
    ])
    expect(screen.queryByText(/every organisation/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/platform/i)).not.toBeInTheDocument()
  })

  test("Limits are this organisation's: spaces an org admin sets within the server's caps, shown read-only", async () => {
    serve('admin')
    const sent: unknown[] = []
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/space-quota', async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>
        sent.push(body)
        return HttpResponse.json({ ...SPACE_QUOTA, ...body })
      }),
    )
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })

    const perApp = await screen.findByRole('spinbutton', { name: 'Most spaces per app' })
    expect(screen.getByText('The server allows at most 5.')).toBeInTheDocument()
    expect(screen.getByText('The server sets no maximum.')).toBeInTheDocument()
    expect(screen.getByText('In use now: 7 spaces.')).toBeInTheDocument()

    await userEvent.type(perApp, '6')
    await userEvent.tab()
    expect(await screen.findByText('The server allows at most 5.', { selector: '[role="alert"]' })).toBeInTheDocument()
    expect(sent).toEqual([])

    await userEvent.clear(perApp)
    await userEvent.type(perApp, '3')
    await userEvent.tab()
    await vi.waitFor(() => expect(sent).toEqual([{ max_spaces_per_app: 3, max_spaces: 20 }]))
    expect(seen.filter((r) => /\/(space|vm|run)-caps$/.test(r))).toEqual([])
  })

  test('an org admin reads the ceiling, which only a super admin sets', async () => {
    serve('admin')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })
    expect(await screen.findByTestId('awake-allowance')).toHaveTextContent('40 hours')
    expect(screen.getByText(/Set by a super admin for this organisation/)).toBeInTheDocument()
    expect(screen.queryByRole('spinbutton', { name: 'Most awake hours per month' })).not.toBeInTheDocument()
    expect(screen.getByTestId('awake-effective')).toHaveTextContent('40 hours')
    expect(screen.getByText('Within the allowance')).toBeInTheDocument()
  })

  test("an org admin sets the organisation's own allowance under the ceiling", async () => {
    serve('admin')
    let sent: unknown = null
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/vm-quota/own', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ ...VM_QUOTA, own_awake_vm_seconds_per_month: 10 * 3600, effective_vm_seconds_per_month: 10 * 3600 })
      }),
    )
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })
    const own = await screen.findByRole('spinbutton', { name: "This organisation's awake hours per month" })

    await userEvent.type(own, '41')
    await userEvent.tab()
    expect(await screen.findByText('At most 40: the most this organisation may use.')).toBeInTheDocument()
    expect(sent).toBeNull()

    await userEvent.clear(own)
    await userEvent.type(own, '10')
    await userEvent.tab()
    await vi.waitFor(() => expect(sent).toEqual({ own_awake_vm_seconds_per_month: 36000 }))
    expect(await screen.findByTestId('awake-effective')).toHaveTextContent('10 hours')
  })

  test('a used-up month says so', async () => {
    serve('admin')
    server.use(http.get('/v1/portal/orgs/demo-org-001/vm-quota', () => HttpResponse.json({ ...VM_QUOTA, exhausted: true })))
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })
    expect(await screen.findByText('Used up this month')).toBeInTheDocument()
  })

  test("without a ceiling the server's default is shown", async () => {
    serve('admin')
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-quota', () =>
        HttpResponse.json({ ...VM_QUOTA, awake_vm_seconds_per_month: null, server_default_vm_seconds_per_month: 100 * 3600, effective_vm_seconds_per_month: 100 * 3600 }),
      ),
    )
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })
    expect(await screen.findByTestId('awake-allowance')).toHaveTextContent('100 hours')
    expect(screen.getByText(/The server's default applies: 100 hours/)).toBeInTheDocument()
  })

  test("a super admin sets this organisation's ceiling here", async () => {
    serve('admin', true)
    let sent: unknown = null
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/vm-quota', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ ...VM_QUOTA, awake_vm_seconds_per_month: 10 * 3600 })
      }),
    )
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })
    const hours = await screen.findByRole('spinbutton', { name: 'Most awake hours per month' })
    await userEvent.clear(hours)
    await userEvent.type(hours, '10')
    await userEvent.tab()
    await vi.waitFor(() => expect(sent).toEqual({ awake_vm_seconds_per_month: 36000 }))
  })

  test("an admin sees people's spaces beside the rest; a member has no such tab", async () => {
    serve('admin')
    server.use(http.get('/v1/portal/orgs/demo-org-001/spaces', () => HttpResponse.json({ org_id: 'demo-org-001', spaces: [] })))
    const { unmount } = renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=spaces' })
    expect(await screen.findByText('Nobody has made a space')).toBeInTheDocument()
    unmount()

    serve('member')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=spaces' })
    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).queryByRole('button', { name: /spaces$/ })).not.toBeInTheDocument()
    expect(seen).not.toContain('GET /v1/portal/orgs/demo-org-001/spaces')
  })

  test('a member has no Limits tab', async () => {
    serve('member')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })
    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).queryByRole('button', { name: /^Limits/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton', { name: 'Most spaces per app' })).not.toBeInTheDocument()
  })
})
