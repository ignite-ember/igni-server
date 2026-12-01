/**
 * Cloud workspaces: one page whose header tabs are Profiles (an admin's),
 * Commands and Background access, kept in `?tab=`.
 */
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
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
const VM_QUOTA = { org_id: 'demo-org-001', awake_vm_seconds_per_month: 40 * 3600, enforced: false, updated_at: null }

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
  )
}

describe('CloudWorkspacesPage', () => {
  test('an admin lands on Profiles, under one h1, and switches tabs', async () => {
    serve('admin')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces' })

    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).getByRole('button', { name: /^Profiles/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Cloud workspaces')
    expect(await screen.findByRole('button', { name: 'New profile' })).toBeInTheDocument()

    await userEvent.click(within(tabs).getByRole('button', { name: /^Background access/ }))
    expect(await screen.findByText('No background access yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New profile' })).not.toBeInTheDocument()
  })

  test('opens the tab named in ?tab=', async () => {
    serve('admin')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=commands' })
    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).getByRole('button', { name: /^Commands/ })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByText('Run a command')).toBeInTheDocument()
  })

  test('a member gets Commands and Background access, never Profiles', async () => {
    serve('member')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=profiles' })
    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).queryByRole('button', { name: /^Profiles/ })).not.toBeInTheDocument()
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

  test('an org admin reads the monthly awake time; the server lets only a super admin set it', async () => {
    serve('admin')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })
    expect(await screen.findByTestId('awake-allowance')).toHaveTextContent('40 hours')
    expect(screen.getByText(/Set by this server's super admins/)).toBeInTheDocument()
    expect(screen.queryByRole('spinbutton', { name: 'Awake hours per month' })).not.toBeInTheDocument()
  })

  test("a super admin sets this organisation's awake time here", async () => {
    serve('admin', true)
    let sent: unknown = null
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/vm-quota', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ ...VM_QUOTA, awake_vm_seconds_per_month: 10 * 3600 })
      }),
    )
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })
    const hours = await screen.findByRole('spinbutton', { name: 'Awake hours per month' })
    await userEvent.clear(hours)
    await userEvent.type(hours, '10')
    await userEvent.tab()
    await vi.waitFor(() => expect(sent).toEqual({ awake_vm_seconds_per_month: 36000 }))
  })

  test('a member has no Limits tab', async () => {
    serve('member')
    renderWithProviders(<CloudWorkspacesPage />, { route: '/cloud-workspaces?tab=limits' })
    const tabs = await screen.findByRole('group', { name: 'Cloud workspaces' })
    expect(within(tabs).queryByRole('button', { name: /^Limits/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton', { name: 'Most spaces per app' })).not.toBeInTheDocument()
  })
})
