/**
 * Cloud workspaces: one page whose header tabs are Profiles (an admin's),
 * Commands and Background access, kept in `?tab=`.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { CloudWorkspacesPage } from '../CloudWorkspacesPage'

function meAs(role: 'admin' | 'member') {
  return {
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

function serve(role: 'admin' | 'member') {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(meAs(role))),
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
})
