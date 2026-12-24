/** Cloud workspaces · Usage · Now: tiles, stable order, state classes, sample mode, polling while visible. */
import { act, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { HELD_BACK_WHY } from '../HeldBack'
import { renderWithProviders } from '../../../../test/render'
import { server } from '../../../../test/server'
import { LiveNow, SAMPLE_NOTE } from '../LiveNow'
import { nextOrder, placeTip, tileClass } from '../liveModel'
import { sampleCloudLive } from '../sampleData'
import type { CloudLive, LiveProducer } from '../types'
import { useCloudLive } from '../useCloudLive'

const URL = '/v1/portal/orgs/org-1/cloud-live'

/** The Now grid fed by the page's own poll of the live view. */
function Now({ orgId }: { orgId: string }) {
  return <LiveNow query={useCloudLive(orgId)} />
}

function producer(id: string, name: string, kind: LiveProducer['kind'] = 'person', state: LiveProducer['state'] = 'asleep'): LiveProducer {
  return { producer_id: id, kind, name, user_id: null, state, awake_since: null, profile: 'Standard', node_id: null, cpu_pct: null, memory_used_mib: null, memory_ceiling_mib: 4096 }
}

function snapshot(producers: LiveProducer[]): CloudLive {
  return {
    reported_at: new Date().toISOString(),
    stale: false,
    interval_s: 5,
    summary: { awake: producers.filter((p) => p.state !== 'asleep').length, producers_total: producers.length, memory_used_mib: 0, memory_capacity_mib: null, awake_seconds_today: 0 },
    producers,
  }
}

const tileNames = () => within(screen.getByRole('group', { name: 'Workspaces' })).getAllByRole('button').map((b) => b.getAttribute('aria-label')?.split(' — ')[0])

afterEach(() => {
  vi.useRealTimers()
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
})

describe('LiveNow', () => {
  test('one tile per producer, people before apps, by name', async () => {
    server.use(http.get(URL, () => HttpResponse.json(snapshot([producer('a', 'Zed', 'app'), producer('b', 'Bea'), producer('c', 'Al')]))))
    renderWithProviders(<Now orgId="org-1" />)
    await screen.findByRole('group', { name: 'Workspaces' })
    expect(tileNames()).toEqual(['Al', 'Bea', 'Zed'])
    expect(screen.queryByText(SAMPLE_NOTE)).not.toBeInTheDocument()
  })

  test('a 404 shows the labelled sample data', async () => {
    server.use(http.get(URL, () => new HttpResponse(null, { status: 404 })))
    renderWithProviders(<Now orgId="org-1" />)
    expect(await screen.findByText(SAMPLE_NOTE)).toBeInTheDocument()
    const tiles = within(screen.getByRole('group', { name: 'Workspaces' })).getAllByRole('button')
    expect(tiles).toHaveLength(sampleCloudLive().producers.length)
    expect(tiles.some((t) => t.getAttribute('aria-label')?.startsWith('Maria Lopez — working, awake 12 min'))).toBe(true)
  })

  test('each state maps to its class and the tile carries it', async () => {
    expect(tileClass('working')).toBe('live-tile live-tile--working')
    expect(tileClass('asleep')).toBe('live-tile live-tile--asleep')
    server.use(http.get(URL, () => HttpResponse.json(snapshot([producer('a', 'Ann', 'person', 'working'), producer('b', 'Bot', 'app', 'waking')]))))
    renderWithProviders(<Now orgId="org-1" />)
    await screen.findByRole('group', { name: 'Workspaces' })
    const [ann, bot] = within(screen.getByRole('group', { name: 'Workspaces' })).getAllByRole('button')
    expect(ann).toHaveClass('live-tile--working', 'live-tile--person')
    expect(bot).toHaveClass('live-tile--waking', 'live-tile--app')
  })

  test('a paused workspace is shown asleep, dimmed, and said to be paused in memory', async () => {
    const paused = { ...producer('a', 'Ann'), paused: true, node_id: 'n1' }
    server.use(http.get(URL, () => HttpResponse.json(snapshot([paused, producer('b', 'Bea', 'person', 'idle')]))))
    renderWithProviders(<Now orgId="org-1" />)
    await screen.findByRole('group', { name: 'Workspaces' })
    const [ann] = within(screen.getByRole('group', { name: 'Workspaces' })).getAllByRole('button')
    expect(ann).toHaveClass('live-tile--asleep')
    expect(ann).toHaveAttribute('aria-label', 'Ann — asleep, paused in memory')
    expect(screen.getByText(/awake means running/)).toBeInTheDocument()
  })
})

describe('stable order', () => {
  test('updates never re-sort; new producers join at the end', () => {
    const first = nextOrder([], [producer('b', 'Bea'), producer('a', 'Al')])
    expect(first).toEqual(['a', 'b'])
    const next = nextOrder(first, [producer('b', 'Aaron', 'person', 'working'), producer('a', 'Al'), producer('c', 'Aa')])
    expect(next).toEqual(['a', 'b', 'c'])
    expect(nextOrder(next, [producer('c', 'Aa'), producer('a', 'Al')])).toEqual(['a', 'c'])
  })

  test('the rendered grid keeps its order across a poll', async () => {
    let n = 0
    server.use(
      http.get(URL, () => {
        n += 1
        return HttpResponse.json(snapshot(n === 1 ? [producer('a', 'Al'), producer('b', 'Bea')] : [producer('b', 'Aaron', 'person', 'working'), producer('a', 'Al')]))
      }),
    )
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderWithProviders(<Now orgId="org-1" />)
    await screen.findByRole('group', { name: 'Workspaces' })
    expect(tileNames()).toEqual(['Al', 'Bea'])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100)
    })
    await waitFor(() => expect(tileNames()).toEqual(['Al', 'Aaron']))
  })
})

describe('polling', () => {
  test('polls every 5 s while visible and pauses while hidden', async () => {
    let calls = 0
    server.use(
      http.get(URL, () => {
        calls += 1
        return HttpResponse.json(snapshot([producer('a', 'Al')]))
      }),
    )
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderWithProviders(<Now orgId="org-1" />)
    await screen.findByRole('group', { name: 'Workspaces' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100)
    })
    await waitFor(() => expect(calls).toBe(2))
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const before = calls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16000)
    })
    expect(calls).toBe(before)
  })
})

describe('hover card placement', () => {
  const rect = (left: number, top: number, w: number, h: number) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h, x: left, y: top, toJSON: () => ({}) }) as DOMRect
  const panel = rect(100, 300, 800, 400)

  test('opens below the tile when there is room', () => {
    expect(placeTip(rect(400, 320, 52, 52), panel, 1000)).toEqual({ above: false, shift: 0 })
  })

  test('flips above only without room below', () => {
    expect(placeTip(rect(400, 640, 52, 52), panel, 760).above).toBe(true)
  })

  test('stays inside the panel horizontally', () => {
    expect(placeTip(rect(100, 320, 52, 52), panel, 1000).shift).toBe(94)
    expect(placeTip(rect(848, 320, 52, 52), panel, 1000).shift).toBe(-94)
  })
})

describe('a workspace stopped unexpectedly', () => {
  const sentence = "This workspace's VM was stopped at 21:14 UTC on 6 Dec 2026 because the server it runs on ran out of memory. It starts again from a clean boot: files saved in the workspace were kept, running processes were not."
  const killed = [
    { event_id: 'vmk-1', producer: { kind: 'person' as const, id: 'b' }, at: '2026-12-06T21:14:05Z', reason: 'oom' as const, next_start: 'clean_boot' as const, processes_lost: true, summary: sentence },
  ]

  test('its sentence shows under its card when selected, and in the list by name', async () => {
    server.use(http.get(URL, () => HttpResponse.json(snapshot([producer('a', 'Al'), producer('b', 'Bea')]))))
    function WithKilled() {
      return <LiveNow query={useCloudLive('org-1')} killed={killed} />
    }
    renderWithProviders(<WithKilled />)
    const list = await screen.findByRole('region', { name: 'Stopped unexpectedly' })
    expect(within(list).getByText('Bea')).toBeInTheDocument()
    expect(within(list).getByText(sentence, { exact: false })).toBeInTheDocument()
    // another workspace selected: no sentence under its card
    const tiles = within(screen.getByRole('group', { name: 'Workspaces' })).getAllByRole('button')
    act(() => tiles.find((t) => t.getAttribute('aria-label')?.startsWith('Al'))!.click())
    const al = await screen.findByRole('region', { name: 'Al details' })
    expect(within(al).queryByText(sentence)).not.toBeInTheDocument()
    act(() => tiles.find((t) => t.getAttribute('aria-label')?.startsWith('Bea'))!.click())
    const bea = await screen.findByRole('region', { name: 'Bea details' })
    expect(within(bea).getByText(sentence)).toBeInTheDocument()
  })

  test('a scheduled start held back has its own list and is never a stop', async () => {
    const wakes = [{ event_id: 'vmw-1', producer: { kind: 'person' as const, id: 'b' }, at: '2026-12-20T07:00:00Z', summary: 'A scheduled start was held back.' }]
    server.use(http.get(URL, () => HttpResponse.json(snapshot([producer('a', 'Al'), producer('b', 'Bea')]))))
    function WithHeld() {
      return <LiveNow query={useCloudLive('org-1')} killed={[]} refusedWakes={wakes} />
    }
    renderWithProviders(<WithHeld />)
    const list = await screen.findByRole('region', { name: 'Scheduled starts held back' })
    expect(within(list).getByText('Bea')).toBeInTheDocument()
    expect(within(list).getByText(HELD_BACK_WHY)).toBeInTheDocument()
    expect(within(list).getByText(/^due .*20/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Stopped unexpectedly' })).not.toBeInTheDocument()
  })

  test('nothing lost: no list at all', async () => {
    server.use(http.get(URL, () => HttpResponse.json(snapshot([producer('a', 'Al')]))))
    function WithNone() {
      return <LiveNow query={useCloudLive('org-1')} killed={[]} />
    }
    renderWithProviders(<WithNone />)
    await screen.findByRole('group', { name: 'Workspaces' })
    expect(screen.queryByRole('region', { name: 'Stopped unexpectedly' })).not.toBeInTheDocument()
  })
})
