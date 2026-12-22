/**
 * Cloud limits: the super admin's caps on every VM profile, and each
 * organisation's quota.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { CloudLimitsPage } from '../CloudLimitsPage'

const DEFAULTS = { max_tool_calls: 40, max_turn_seconds: 300, max_turn_tokens: 0, detect_loops: true }
const UNSET = { max_tool_calls: null, max_turn_seconds: null, max_turn_tokens: null, detect_loops: null }
const NO_CAPS = { ...UNSET, effective: DEFAULTS, updated_by: null, updated_at: null }

/** The turn limits as nobody has set them yet. */
const turnLimitsUnset = [
  http.get('/v1/portal/run-caps', () => HttpResponse.json(NO_CAPS)),
  http.get('/v1/portal/orgs/:orgId/run-quota', ({ params }) =>
    HttpResponse.json({ ...UNSET, org_id: params.orgId, defaults: NO_CAPS, effective: DEFAULTS, updated_by: null, updated_at: null }),
  ),
]

const BOSS = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  is_super_admin: true,
}

const CAPS = { max_memory_mib: 4096, max_vcpus: 4, max_idle_before_pause_s: 600, max_volume_gib: 20, max_erase_after_idle_days: null, max_pause_s: 3600, updated_at: null }

function serve(onPut: (body: unknown) => void) {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(BOSS)),
    http.get('/v1/portal/vm-caps', () => HttpResponse.json(CAPS)),
    http.put('/v1/portal/vm-caps', async ({ request }) => {
      onPut(await request.json())
      return HttpResponse.json(CAPS)
    }),
    ...turnLimitsUnset,
    http.get('/v1/portal/space-caps', () => HttpResponse.json({ max_spaces_per_app: 5, max_spaces_per_org: null, updated_at: null })),
    http.get('/v1/portal/awake-allowance', () => HttpResponse.json({ awake_vm_seconds_per_month: 200 * 3600, updated_at: null })),
  )
}

describe('CloudLimitsPage', () => {
  test('shows sizes in GB and minutes, and saves one setting with the rest as they were', async () => {
    const sent: unknown[] = []
    serve((b) => sent.push(b))
    renderWithProviders(<CloudLimitsPage />)
    const memory = await screen.findByRole('spinbutton', { name: 'Most memory (GB)' })
    expect(memory).toHaveValue(4)
    expect(screen.getByRole('spinbutton', { name: 'Longest idle before sleep (minutes)' })).toHaveValue(10)
    expect(screen.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument()
    await userEvent.clear(memory)
    await userEvent.type(memory, '8')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ max_memory_mib: 8192, max_vcpus: 4, max_idle_before_pause_s: 600, max_volume_gib: 20, max_erase_after_idle_days: null, max_pause_s: 3600 }])
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('Never sleep saves no idle limit at once', async () => {
    const sent: unknown[] = []
    serve((b) => sent.push(b))
    renderWithProviders(<CloudLimitsPage />)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Never sleep' }))
    await expect.poll(() => sent).toEqual([expect.objectContaining({ max_idle_before_pause_s: null })])
    expect(screen.getByRole('spinbutton', { name: 'Longest idle before sleep (minutes)' })).toBeDisabled()
  })

  test("app cleanup: empty keeps forever, a number of days is sent, and people's workspaces are said to be safe", async () => {
    const sent: unknown[] = []
    serve((b) => sent.push(b))
    renderWithProviders(<CloudLimitsPage />)
    const field = await screen.findByRole('spinbutton', { name: /Delete an app's workspace after/ })
    expect(field).toHaveAttribute('placeholder', 'Keep forever')
    expect(screen.getByText(/People's workspaces are never deleted this way/)).toBeInTheDocument()
    await userEvent.type(field, '30')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([expect.objectContaining({ max_erase_after_idle_days: 30, max_volume_gib: 20 })])
  })

  test('the longest pause in memory is shown in minutes and saved in seconds', async () => {
    const sent: unknown[] = []
    serve((b) => sent.push(b))
    renderWithProviders(<CloudLimitsPage />)
    const field = await screen.findByRole('spinbutton', { name: 'Longest a paused workspace stays in memory (minutes)' })
    expect(field).toHaveValue(60)
    expect(screen.getByText(/Paused counts as asleep/)).toBeInTheDocument()
    await userEvent.clear(field)
    await userEvent.type(field, '10')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([expect.objectContaining({ max_pause_s: 600, max_memory_mib: 4096 })])
  })

  test("sets the server's agent limits, leaving the rest to igni's defaults", async () => {
    let sent: unknown = null
    serve(() => undefined)
    server.use(
      http.put('/v1/portal/run-caps', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(NO_CAPS)
      }),
    )
    renderWithProviders(<CloudLimitsPage />)
    const group = within(await screen.findByRole('group', { name: 'Server agent limits' }))
    expect(group.getByText('Default: 300 s (igni).')).toBeInTheDocument()
    await userEvent.type(group.getByRole('spinbutton', { name: 'Max steps per answer' }), '25')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual({ ...UNSET, max_tool_calls: 25 })
  })

  test('no longer lists each organisation\'s limits or quotas', async () => {
    serve(() => undefined)
    renderWithProviders(<CloudLimitsPage />)
    await screen.findByRole('spinbutton', { name: 'Most memory (GB)' })
    expect(screen.queryByText(/awake VM-seconds/)).not.toBeInTheDocument()
    expect(screen.getByText(/Each organisation can set its own; these apply where it hasn't/)).toBeInTheDocument()
  })

  test('is not for anybody else', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...BOSS, is_super_admin: false })))
    renderWithProviders(<CloudLimitsPage />)
    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
  })

  test("the server's caps on app spaces are set here, each row saving with the other as it was", async () => {
    serve(() => {})
    const sent: unknown[] = []
    server.use(
      http.put('/v1/portal/space-caps', async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>
        sent.push(body)
        return HttpResponse.json({ ...body, updated_at: '2026-12-01T00:00:00Z' })
      }),
    )
    renderWithProviders(<CloudLimitsPage />)
    const perApp = await screen.findByRole('spinbutton', { name: 'Most spaces per app' })
    expect(perApp).toHaveValue(5)
    await userEvent.clear(perApp)
    await userEvent.type(perApp, '8')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ max_spaces_per_app: 8, max_spaces_per_org: null }])
    const perOrg = screen.getByRole('spinbutton', { name: 'Most spaces per organisation' })
    await userEvent.type(perOrg, '50')
    await userEvent.tab()
    await expect.poll(() => sent.length).toBe(2)
    expect(sent[1]).toEqual({ max_spaces_per_app: 8, max_spaces_per_org: 50 })
  })

  test("the server's default awake time is set here, in hours", async () => {
    serve(() => {})
    let sent: unknown = null
    server.use(
      http.put('/v1/portal/awake-allowance', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ awake_vm_seconds_per_month: 50 * 3600, updated_at: null })
      }),
    )
    renderWithProviders(<CloudLimitsPage />)
    const hours = await screen.findByRole('spinbutton', { name: 'Awake hours per organisation per month' })
    expect(hours).toHaveValue(200)

    await userEvent.clear(hours)
    await userEvent.type(hours, '50')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual({ awake_vm_seconds_per_month: 50 * 3600 })

    await userEvent.clear(hours)
    await userEvent.tab()
    await expect.poll(() => sent).toEqual({ awake_vm_seconds_per_month: null })
  })
})
