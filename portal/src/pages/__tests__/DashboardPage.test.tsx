/**
 * Home (DashboardPage): the setup checklist from real state, the quiet
 * tiles, and usage only when there is some.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { DashboardPage } from '../DashboardPage'

const ME = {
  user_id: 'u1',
  email: 'alex@ember.sh',
  full_name: 'Alex Chen',
  created_at: '2026-01-01T00:00:00Z',
  role: 'admin',
  org_id: 'org-1',
  organizations: [{ id: 'org-1', slug: 'demo', display_name: 'Demo', role: 'admin' }],
}

const HEALTHY = {
  nodes: [{ id: 'n1', models: ['igni-1'], health: { state: 'healthy', detail: null, latency_ms: 10 } }],
  total_in_flight: 0,
  total_capacity: 8,
  utilization: 0,
  registration_enabled: false,
  heartbeat_interval_seconds: 30,
}

function groups(custom: number) {
  const list = [{ id: 'g0', name: 'Default', is_default: true, member_count: 3, entry_count: 20 }]
  for (let i = 0; i < custom; i++) list.push({ id: `g${i + 1}`, name: `g${i + 1}`, is_default: false, member_count: 0, entry_count: 0 })
  return { groups: list, total: list.length }
}

function useDashboardHandlers(opts?: { usageEmpty?: boolean; usageError?: boolean; role?: 'admin' | 'member'; customGroups?: number; inference?: 'healthy' | 'none' | 'forbidden' }) {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json({ ...ME, role: opts?.role ?? 'admin' })),
    http.get('/v1/portal/groups', () => HttpResponse.json(groups(opts?.customGroups ?? 0))),
    http.get('/v1/portal/inference', () => {
      if (opts?.inference === 'forbidden') return HttpResponse.json({ detail: 'no' }, { status: 403 })
      return HttpResponse.json(opts?.inference === 'none' ? { ...HEALTHY, nodes: [] } : HEALTHY)
    }),
    http.get('/v1/portal/usage', () => {
      if (opts?.usageError) return HttpResponse.json({ detail: 'boom' }, { status: 500 })
      return HttpResponse.json({
        data: opts?.usageEmpty
          ? []
          : [{ date: '2026-05-01', input_tokens: 1000, output_tokens: 500, total_tokens: 1500, request_count: 7 }],
        total_tokens: opts?.usageEmpty ? 0 : 1_500_000,
        total_input_tokens: opts?.usageEmpty ? 0 : 1_000_000,
        total_output_tokens: opts?.usageEmpty ? 0 : 500_000,
        total_requests: opts?.usageEmpty ? 0 : 42,
      })
    }),
    http.get('/v1/portal/team', () =>
      HttpResponse.json({
        members: [
          { id: 'u1', user_id: 'u1', email: ME.email, full_name: 'Alex', role: 'admin', tier: 'pro', status: 'active', total_requests: 0, total_tokens: 0, last_active: null, joined_at: '2026-01-01T00:00:00Z', assigned_by: null },
          { id: 'u2', user_id: 'u2', email: 'b@x.com', full_name: 'Bob', role: 'member', tier: 'lite', status: 'active', total_requests: 0, total_tokens: 0, last_active: null, joined_at: '2026-02-01T00:00:00Z', assigned_by: 'u1' },
          { id: 'u3', user_id: 'u3', email: 'i@x.com', full_name: null, role: 'member', tier: 'lite', status: 'invited', total_requests: 0, total_tokens: 0, last_active: null, joined_at: '2026-03-01T00:00:00Z', assigned_by: 'u1' },
        ],
        total: 3,
      }),
    ),
  )
}

describe('Home', () => {
  test('one h1 that says Home, as the nav does, with the org and the period beneath', async () => {
    useDashboardHandlers()
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByText(/Demo · last 30 days/)).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Home')
    expect(screen.getByTestId('dashboard')).toBeInTheDocument()
  })

  test('an admin with setup left sees the checklist, ticked from real state', async () => {
    useDashboardHandlers({ customGroups: 0 })
    renderWithProviders(<DashboardPage />)
    const list = await screen.findByRole('list', { name: 'Setup steps' })
    expect(await within(list).findByRole('link', { name: /^Connect a model\s*\(done\)$/ })).toHaveAttribute('href', '/models')
    expect(within(list).getByRole('link', { name: /^Decide what people get\s*\(to do\)$/ })).toHaveAttribute('href', '/groups')
    // Two others are in the team (one active, one invited).
    expect(within(list).getByRole('link', { name: /^Invite your team\s*\(done\)$/ })).toHaveAttribute('href', '/team')
    const install = within(list).getByRole('link', { name: 'Install the desktop app' })
    expect(install).toHaveAttribute('href', 'https://igni.sh/download')
    expect(install).toHaveAttribute('target', '_blank')
    expect(install).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByRole('heading', { name: 'Set up Demo' })).toBeInTheDocument()
  })

  test('each step is a card whose state is a chip, and the panel counts what is done', async () => {
    useDashboardHandlers({ customGroups: 0 })
    renderWithProviders(<DashboardPage />)
    const list = await screen.findByRole('list', { name: 'Setup steps' })

    await within(list).findByRole('link', { name: /^Connect a model\s*\(done\)$/ })
    expect(within(within(list).getByRole('listitem', { name: 'Connect a model' })).getByText('Done')).toBeInTheDocument()
    expect(within(within(list).getByRole('listitem', { name: 'Decide what people get' })).getByText('To do')).toBeInTheDocument()
    // The app install is each person's, so the server cannot tick it and it is not counted.
    expect(within(within(list).getByRole('listitem', { name: 'Install the desktop app' })).getByText('Each person')).toBeInTheDocument()
    expect(screen.getByText('2 of 3 done')).toBeInTheDocument()
  })

  test('the checklist goes once every step is done', async () => {
    useDashboardHandlers({ customGroups: 1 })
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByText('igni-1 · Working')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Setup steps' })).not.toBeInTheDocument()
  })

  test('no model connected leaves the first step open', async () => {
    useDashboardHandlers({ customGroups: 1, inference: 'none' })
    renderWithProviders(<DashboardPage />)
    const list = await screen.findByRole('list', { name: 'Setup steps' })
    expect(await within(list).findByRole('link', { name: /^Connect a model\s*\(to do\)$/ })).toBeInTheDocument()
  })

  test('a member never sees the checklist, and a hidden model status says who manages it', async () => {
    useDashboardHandlers({ role: 'member', inference: 'forbidden' })
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByText('Managed by your admin')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Setup steps' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Whose usage' })).not.toBeInTheDocument()
  })

  test('the People tile counts active and invited people', async () => {
    useDashboardHandlers()
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByText('2 active · 1 invited')).toBeInTheDocument()
  })

  test('usage shows tokens with their gloss and requests to the model', async () => {
    useDashboardHandlers()
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByText('1.5M')).toBeInTheDocument()
    expect(screen.getByText(/≈ words the model read/)).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText(/requests to the model/)).toBeInTheDocument()
  })

  test('an admin can switch usage between You and Team', async () => {
    useDashboardHandlers({ customGroups: 1 })
    renderWithProviders(<DashboardPage />)
    const you = await screen.findByRole('button', { name: 'You' })
    const team = screen.getByRole('button', { name: 'Team' })
    expect(you).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(team)
    expect(team).toHaveAttribute('aria-pressed', 'true')
    expect(you).toHaveAttribute('aria-pressed', 'false')
  })

  test('no usage means no usage section and no toggle', async () => {
    useDashboardHandlers({ usageEmpty: true })
    renderWithProviders(<DashboardPage />)
    await screen.findByText(/last 30 days/)
    await screen.findByText('2 active · 1 invited')
    expect(screen.queryByRole('heading', { name: 'Usage' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Team' })).not.toBeInTheDocument()
  })

  test('says so when some data could not load', async () => {
    useDashboardHandlers({ usageError: true })
    renderWithProviders(<DashboardPage />)
    expect(await screen.findByText(/Some data could not be loaded/i)).toBeInTheDocument()
  })
})
