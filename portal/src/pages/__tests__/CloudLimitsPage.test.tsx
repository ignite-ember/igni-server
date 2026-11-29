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
    HttpResponse.json({ ...UNSET, org_id: params.orgId, caps: NO_CAPS, effective: DEFAULTS, updated_by: null, updated_at: null }),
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

describe('CloudLimitsPage', () => {
  test('saves the caps, with no limit on idle time', async () => {
    let sent: unknown = null
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(BOSS)),
      ...turnLimitsUnset,
      http.get('/v1/portal/vm-caps', () =>
        HttpResponse.json({ max_memory_mib: 8192, max_vcpus: 4, max_idle_before_pause_s: 3600, updated_at: null }),
      ),
      http.get('/v1/portal/deployment/organizations', () =>
        HttpResponse.json([{ id: 'o1', slug: 'acme', display_name: 'Acme', domains: [], members: 3 }]),
      ),
      http.get('/v1/portal/orgs/o1/vm-quota', () =>
        HttpResponse.json({ org_id: 'o1', awake_vm_seconds_per_month: null, enforced: false, updated_at: null }),
      ),
      http.put('/v1/portal/vm-caps', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ max_memory_mib: 8192, max_vcpus: 4, max_idle_before_pause_s: null })
      }),
    )

    renderWithProviders(<CloudLimitsPage />)
    await userEvent.click(await screen.findByRole('checkbox', { name: /No limit on idle time/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Save limits' }))

    await expect.poll(() => sent).toEqual({
      max_memory_mib: 8192,
      max_vcpus: 4,
      max_idle_before_pause_s: null,
      max_erase_after_idle_days: null,
    })
    expect(await screen.findByText('Acme: awake VM-seconds a month')).toBeInTheDocument()
  })

  test("sets the longest an app's VM may go unwoken, keeping the volume cap as it was", async () => {
    let sent: unknown = null
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(BOSS)),
      ...turnLimitsUnset,
      http.get('/v1/portal/vm-caps', () =>
        HttpResponse.json({
          max_memory_mib: 8192,
          max_vcpus: 4,
          max_idle_before_pause_s: 3600,
          max_volume_gib: 300,
          max_erase_after_idle_days: null,
          updated_at: null,
        }),
      ),
      http.get('/v1/portal/deployment/organizations', () => HttpResponse.json([])),
      http.put('/v1/portal/vm-caps', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ max_memory_mib: 8192, max_vcpus: 4, max_idle_before_pause_s: 3600 })
      }),
    )

    renderWithProviders(<CloudLimitsPage />)
    const field = await screen.findByRole('spinbutton', { name: /unwoken before it is erased/ })
    expect(screen.getByText(/People's VMs are never erased this way/)).toBeInTheDocument()
    await userEvent.type(field, '90')
    await userEvent.click(screen.getByRole('button', { name: 'Save limits' }))

    await expect.poll(() => sent).toEqual({
      max_memory_mib: 8192,
      max_vcpus: 4,
      max_idle_before_pause_s: 3600,
      max_volume_gib: 300,
      max_erase_after_idle_days: 90,
    })
  })

  test('sets the largest volume a profile may grow to', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(BOSS)),
      ...turnLimitsUnset,
      http.get('/v1/portal/vm-caps', () =>
        HttpResponse.json({
          max_memory_mib: 8192,
          max_vcpus: 4,
          max_idle_before_pause_s: 3600,
          max_volume_gib: 300,
          max_erase_after_idle_days: null,
          updated_at: null,
        }),
      ),
      http.get('/v1/portal/deployment/organizations', () => HttpResponse.json([])),
      http.put('/v1/portal/vm-caps', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ max_memory_mib: 8192, max_vcpus: 4, max_idle_before_pause_s: 3600 })
      }),
    )

    renderWithProviders(<CloudLimitsPage />)
    const field = await screen.findByRole('spinbutton', { name: /Largest volume/ })
    expect(field).toHaveValue(300)
    await userEvent.clear(field)
    await userEvent.type(field, '120')
    await userEvent.click(screen.getByRole('button', { name: 'Save limits' }))

    await expect.poll(() => sent?.max_volume_gib).toBe(120)
  })

  test("sets the platform's turn limits, leaving the rest to igni's defaults", async () => {
    let sent: unknown = null
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(BOSS)),
      ...turnLimitsUnset,
      http.get('/v1/portal/vm-caps', () =>
        HttpResponse.json({ max_memory_mib: 8192, max_vcpus: 4, max_idle_before_pause_s: 3600, updated_at: null }),
      ),
      http.get('/v1/portal/deployment/organizations', () => HttpResponse.json([])),
      http.put('/v1/portal/run-caps', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ ...NO_CAPS, max_tool_calls: 25 })
      }),
    )

    renderWithProviders(<CloudLimitsPage />)
    const form = within(await screen.findByRole('form', { name: 'Platform turn limits' }))
    expect(form.getByRole('spinbutton', { name: 'Longest turn (s)' })).toHaveAttribute('placeholder', '300')
    expect(form.getByRole('spinbutton', { name: 'Most tokens in a turn' })).toHaveAttribute('placeholder', 'No ceiling')
    await userEvent.type(form.getByRole('spinbutton', { name: 'Most tool calls in a turn' }), '25')
    await userEvent.click(form.getByRole('button', { name: 'Save' }))

    await expect.poll(() => sent).toEqual({ ...UNSET, max_tool_calls: 25 })
  })

  test("shows each organisation's turn limits under the platform's ceiling, and who changed them", async () => {
    const caps = { ...UNSET, max_tool_calls: 30, effective: { ...DEFAULTS, max_tool_calls: 30 }, updated_by: null, updated_at: null }
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(BOSS)),
      http.get('/v1/portal/run-caps', () => HttpResponse.json(caps)),
      http.get('/v1/portal/orgs/o1/run-quota', () =>
        HttpResponse.json({
          ...UNSET,
          max_turn_seconds: 120,
          org_id: 'o1',
          caps,
          effective: { ...DEFAULTS, max_tool_calls: 30, max_turn_seconds: 120 },
          updated_by: 'admin@acme.com',
          updated_at: '2026-11-20T10:00:00Z',
        }),
      ),
      http.get('/v1/portal/vm-caps', () =>
        HttpResponse.json({ max_memory_mib: 8192, max_vcpus: 4, max_idle_before_pause_s: 3600, updated_at: null }),
      ),
      http.get('/v1/portal/deployment/organizations', () =>
        HttpResponse.json([{ id: 'o1', slug: 'acme', display_name: 'Acme', domains: [], members: 3 }]),
      ),
      http.get('/v1/portal/orgs/o1/vm-quota', () =>
        HttpResponse.json({ org_id: 'o1', awake_vm_seconds_per_month: null, enforced: false, updated_at: null }),
      ),
    )

    renderWithProviders(<CloudLimitsPage />)
    const acme = within(await screen.findByRole('listitem', { name: 'Acme: turn limits' }))

    expect(acme.getByText(/The platform allows at most: 30 tool calls, 300 s, no token ceiling/)).toBeInTheDocument()
    expect(acme.getByText(/Sessions run under: 30 tool calls, 120 s/)).toBeInTheDocument()
    expect(acme.getByRole('spinbutton', { name: 'Longest turn (s)' })).toHaveValue(120)
    expect(acme.getByText(/by admin@acme.com/)).toBeInTheDocument()
  })

  test('is not for anybody else', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...BOSS, is_super_admin: false })))

    renderWithProviders(<CloudLimitsPage />)

    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
  })
})
