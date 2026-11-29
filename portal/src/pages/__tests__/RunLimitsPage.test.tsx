/**
 * Turn limits: an org admin's own limits on an agent's turn, under the
 * platform's caps, which the page shows as the ceiling.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { RunLimitsPage } from '../RunLimitsPage'

const DEFAULTS = { max_tool_calls: 40, max_turn_seconds: 300, max_turn_tokens: 0, detect_loops: true }
const UNSET = { max_tool_calls: null, max_turn_seconds: null, max_turn_tokens: null, detect_loops: null }
const CAPS = { ...UNSET, max_turn_tokens: 50000, effective: { ...DEFAULTS, max_turn_tokens: 50000 }, updated_by: null, updated_at: null }

const ADMIN = {
  user_id: 'ada',
  email: 'ada@acme.com',
  full_name: 'Ada',
  created_at: '2026-01-01T00:00:00Z',
  role: 'admin',
  org_id: 'o1',
  org_display_name: 'Acme',
}

function quota(extra: Record<string, unknown> = {}) {
  return { ...UNSET, org_id: 'o1', caps: CAPS, effective: CAPS.effective, updated_by: null, updated_at: null, ...extra }
}

describe('RunLimitsPage', () => {
  test("shows the platform's ceiling and saves the organisation's own, leaving the rest inherited", async () => {
    let sent: unknown = null
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(ADMIN)),
      http.get('/v1/portal/orgs/o1/run-quota', () => HttpResponse.json(quota())),
      http.put('/v1/portal/orgs/o1/run-quota', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(quota({ max_turn_seconds: 90, updated_at: '2026-11-29T10:00:00Z' }))
      }),
    )

    renderWithProviders(<RunLimitsPage />)

    expect(await screen.findByText(/The platform allows at most: 40 tool calls, 300 s, 50000 tokens/)).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'Most tokens in a turn' })).toHaveAttribute('placeholder', '50000')
    expect(screen.getByText('Not changed yet.')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Longest turn (s)' }), '90')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Stop a repeated call' }), 'On')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await expect.poll(() => sent).toEqual({ ...UNSET, max_turn_seconds: 90, detect_loops: true })
    expect(await screen.findByText(/Acme saved/)).toBeInTheDocument()
  })

  test("says why the server refused a limit looser than the platform's", async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(ADMIN)),
      http.get('/v1/portal/orgs/o1/run-quota', () => HttpResponse.json(quota())),
      http.put('/v1/portal/orgs/o1/run-quota', () =>
        HttpResponse.json({ detail: 'The platform allows at most 40 tool calls in a turn' }, { status: 400 }),
      ),
    )

    renderWithProviders(<RunLimitsPage />)
    await userEvent.type(await screen.findByRole('spinbutton', { name: 'Most tool calls in a turn' }), '99')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Not saved')).toBeInTheDocument()
    expect(screen.getByText('The platform allows at most 40 tool calls in a turn')).toBeInTheDocument()
  })

  test('is not for a member', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...ADMIN, role: 'member' })))

    renderWithProviders(<RunLimitsPage />)

    expect(await screen.findByText('Organisation admins only')).toBeInTheDocument()
  })
})
