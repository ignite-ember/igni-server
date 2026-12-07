/**
 * Server › Models & limits › Server limits › Running at once: a super
 * admin's rows, each saving alone with the rest as they were; the old-Fleet
 * and applying notes; left out for a server without running limits.
 */
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'

import { CloudLimitsPage } from '../../../pages/CloudLimitsPage'
import { CAPS } from '../../../test/contract/capacity'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import type { PlatformCapacityCaps } from '../types'

const BOSS = { user_id: 'boss', email: 'boss@acmecorp.io', full_name: 'The Boss', created_at: '2026-01-01T00:00:00Z', organizations: [], is_super_admin: true }
const VM_CAPS = { max_memory_mib: 4096, max_vcpus: 4, max_idle_before_pause_s: 600, max_volume_gib: 20, max_erase_after_idle_days: null, max_pause_s: 3600, updated_at: null }
const UNSET = { max_tool_calls: null, max_turn_seconds: null, max_turn_tokens: null, detect_loops: null }

function serve(caps: PlatformCapacityCaps | null, sent: unknown[] = [], me: object = BOSS) {
  let current = caps
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(me)),
    http.get('/v1/portal/vm-caps', () => HttpResponse.json(VM_CAPS)),
    http.get('/v1/portal/space-caps', () => HttpResponse.json({ max_spaces_per_app: 5, max_spaces_per_org: null, updated_at: null })),
    http.get('/v1/portal/run-caps', () => HttpResponse.json({ ...UNSET, effective: {}, updated_by: null, updated_at: null })),
    http.get('/v1/portal/capacity-caps', () => (current ? HttpResponse.json(current) : new HttpResponse(null, { status: 404 }))),
    http.put('/v1/portal/capacity-caps', async ({ request }) => {
      const body = (await request.json()) as Partial<PlatformCapacityCaps>
      sent.push(body)
      if (body.max_running === 7) return HttpResponse.json({ detail: 'At most 100000.' }, { status: 422 })
      current = { ...(current as PlatformCapacityCaps), ...body }
      return HttpResponse.json(current)
    }),
  )
}

async function section() {
  return within(await screen.findByRole('region', { name: 'Running at once' }))
}

describe('Server limits › Running at once', () => {
  test('every row, with the server values and the copy of each', async () => {
    serve({ ...CAPS, max_running: null, max_wait_s: 900, aging_step_s: 60, default_priority: 5 })
    renderWithProviders(<CloudLimitsPage />)
    const s = await section()
    const limit = s.getByRole('spinbutton', { name: 'Apps running at once in each organisation' })
    expect(limit).toHaveValue(null)
    expect(limit).toHaveAttribute('placeholder', 'No limit')
    expect(s.getByText('Apps and their spaces together. Each organisation can be given its own limit.')).toBeInTheDocument()
    expect(s.getByRole('switch', { name: "Count people's workspaces too" })).toHaveAttribute('aria-checked', 'false')
    expect(s.getByRole('spinbutton', { name: 'Longest wait for room (minutes)' })).toHaveValue(15)
    expect(s.getByRole('spinbutton', { name: 'Priority of an organisation' })).toHaveValue(5)
    expect(s.getByRole('spinbutton', { name: 'Waiting work moves up one priority every (minutes)' })).toHaveValue(1)
    expect(s.getByText(/Workspaces already running keep running\./)).toBeInTheDocument()
    expect(s.queryByRole('status')).not.toBeInTheDocument()
  })

  test('one row saves with the rest as they were, in seconds, with "Saved"', async () => {
    const sent: unknown[] = []
    serve(CAPS, sent)
    renderWithProviders(<CloudLimitsPage />)
    const s = await section()
    const wait = s.getByRole('spinbutton', { name: 'Longest wait for room (minutes)' })
    await userEvent.clear(wait)
    await userEvent.type(wait, '20')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ max_running: null, count_people: false, default_priority: 5, max_wait_s: 1200, aging_step_s: 60 }])
    expect(await s.findByText('Saved')).toBeInTheDocument()

    const limit = s.getByRole('spinbutton', { name: 'Apps running at once in each organisation' })
    await userEvent.type(limit, '12')
    await userEvent.tab()
    // The second save carries the first one's value, not the value the page opened with.
    await expect.poll(() => sent[1]).toEqual({ max_running: 12, count_people: false, default_priority: 5, max_wait_s: 1200, aging_step_s: 60 })
  })

  test('the switch saves at once; aging is saved in seconds', async () => {
    const sent: unknown[] = []
    serve(CAPS, sent)
    renderWithProviders(<CloudLimitsPage />)
    const s = await section()
    await userEvent.click(s.getByRole('switch', { name: "Count people's workspaces too" }))
    await expect.poll(() => sent).toEqual([expect.objectContaining({ count_people: true })])
    expect(s.getByRole('switch', { name: "Count people's workspaces too" })).toHaveAttribute('aria-checked', 'true')
    const aging = s.getByRole('spinbutton', { name: 'Waiting work moves up one priority every (minutes)' })
    await userEvent.clear(aging)
    await userEvent.type(aging, '2.5')
    await userEvent.tab()
    await expect.poll(() => sent[1]).toEqual(expect.objectContaining({ aging_step_s: 150, count_people: true }))
  })

  test('out of range is refused at the row, before anything is sent; a server refusal is said there too', async () => {
    const sent: unknown[] = []
    serve(CAPS, sent)
    renderWithProviders(<CloudLimitsPage />)
    const s = await section()
    const priority = s.getByRole('spinbutton', { name: 'Priority of an organisation' })
    await userEvent.clear(priority)
    await userEvent.type(priority, '10')
    await userEvent.tab()
    expect(await s.findByText('Between 1 and 9.')).toBeInTheDocument()
    const wait = s.getByRole('spinbutton', { name: 'Longest wait for room (minutes)' })
    await userEvent.clear(wait)
    await userEvent.type(wait, '61')
    await userEvent.tab()
    expect(await s.findByText('At most 60 minutes.')).toBeInTheDocument()
    expect(sent).toEqual([])
    await userEvent.type(s.getByRole('spinbutton', { name: 'Apps running at once in each organisation' }), '7')
    await userEvent.tab()
    expect(await s.findByText('At most 100000.')).toHaveAttribute('role', 'alert')
  })

  test('an old Fleet: the limits are said to take effect with 0.1.17, and stay editable', async () => {
    serve({ ...CAPS, enforced: false, supported: false })
    renderWithProviders(<CloudLimitsPage />)
    const s = await section()
    expect(s.getByRole('status')).toHaveTextContent('These limits take effect once this server runs Fleet 0.1.17 or later.')
    expect(s.getByRole('spinbutton', { name: 'Apps running at once in each organisation' })).toBeEnabled()
  })

  test('saved but not applied: "Saved. Applying…"', async () => {
    serve({ ...CAPS, enforced: false, supported: true })
    renderWithProviders(<CloudLimitsPage />)
    const s = await section()
    expect(s.getByRole('status')).toHaveTextContent('Saved. Applying…')
  })

  test('a server without running limits: no section at all', async () => {
    serve(CAPS)
    const { unmount } = renderWithProviders(<CloudLimitsPage />)
    await section()
    unmount()
    serve(null)
    renderWithProviders(<CloudLimitsPage />)
    await screen.findByRole('spinbutton', { name: 'Most memory (GB)' })
    expect(screen.queryByRole('region', { name: 'Running at once' })).not.toBeInTheDocument()
  })

  test('nobody but a super admin sees it', async () => {
    serve(CAPS)
    const { unmount } = renderWithProviders(<CloudLimitsPage />)
    await section()
    unmount()
    serve(CAPS, [], { ...BOSS, is_super_admin: false })
    renderWithProviders(<CloudLimitsPage />)
    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Running at once' })).not.toBeInTheDocument()
  })
})
