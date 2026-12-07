/**
 * Cloud workspaces · keep-awake: which workspaces the organisation holds
 * awake, the operator's own hold and clear, and what a refusal says.
 */
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'

import { renderWithProviders } from '../../../../test/render'
import { server } from '../../../../test/server'
import { LiveNow } from '../../live/LiveNow'
import type { CloudLive, LiveProducer } from '../../live/types'
import { useCloudLive } from '../../live/useCloudLive'
import { WorkspacesTable } from '../../usage/WorkspacesTable'
import { assignPalette } from '../../usage/usageModel'
import { workspaceRows } from '../../usage/workspaceRows'
import { useKeepAwake } from '../useKeepAwake'

const ORG = 'org-1'
const LIST = `/v1/portal/orgs/${ORG}/keep-awake`
const PRODUCER = `/v1/portal/orgs/${ORG}/producers/app/app-1/keep-awake`
const LIVE = `/v1/portal/orgs/${ORG}/cloud-live`
/** Midday, so the date reads the same in every timezone the tests run in. */
const UNTIL = '2026-12-07T12:00:00Z'

/** The window the organisation holds on the app's own workspace. */
const HELD = { kind: 'app' as const, id: 'app-1', name: 'Review bot', keep_awake_until: UNTIL, seconds: 1800 }

/** Serves the windows the organisation holds; one by default. */
function serveWindows(windows: unknown[] = [HELD], maxKeepAwakeS = 14400) {
  server.use(http.get(LIST, () => HttpResponse.json({ workspaces: windows, max_keep_awake_s: maxKeepAwakeS })))
}

function producer(id: string, name: string, kind: LiveProducer['kind'] = 'person'): LiveProducer {
  return { producer_id: id, kind, name, user_id: null, state: 'working', awake_since: null, profile: 'Standard', node_id: 'node-a', cpu_pct: 5, memory_used_mib: 512, memory_ceiling_mib: 4096 }
}

function snapshot(producers: LiveProducer[]): CloudLive {
  return {
    reported_at: new Date().toISOString(),
    stale: false,
    interval_s: 5,
    summary: { awake: producers.length, producers_total: producers.length, memory_used_mib: 512, memory_capacity_mib: null, awake_seconds_today: 60 },
    producers,
  }
}

/** The table with the organisation's windows behind it. */
function Table() {
  const keepAwake = useKeepAwake(ORG)
  const rows = workspaceRows({ live: snapshot([producer('app-1', 'Review bot', 'app')]), history: null, palette: assignPalette([]), nodeId: null, held: keepAwake.windows })
  return <WorkspacesTable rows={rows} figures={[]} hidden={new Set()} highlighted={null} onToggle={() => {}} onHighlight={() => {}} keepAwake={keepAwake} />
}

/** The Now board, with the organisation's windows behind it. */
function Now() {
  return <LiveNow query={useCloudLive(ORG)} keepAwake={useKeepAwake(ORG)} />
}

const table = () => screen.getByRole('table', { name: 'Workspaces now and over the range' })
const rowOf = (name: string) => within(table()).getByRole('button', { name }).closest('tr') as HTMLElement

/** Opens the row's keep-awake menu and returns it. */
async function openMenu(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: `Keep awake for ${name}` }))
  return screen.findByRole('menu')
}

describe('the workspaces table', () => {
  test('a workspace the organisation holds awake says until when', async () => {
    serveWindows()
    renderWithProviders(<Table />)

    await waitFor(() => expect(rowOf('Review bot')).toHaveTextContent(/7 Dec 2026, \d{2}:\d{2}/))
    expect(within(table()).getByRole('columnheader', { name: 'Held awake until' })).toBeInTheDocument()
  })

  test('a workspace nobody holds says nothing', async () => {
    serveWindows([])
    renderWithProviders(<Table />)

    await waitFor(() => expect(within(table()).getByRole('columnheader', { name: 'Held awake until' })).toBeInTheDocument())
    expect(rowOf('Review bot')).toHaveTextContent('—')
  })

  test('a workspace held awake but not reported still gets a row', async () => {
    serveWindows([{ kind: 'space', id: 'space-1', name: 'Review bot space', keep_awake_until: UNTIL, seconds: 1800 }])
    renderWithProviders(<Table />)

    await waitFor(() => expect(rowOf('Review bot space')).toHaveTextContent('held'))
    expect(rowOf('Review bot space')).toHaveTextContent(/7 Dec 2026, \d{2}:\d{2}/)
  })

  test('holding a workspace awake puts the window on the server', async () => {
    serveWindows([])
    let asked: { path: string; body: unknown } | null = null
    server.use(
      http.put(PRODUCER, async ({ request }) => {
        asked = { path: new URL(request.url).pathname, body: await request.json() }
        return HttpResponse.json({ keep_awake_until: UNTIL, seconds: 3600 })
      }),
    )
    renderWithProviders(<Table />)

    await userEvent.click(within(await openMenu('Review bot')).getByRole('menuitem', { name: 'Hold awake for 1 h' }))
    await waitFor(() => expect(asked).not.toBeNull())
    expect(asked).toEqual({ path: `/v1/portal/orgs/${ORG}/producers/app/app-1/keep-awake`, body: { seconds: 3600 } })
  })

  test('clearing the hold lets the workspace idle again', async () => {
    serveWindows()
    let cleared = ''
    server.use(
      http.delete(PRODUCER, ({ request }) => {
        cleared = new URL(request.url).pathname
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(<Table />)

    await userEvent.click(within(await openMenu('Review bot')).getByRole('menuitem', { name: 'Clear the hold' }))
    await waitFor(() => expect(cleared).toBe(`/v1/portal/orgs/${ORG}/producers/app/app-1/keep-awake`))
  })

  test("the server's refusal is shown to the operator", async () => {
    serveWindows([])
    server.use(http.put(PRODUCER, () => HttpResponse.json({ detail: 'A window cannot be longer than four hours.' }, { status: 422 })))
    renderWithProviders(<Table />)

    await userEvent.click(within(await openMenu('Review bot')).getByRole('menuitem', { name: 'Hold awake for 4 h' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('A window cannot be longer than four hours.')
  })
})

describe('the cap', () => {
  test('only the durations that fit the cap are offered', async () => {
    // the cap is an hour: the four hours on offer would be refused
    serveWindows([], 3600)
    renderWithProviders(<Table />)

    const menu = within(await openMenu('Review bot'))
    expect(menu.getByRole('menuitem', { name: 'Hold awake for 1 h' })).toBeTruthy()
    expect(menu.queryByRole('menuitem', { name: 'Hold awake for 4 h' })).toBeNull()
  })
})

describe('the Now board', () => {
  test('a tile says it is held awake, and its detail clears the hold', async () => {
    serveWindows()
    let cleared = ''
    server.use(
      http.delete(PRODUCER, ({ request }) => {
        cleared = new URL(request.url).pathname
        return new HttpResponse(null, { status: 204 })
      }),
    )
    server.use(http.get(LIVE, () => HttpResponse.json(snapshot([producer('app-1', 'Review bot', 'app')]))))
    renderWithProviders(<Now />)

    const tile = await screen.findByRole('button', { name: /^Review bot — working/ })
    await waitFor(() => expect(tile).toHaveAttribute('aria-label', expect.stringContaining('held awake until')))

    await userEvent.click(tile)
    await userEvent.click(await screen.findByRole('button', { name: 'Clear the hold on Review bot' }))
    await waitFor(() => expect(cleared).toBe(`/v1/portal/orgs/${ORG}/producers/app/app-1/keep-awake`))
  })
})
