/**
 * Agent limits, the admin's tab of Groups: the organisation's own limits on
 * an agent's turn, in place of the server's defaults, which the tab shows.
 * They reach every member's sessions in their group's pack.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { GroupsPage } from '../GroupsPage'
import { chooseOption } from '../../test/chooseOption'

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
  return { ...UNSET, org_id: 'o1', defaults: CAPS, effective: CAPS.effective, updated_by: null, updated_at: null, ...extra }
}

describe('Groups › Agent limits', () => {
  test("each limit is a row that saves on its own, inheriting the rest, with the server's default said", async () => {
    const sent: unknown[] = []
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(ADMIN)),
      http.get('/v1/portal/orgs/o1/run-quota', () => HttpResponse.json(quota())),
      http.put('/v1/portal/orgs/o1/run-quota', async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json(quota({ max_turn_seconds: 90, updated_at: '2026-11-29T10:00:00Z' }))
      }),
    )

    renderWithProviders(<GroupsPage />, { route: '/groups?tab=limits' })

    expect(await screen.findByText(/The server default is 40 steps, 300 s, 50000 tokens/)).toBeInTheDocument()
    expect(screen.getByText('0 means no limit. Default: 50000 (the server).')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()

    await userEvent.type(screen.getByRole('spinbutton', { name: 'Max time per answer (seconds)' }), '90')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ ...UNSET, max_turn_seconds: 90 }])
    expect(await screen.findByText('Saved')).toBeInTheDocument()

    await chooseOption(screen.getByRole('combobox', { name: 'Stop if it repeats the same action' }), 'On')
    await expect.poll(() => sent.length).toBe(2)
    expect(sent[1]).toEqual({ ...UNSET, max_turn_seconds: 90, detect_loops: true })
  })

  test('leaving a field unchanged sends nothing, and a bad number is refused before sending', async () => {
    const sent: unknown[] = []
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(ADMIN)),
      http.get('/v1/portal/orgs/o1/run-quota', () => HttpResponse.json(quota())),
      http.put('/v1/portal/orgs/o1/run-quota', async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json(quota())
      }),
    )
    renderWithProviders(<GroupsPage />, { route: '/groups?tab=limits' })
    const steps = await screen.findByRole('spinbutton', { name: 'Max steps per answer' })
    await userEvent.click(steps)
    await userEvent.tab()
    await userEvent.type(steps, '0')
    await userEvent.tab()
    expect(await screen.findByText(/Enter a whole number of at least 1/)).toBeInTheDocument()
    expect(sent).toEqual([])
  })

  test("a limit above the server's default saves like any other", async () => {
    const sent: unknown[] = []
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(ADMIN)),
      http.get('/v1/portal/orgs/o1/run-quota', () => HttpResponse.json(quota())),
      http.put('/v1/portal/orgs/o1/run-quota', async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json(quota({ max_tool_calls: 99 }))
      }),
    )

    renderWithProviders(<GroupsPage />, { route: '/groups?tab=limits' })
    await userEvent.type(await screen.findByRole('spinbutton', { name: 'Max steps per answer' }), '99')
    await userEvent.tab()

    await expect.poll(() => sent).toEqual([{ ...UNSET, max_tool_calls: 99 }])
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('says why the server refused a limit, on that row', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(ADMIN)),
      http.get('/v1/portal/orgs/o1/run-quota', () => HttpResponse.json(quota())),
      http.put('/v1/portal/orgs/o1/run-quota', () =>
        HttpResponse.json({ detail: 'Only an admin of this organisation can change its limits' }, { status: 403 }),
      ),
    )

    renderWithProviders(<GroupsPage />, { route: '/groups?tab=limits' })
    await userEvent.type(await screen.findByRole('spinbutton', { name: 'Max steps per answer' }), '99')
    await userEvent.tab()

    expect(await screen.findByText('Only an admin of this organisation can change its limits')).toBeInTheDocument()
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  })

  test('is not a tab for a member', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...ADMIN, role: 'member' })))

    renderWithProviders(<GroupsPage />, { route: '/groups?tab=limits' })

    expect(await screen.findByRole('button', { name: /Your groups/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Agent limits' })).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton', { name: 'Max steps per answer' })).not.toBeInTheDocument()
  })

  test("reads and sets the active organisation's own limits, never the server's", async () => {
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => {
      seen.push(`${request.method} ${new URL(request.url).pathname}`)
    })
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json({ ...ADMIN, org_id: 'o2', org_display_name: 'Beta' })),
      http.get('/v1/portal/orgs/o2/run-quota', () => HttpResponse.json(quota({ org_id: 'o2' }))),
      http.put('/v1/portal/orgs/o2/run-quota', () => HttpResponse.json(quota({ org_id: 'o2' }))),
    )
    renderWithProviders(<GroupsPage />, { route: '/groups?tab=limits' })

    expect(await screen.findByText('Beta: agent limits')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Max steps per answer' }), '20')
    await userEvent.tab()
    await expect.poll(() => seen).toContain('PUT /v1/portal/orgs/o2/run-quota')
    expect(seen).toContain('GET /v1/portal/orgs/o2/run-quota')
    expect(seen.filter((r) => r.includes('run-caps') || r.includes('/orgs/o1/'))).toEqual([])
    server.events.removeAllListeners()
  })
})
