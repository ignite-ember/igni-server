/**
 * Cloud workspaces › Limits › Running at once. The organisation's own limit
 * comes first and is an org admin's, at most the ceiling. The super admin's
 * rows are edited by a super admin and read as one sentence each by an org
 * admin. Counts, the capped note, the old-Fleet and applying states, and no
 * comma-joined lists.
 */
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { OrgLimitsTab } from '../../cloud/limits/OrgLimitsTab'
import { orgCapacity } from '../../../test/contract/capacity'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import type { OrgCapacity } from '../types'

const FRAME = { title: 'Cloud workspaces', tabs: null }

/** The copy's own sentences with a comma in them (capacity plan §C6); anything else with one is a list someone joined. */
const WRITTEN_WITH_COMMAS = new Set([
  "How many of this organisation's workspaces may run at once. More wait for room, in order. Workspaces already running keep running.",
  "Apps and their spaces running at once. At most 10, the limit your server's administrator set.",
  "10, the limit your server's administrator set, applies.",
  "Empty: every app runs at the organisation's priority, 5. The range must include it.",
])

function serve(capacity: OrgCapacity | (() => OrgCapacity), sent: { path: string; body: unknown }[] = [], refuse?: string) {
  const read = typeof capacity === 'function' ? capacity : () => capacity
  server.use(
    http.get('/v1/portal/orgs/org-1/space-quota', () => new HttpResponse(null, { status: 404 })),
    http.get('/v1/portal/orgs/org-1/vm-quota', () => new HttpResponse(null, { status: 404 })),
    http.get('/v1/portal/orgs/org-1/capacity', () => HttpResponse.json(read())),
    http.put('/v1/portal/orgs/org-1/capacity/own', async ({ request }) => {
      sent.push({ path: 'own', body: await request.json() })
      return refuse ? HttpResponse.json({ detail: refuse }, { status: 422 }) : HttpResponse.json(read())
    }),
    http.put('/v1/portal/orgs/org-1/capacity', async ({ request }) => {
      sent.push({ path: 'org', body: await request.json() })
      return refuse ? HttpResponse.json({ detail: refuse }, { status: 422 }) : HttpResponse.json(read())
    }),
  )
}

function renderTab(isSuperAdmin: boolean) {
  return renderWithProviders(<OrgLimitsTab frame={FRAME} orgId="org-1" isSuperAdmin={isSuperAdmin} />)
}

async function section() {
  return within(await screen.findByRole('region', { name: 'Running at once' }))
}

afterEach(() => {
  vi.useRealTimers()
})

describe('the organisation\'s own limit (an org admin\'s)', () => {
  test('first row: empty is the server\'s limit, at most the ceiling, with the hint that says so', async () => {
    serve(orgCapacity())
    renderTab(false)
    const s = await section()
    const own = s.getAllByRole('spinbutton')[0]
    expect(own).toHaveAccessibleName("Your organisation's limit")
    expect(own).toHaveAttribute('placeholder', "The server's limit, 10")
    expect(own).toHaveAttribute('max', '10')
    expect(s.getByText("Apps and their spaces running at once. At most 10, the limit your server's administrator set.")).toBeInTheDocument()
  })

  test('an org admin saves it alone, with "Saved"', async () => {
    const sent: { path: string; body: unknown }[] = []
    serve(orgCapacity(), sent)
    renderTab(false)
    const s = await section()
    await userEvent.type(s.getByRole('spinbutton', { name: "Your organisation's limit" }), '6')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ path: 'own', body: { own_max_running: 6 } }])
    expect(await s.findByText('Saved')).toBeInTheDocument()
  })

  test('above the ceiling is refused at the row in the server\'s words, before anything is sent', async () => {
    const sent: { path: string; body: unknown }[] = []
    serve(orgCapacity(), sent)
    renderTab(false)
    const s = await section()
    await userEvent.type(s.getByRole('spinbutton', { name: "Your organisation's limit" }), '11')
    await userEvent.tab()
    expect(await s.findByText("At most 10, the limit your server's administrator set.")).toHaveAttribute('role', 'alert')
    expect(sent).toEqual([])
  })

  test("the server's refusal is shown at the row", async () => {
    serve(orgCapacity(), [], "At most 4, the limit your server's administrator set.")
    renderTab(false)
    const s = await section()
    await userEvent.type(s.getByRole('spinbutton', { name: "Your organisation's limit" }), '5')
    await userEvent.tab()
    expect(await s.findByText("At most 4, the limit your server's administrator set.")).toHaveAttribute('role', 'alert')
  })

  test('emptied, it saves null: the server\'s limit applies again', async () => {
    const sent: { path: string; body: unknown }[] = []
    const c = orgCapacity()
    serve({ ...c, own: { ...c.own, own_max_running: 6 }, effective: { ...c.effective, max_running: 6 } }, sent)
    renderTab(false)
    const s = await section()
    await userEvent.clear(s.getByRole('spinbutton', { name: "Your organisation's limit" }))
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ path: 'own', body: { own_max_running: null } }])
  })

  test('a stored limit above a lowered ceiling is kept and said to be capped', async () => {
    const c = orgCapacity()
    serve({ ...c, own: { ...c.own, own_max_running: 14 }, capped_by: 'server' })
    renderTab(false)
    const s = await section()
    expect(s.getByRole('spinbutton', { name: "Your organisation's limit" })).toHaveValue(14)
    expect(s.getByTestId('own-capped')).toHaveTextContent("10, the limit your server's administrator set, applies.")
  })

  test('no ceiling: no maximum, and empty is no limit', async () => {
    const c = orgCapacity()
    serve({ ...c, effective: { ...c.effective, ceiling: null, max_running: null } })
    renderTab(false)
    const s = await section()
    const own = s.getByRole('spinbutton', { name: "Your organisation's limit" })
    expect(own).toHaveAttribute('placeholder', 'No limit')
    expect(own).not.toHaveAttribute('max')
    expect(s.getByText('Apps and their spaces running at once.')).toBeInTheDocument()
  })
})

describe("an org admin reads the super admin's values", () => {
  test('one sentence each, no field for them', async () => {
    serve(orgCapacity())
    renderTab(false)
    const s = await section()
    expect(s.getAllByRole('spinbutton')).toHaveLength(1)
    expect(s.queryByRole('group', { name: "Count people's workspaces" })).not.toBeInTheDocument()
    const read = within(s.getByTestId('capacity-read'))
    expect(read.getAllByRole('paragraph').map((p) => p.textContent)).toEqual([
      "Your organisation can run 10 apps at once. Set by your server's administrator.",
      "People's workspaces do not count toward the limits.",
      "Your organisation's priority is 5.",
      'Apps may choose a priority from 3 to 8.',
      'The longest wait for room is 15 minutes.',
    ])
  })
})

describe("the super admin's rows", () => {
  test('every row, with what an empty one inherits', async () => {
    serve(orgCapacity())
    renderTab(true)
    const s = await section()
    const ceiling = s.getByRole('spinbutton', { name: "Limit set by the server's administrator" })
    expect(ceiling).toHaveValue(10)
    expect(ceiling).toHaveAttribute('placeholder', "Server's default, 20")
    expect(s.getByRole('button', { name: "Server's setting" })).toHaveAttribute('aria-pressed', 'true')
    expect(s.getByRole('spinbutton', { name: 'Priority' })).toHaveAttribute('placeholder', "Server's default, 5")
    expect(s.getByRole('spinbutton', { name: 'Lowest priority an app may choose' })).toHaveValue(3)
    expect(s.getByRole('spinbutton', { name: 'Highest priority an app may choose' })).toHaveValue(8)
    expect(s.getByRole('spinbutton', { name: 'Longest wait for room (minutes)' })).toHaveAttribute('placeholder', "Server's default, 15")
    expect(s.queryByTestId('capacity-read')).not.toBeInTheDocument()
  })

  test('one row saves the whole body of stored values, the rest as they were', async () => {
    const sent: { path: string; body: unknown }[] = []
    serve(orgCapacity(), sent)
    renderTab(true)
    const s = await section()
    const ceiling = s.getByRole('spinbutton', { name: "Limit set by the server's administrator" })
    await userEvent.clear(ceiling)
    await userEvent.type(ceiling, '12')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([
      { path: 'org', body: { max_running: 12, count_people: null, priority: null, app_priority_min: 3, app_priority_max: 8, max_wait_s: null } },
    ])
    const wait = s.getByRole('spinbutton', { name: 'Longest wait for room (minutes)' })
    await userEvent.type(wait, '5')
    await userEvent.tab()
    await expect.poll(() => sent[1]).toEqual({ path: 'org', body: expect.objectContaining({ max_wait_s: 300 }) })
  })

  test("count people's workspaces: the server's setting is null, yes and no are this organisation's", async () => {
    const sent: { path: string; body: unknown }[] = []
    serve(orgCapacity(), sent)
    renderTab(true)
    const s = await section()
    await userEvent.click(s.getByRole('button', { name: 'Yes' }))
    await expect.poll(() => sent.at(-1)).toEqual({ path: 'org', body: expect.objectContaining({ count_people: true }) })
    expect(s.getByRole('button', { name: 'Yes' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(s.getByRole('button', { name: 'No' }))
    await expect.poll(() => sent.at(-1)).toEqual({ path: 'org', body: expect.objectContaining({ count_people: false }) })
    await userEvent.click(s.getByRole('button', { name: "Server's setting" }))
    await expect.poll(() => sent.at(-1)).toEqual({ path: 'org', body: expect.objectContaining({ count_people: null }) })
    expect(s.getByText("The server's setting is no.")).toBeInTheDocument()
  })

  test("a refused choice goes back to what it was and says why", async () => {
    serve(orgCapacity(), [], 'Not allowed.')
    renderTab(true)
    const s = await section()
    await userEvent.click(s.getByRole('button', { name: 'Yes' }))
    expect(await s.findByText('Not allowed.')).toHaveAttribute('role', 'alert')
    expect(s.getByRole('button', { name: "Server's setting" })).toHaveAttribute('aria-pressed', 'true')
  })

  test("the apps' range: both or neither, in order, from 1 to 9; the server's refusal at the row", async () => {
    const sent: { path: string; body: unknown }[] = []
    serve(orgCapacity(), sent)
    renderTab(true)
    const s = await section()
    const low = s.getByRole('spinbutton', { name: 'Lowest priority an app may choose' })
    const high = s.getByRole('spinbutton', { name: 'Highest priority an app may choose' })
    await userEvent.clear(high)
    await userEvent.tab()
    expect(await s.findByText('Fill in both, or leave both empty.')).toBeInTheDocument()
    await userEvent.type(high, '2')
    await userEvent.tab()
    expect(await s.findByText('The first must not be above the second.')).toBeInTheDocument()
    await userEvent.clear(high)
    await userEvent.type(high, '12')
    await userEvent.tab()
    expect(await s.findByText('Between 1 and 9.')).toBeInTheDocument()
    expect(sent).toEqual([])
    await userEvent.clear(high)
    await userEvent.type(high, '9')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ path: 'org', body: expect.objectContaining({ app_priority_min: 3, app_priority_max: 9 }) }])
    await userEvent.clear(low)
    await userEvent.clear(high)
    await userEvent.tab()
    await expect.poll(() => sent[1]).toEqual({ path: 'org', body: expect.objectContaining({ app_priority_min: null, app_priority_max: null }) })
  })

  test("the range's refusal from the server is shown", async () => {
    serve(orgCapacity(), [], "Apps' range must include the organisation's priority, 5.")
    renderTab(true)
    const s = await section()
    const low = s.getByRole('spinbutton', { name: 'Lowest priority an app may choose' })
    await userEvent.clear(low)
    await userEvent.type(low, '6')
    await userEvent.tab()
    expect(await s.findByText("Apps' range must include the organisation's priority, 5.")).toHaveAttribute('role', 'alert')
  })
})

describe('counts and states', () => {
  test('"Running now: 7 of 10." and, on its own line, "Waiting: 3."', async () => {
    serve(orgCapacity())
    renderTab(false)
    await section()
    const running = screen.getByText('Running now: 7 of 10.')
    const waiting = screen.getByText('Waiting: 3.')
    expect(running).not.toBe(waiting)
    expect(running.parentElement).toBe(waiting.parentElement)
  })

  test('a stale snapshot shows dashes; no limit shows the count alone', async () => {
    const c = orgCapacity({ running: null, waiting: null })
    serve(c)
    renderTab(false)
    await section()
    expect(screen.getByText('Running now: —.')).toBeInTheDocument()
    expect(screen.getByText('Waiting: —.')).toBeInTheDocument()
  })

  test('an old Fleet: the note, and the fields stay editable', async () => {
    serve(orgCapacity({ enforced: false, supported: false }))
    renderTab(true)
    const s = await section()
    expect(s.getByRole('status')).toHaveTextContent('These limits take effect once this server runs Fleet 0.1.17 or later.')
    for (const field of s.getAllByRole('spinbutton')) expect(field).toBeEnabled()
  })

  test('"Saved. Applying…" until the cloud applies it, read again by itself', async () => {
    let enforced = false
    serve(() => orgCapacity({ enforced }))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderTab(false)
    const s = await section()
    expect(s.getByRole('status')).toHaveTextContent('Saved. Applying…')
    enforced = true
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100)
    })
    await waitFor(() => expect(s.queryByRole('status')).not.toBeInTheDocument())
  })

  test('a server without running limits: no section', async () => {
    serve(orgCapacity())
    const { unmount } = renderTab(true)
    await section()
    unmount()
    server.use(
      http.get('/v1/portal/orgs/org-1/space-quota', () => new HttpResponse(null, { status: 404 })),
      http.get('/v1/portal/orgs/org-1/vm-quota', () => new HttpResponse(null, { status: 404 })),
      http.get('/v1/portal/orgs/org-1/capacity', () => new HttpResponse(null, { status: 404 })),
    )
    renderTab(true)
    await screen.findByRole('heading', { level: 1 })
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Running at once' })).not.toBeInTheDocument())
  })

  test('no comma-joined lists: every sentence with a comma is one the copy wrote', async () => {
    const c = orgCapacity()
    for (const isSuperAdmin of [false, true]) {
      serve({ ...c, own: { ...c.own, own_max_running: 14 }, capped_by: 'server' })
      const { unmount } = renderTab(isSuperAdmin)
      const s = await screen.findByRole('region', { name: 'Running at once' })
      const walker = document.createTreeWalker(s, NodeFilter.SHOW_TEXT)
      const withCommas: string[] = []
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent?.includes(',')) withCommas.push(n.textContent.trim())
      expect(withCommas.filter((t) => !WRITTEN_WITH_COMMAS.has(t))).toEqual([])
      unmount()
    }
  })
})
