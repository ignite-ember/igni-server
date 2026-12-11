/**
 * Cloud workspaces · Usage: the Now grid, the Live range built from polls,
 * a history range carried on to now, the Workspaces table and its
 * highlight, and what an org admin and a super admin see.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { renderWithProviders } from '../../../../test/render'
import { server } from '../../../../test/server'
import type { CloudLive, LiveDisk, LiveNode, LiveNodePackageCache, LiveProducer } from '../../live/types'
import { appendSample, liveSample, mergeLive, type LiveSample } from '../liveSeries'
import { StackedAreaChart } from '../StackedAreaChart'
import type { CloudUsageHistory, VmUsageSeries } from '../types'
import { DISK_SPACE_NOTE, NO_VOLUME_USE, NODE_DISK_NOTE } from '../DiskSpace'
import { PACKAGE_CACHE_NOTE } from '../PackageCaches'
import { formatBytes, reportsDiskSpace } from '../diskModel'
import { THROUGHPUT_NOTE, UsageTab } from '../UsageTab'
import { alignedValues, assignPalette, bandOpacity, consumers, endsNow, formatRate, rangeBounds, stack, vmLayers } from '../usageModel'
import { workspaceRows } from '../workspaceRows'

const USAGE = '/v1/portal/orgs/org-1/cloud-usage'
const LIVE = '/v1/portal/orgs/org-1/cloud-live'
const T0 = Date.parse('2026-12-04T10:00:00Z')
const TIMES = [0, 1, 2].map((i) => new Date(T0 + i * 300_000).toISOString())
/** When poll `n` (from 0) was reported: after the history's last step. */
const pollAt = (n: number) => new Date(T0 + 900_000 + n * 5_000).toISOString()
const GB = 1024

function vm(id: string, name: string, memory: number[], node = 'node-a'): VmUsageSeries {
  return {
    org_id: 'org-1',
    kind: 'person',
    producer_id: id,
    name,
    points: memory.map((m, i) => ({ at: TIMES[i], cpu_pct: m / 10, cpu_pct_peak: m / 5, memory_mib: m, memory_mib_peak: m + 100, node_id: node })),
  }
}

function history(vms: VmUsageSeries[], nodes: CloudUsageHistory['nodes'] = []): CloudUsageHistory {
  return { start: TIMES[0], end: new Date(T0 + 900_000).toISOString(), step_s: 300, resolution_s: 60, times: TIMES, figures: ['cpu', 'memory'], vms, nodes }
}

/** A VM whose traffic is `rate` bytes a second in, a tenth of it out, and the same read and a half written, each step. */
function trafficVm(id: string, name: string, rate: number): VmUsageSeries {
  const series = vm(id, name, [500, 500, 500])
  return {
    ...series,
    points: series.points.map((p) => ({
      ...p,
      network_in_bytes_per_s: rate,
      network_in_bytes_per_s_peak: rate,
      network_out_bytes_per_s: rate / 10,
      network_out_bytes_per_s_peak: rate / 10,
      disk_read_bytes_per_s: rate,
      disk_read_bytes_per_s_peak: rate,
      disk_write_bytes_per_s: rate / 2,
      disk_write_bytes_per_s_peak: rate / 2,
    })),
  }
}

function trafficHistory(vms: VmUsageSeries[], nodes: CloudUsageHistory['nodes'] = []): CloudUsageHistory {
  return { ...history(vms, nodes), figures: ['cpu', 'memory', 'network', 'disk'] }
}

const NODES: CloudUsageHistory['nodes'] = [
  { node_id: 'node-a', points: TIMES.map((at) => ({ at, vms: 2, memory_used_mib: 5000, memory_used_mib_peak: 5200, memory_capacity_mib: 16384 })) },
]

function producer(id: string, name: string, over: Partial<LiveProducer> = {}): LiveProducer {
  return { producer_id: id, kind: 'person', name, user_id: null, state: 'asleep', awake_since: null, profile: 'Standard', node_id: null, cpu_pct: null, memory_used_mib: null, memory_ceiling_mib: 4096, ...over }
}

/** Poll `n`: Ada works on node-a using (n + 1) GB, Bea is paused there, Cy is asleep on disk. */
function snapshot(n: number, nodes?: LiveNode[]): CloudLive {
  return {
    reported_at: pollAt(n),
    stale: false,
    interval_s: 5,
    summary: { awake: 1, producers_total: 3, memory_used_mib: (n + 1) * GB + 512, memory_capacity_mib: null, awake_seconds_today: 600 },
    producers: [
      producer('a', 'Ada', { state: 'working', awake_since: pollAt(0), node_id: 'node-a', cpu_pct: 150, memory_used_mib: (n + 1) * GB }),
      producer('b', 'Bea', { paused: true, node_id: 'node-a', memory_used_mib: 512 }),
      producer('c', 'Cy'),
    ],
    ...(nodes ? { nodes } : {}),
  }
}

/** Serves the live view, one later report per poll; says how many polls were answered. */
function serveLive(nodes?: LiveNode[]): { polls: () => number } {
  let n = 0
  server.use(http.get(LIVE, () => HttpResponse.json(snapshot(n++, nodes))))
  return { polls: () => n }
}

function serveUsage(answer: () => CloudUsageHistory): URLSearchParams[] {
  const asked: URLSearchParams[] = []
  server.use(
    http.get(USAGE, ({ request }) => {
      asked.push(new URL(request.url).searchParams)
      return HttpResponse.json(answer())
    }),
  )
  return asked
}

const memorySection = () => screen.getByRole('region', { name: 'Memory' })
const cpuSection = () => screen.getByRole('region', { name: 'CPU' })
const layersIn = (el: HTMLElement) => [...el.querySelectorAll('[data-layer]')].map((p) => p.getAttribute('data-layer'))
const highlightIn = (el: HTMLElement) => [...el.querySelectorAll('[data-layer]')].map((p) => `${p.getAttribute('data-layer')}:${p.getAttribute('data-highlighted')}`)
const table = () => screen.getByRole('table', { name: 'Workspaces now and over the range' })
const rowOf = (name: string) => within(table()).getByRole('button', { name }).closest('tr') as HTMLElement
/** A row's cells as read, the no-break spaces that keep each figure whole read as spaces. */
const cells = (name: string) => within(rowOf(name)).getAllByRole('cell').map((c) => c.textContent?.replace(/\u00a0/g, ' '))
const firstCells = () => within(table()).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent)

/** The memory chart's summary for assistive technology; reading it changes nothing, so it is safe inside `waitFor`. */
const memorySummary = () => within(memorySection()).getByRole('img').getAttribute('aria-label') ?? ''

/** What the memory chart's keyboard readout says Ada used, `back` points left of the right edge. It moves the readout: never inside `waitFor`. */
function adaAt(back: number): string | null {
  const chart = within(memorySection()).getByRole('img')
  fireEvent.blur(chart)
  for (let i = 0; i <= back; i++) fireEvent.keyDown(chart, { key: 'ArrowLeft' })
  const tip = within(memorySection()).getByRole('status')
  return within(tip).queryByText('Ada')?.nextSibling?.textContent ?? null
}

async function poll() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5100)
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('UsageTab · Now', () => {
  test('the live grid sits under Now, one tile per workspace, as the Live tab showed it', async () => {
    serveLive()
    serveUsage(() => history([]))
    renderWithProviders(<UsageTab orgId="org-1" />)

    const now = await screen.findByRole('region', { name: 'Now' })
    const grid = await within(now).findByRole('group', { name: 'Workspaces' })
    expect(within(grid).getAllByRole('button').map((b) => b.getAttribute('aria-label')?.split(' — ')[0])).toEqual(['Ada', 'Bea', 'Cy'])
    expect(within(now).getByText('Awake now')).toBeInTheDocument()
  })

  test('Now comes before the range, since it is live whatever range is picked', async () => {
    serveLive()
    serveUsage(() => history([]))
    renderWithProviders(<UsageTab orgId="org-1" />)

    const now = await screen.findByRole('region', { name: 'Now' })
    const ranges = screen.getByRole('group', { name: 'Range' })
    expect(now.compareDocumentPosition(ranges) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('UsageTab · the Live range', () => {
  test('opens on Live, seeded from the last fifteen minutes of one-minute points', async () => {
    serveLive()
    const asked = serveUsage(() => history([vm('a', 'Ada', [100, 200, 300])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })

    expect(screen.getByRole('button', { name: 'Live' })).toHaveAttribute('aria-pressed', 'true')
    const span = (Date.parse(asked[0].get('to') ?? '') - Date.parse(asked[0].get('from') ?? '')) / 60_000
    expect([span, asked[0].get('step')]).toEqual([15, '60'])
  })

  test('each poll adds a point at the right edge, the earlier polls stay behind it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const live = serveLive()
    serveUsage(() => history([vm('a', 'Ada', [100, 200, 300])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })
    await waitFor(() => expect(memorySummary()).toMatch(/highest together 1.5 GB/))
    expect(adaAt(0)).toBe('1.0 GB')

    await poll()
    await waitFor(() => expect(live.polls()).toBe(2))
    await waitFor(() => expect(memorySummary()).toMatch(/highest together 2.5 GB/))
    expect(adaAt(0)).toBe('2.0 GB')
    await poll()
    await waitFor(() => expect(memorySummary()).toMatch(/highest together 3.5 GB/))
    expect(adaAt(0)).toBe('3.0 GB')

    expect([adaAt(1), adaAt(2), adaAt(3)]).toEqual(['2.0 GB', '1.0 GB', '300 MB'])
  })

  test('with no seed the polls alone draw the chart', async () => {
    serveLive()
    server.use(http.get(USAGE, () => HttpResponse.json({ detail: 'no history here' }, { status: 422 })))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })
    expect(adaAt(0)).toBe('1.0 GB')
    expect(screen.queryByText('no history here')).not.toBeInTheDocument()
  })
})

describe('UsageTab · a history range', () => {
  test('choosing a range asks the history for it', async () => {
    serveLive()
    const asked = serveUsage(() => history([vm('a', 'Ada', [1, 2, 3])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })

    await userEvent.click(screen.getByRole('button', { name: '1 h' }))
    await waitFor(() => expect(asked).toHaveLength(2))
    await userEvent.click(screen.getByRole('button', { name: '7 days' }))
    await waitFor(() => expect(asked).toHaveLength(3))

    expect(asked.map((a) => (Date.parse(a.get('to') ?? '') - Date.parse(a.get('from') ?? '')) / 3_600_000)).toEqual([0.25, 1, 168])
    expect(asked.slice(1).map((a) => a.get('step'))).toEqual([null, null])
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('the history fills the chart and the live polls carry its right edge on to now', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    serveLive()
    const asked = serveUsage(() => history([vm('a', 'Ada', [100, 200, 300])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })
    await userEvent.click(screen.getByRole('button', { name: '24 h' }))
    await waitFor(() => expect(asked).toHaveLength(2))
    await screen.findByRole('region', { name: 'Memory' })
    expect([adaAt(3), adaAt(2), adaAt(1), adaAt(0)]).toEqual(['100 MB', '200 MB', '300 MB', '1.0 GB'])

    await poll()
    await waitFor(() => expect(memorySummary()).toMatch(/highest together 2.5 GB/))
    expect([adaAt(0), adaAt(1), adaAt(2)]).toEqual(['2.0 GB', '1.0 GB', '300 MB'])
  })

  test('a past day is the history alone: nothing live is added to it', async () => {
    serveLive()
    serveUsage(() => history([vm('a', 'Ada', [100, 200, 300])]))
    renderWithProviders(<UsageTab orgId="org-1" now={() => new Date(2026, 11, 4, 15)} />)
    await screen.findByRole('region', { name: 'Memory' })

    await userEvent.click(screen.getByRole('button', { name: 'A day' }))
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-02' } })

    await waitFor(() => expect(memorySummary()).toMatch(/highest together 300 MB/))
    expect(adaAt(0)).toBe('300 MB')
  })

  test('a day asks from its local midnight to the next', async () => {
    serveLive()
    const asked = serveUsage(() => history([]))
    renderWithProviders(<UsageTab orgId="org-1" now={() => new Date(2026, 11, 4, 15)} />)
    await screen.findByRole('region', { name: 'Now' })

    await userEvent.click(screen.getByRole('button', { name: 'A day' }))
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-02' } })

    await waitFor(() => expect([asked.at(-1)?.get('from'), asked.at(-1)?.get('to')]).toEqual([new Date(2026, 11, 2).toISOString(), new Date(2026, 11, 3).toISOString()]))
  })

  test('an empty range says so', async () => {
    serveLive()
    serveUsage(() => history([]))
    renderWithProviders(<UsageTab orgId="org-1" now={() => new Date(2026, 11, 4, 15)} />)
    await screen.findByRole('region', { name: 'Now' })
    await userEvent.click(screen.getByRole('button', { name: 'A day' }))
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-02' } })
    expect(await screen.findByText('No usage recorded in this range')).toBeInTheDocument()
  })

  test('a refused range shows the server’s reason', async () => {
    serveLive()
    server.use(http.get(USAGE, () => HttpResponse.json({ detail: 'at most 1440 points: ask for a longer step' }, { status: 422 })))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Now' })
    await userEvent.click(screen.getByRole('button', { name: '6 h' }))
    expect(await screen.findByText('at most 1440 points: ask for a longer step')).toBeInTheDocument()
  })

  test('throughput says it is not reported yet', async () => {
    serveLive()
    serveUsage(() => history([vm('a', 'Ada', [1, 1, 1])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    expect(await screen.findByText(THROUGHPUT_NOTE)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Network' })).not.toBeInTheDocument()
  })
})

describe('UsageTab · the throughput pipes', () => {
  const network = () => screen.getByRole('region', { name: 'Network' })
  const disk = () => screen.getByRole('region', { name: 'Disk' })

  test('once Fleet reports traffic, each workspace flows in above the axis and out below, in network and disk', async () => {
    serveLive()
    serveUsage(() => trafficHistory([trafficVm('a', 'Ada', 3_000_000), trafficVm('z', 'Zoe', 1_000_000)]))
    renderWithProviders(<UsageTab orgId="org-1" />)

    await screen.findByRole('region', { name: 'Network' })
    expect(screen.queryByText(THROUGHPUT_NOTE)).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Throughput' })).not.toBeInTheDocument()
    // the same palette as the memory and CPU charts: each workspace's band on both sides (Bea from the live polls)
    const colours = (el: HTMLElement) => [...el.querySelectorAll('[data-layer]')].map((p) => `${p.getAttribute('data-layer')}=${p.getAttribute('fill')}`)
    const side = ['person:a=var(--usage-series-1)', 'person:z=var(--usage-series-2)', 'person:b=var(--usage-series-3)']
    expect(colours(network())).toEqual([...side, ...side])
    expect(within(network()).getByText(/In above the line, out below/)).toBeInTheDocument()
    expect(within(disk()).getByText(/Read above the line, written below/)).toBeInTheDocument()
    expect(within(network()).getByRole('img').getAttribute('aria-label')).toMatch(/3 series; most in together 4\.0 MB\/s at .+; most out together 400 KB\/s at .+\./)
  })

  test('the readout lists each side under its heading with its total', async () => {
    serveLive()
    serveUsage(() => trafficHistory([trafficVm('a', 'Ada', 3_000_000), trafficVm('z', 'Zoe', 1_000_000)]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    const chart = within(await screen.findByRole('region', { name: 'Network' })).getByRole('img')

    fireEvent.keyDown(chart, { key: 'ArrowRight' })

    const tip = within(network()).getByRole('status')
    const rows = [...tip.querySelectorAll('.usage-tip-row')].map((r) => [...r.querySelectorAll('span')].map((x) => x.textContent).filter(Boolean).join(' '))
    // in the order the bands are drawn, read down from the top: In's top band first, Out's nearest the axis first
    expect(rows).toEqual(['In 4.0 MB/s', 'Zoe 1.0 MB/s', 'Ada 3.0 MB/s', 'Out 400 KB/s', 'Ada 300 KB/s', 'Zoe 100 KB/s'])
  })

  test('hiding or highlighting a workspace in the table does it in the pipes too', async () => {
    serveLive()
    serveUsage(() => trafficHistory([trafficVm('a', 'Ada', 3_000_000), trafficVm('z', 'Zoe', 1_000_000)]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Network' })

    await userEvent.click(within(table()).getByRole('button', { name: 'Zoe' }))
    const side = ['person:a:false', 'person:z:true', 'person:b:false']
    expect(highlightIn(disk())).toEqual([...side, ...side])
    await userEvent.click(within(table()).getByRole('button', { name: 'Show Ada on the charts' }))
    expect(layersIn(network())).toEqual(['person:z', 'person:b', 'person:z', 'person:b'])
  })

  test('the table gives each workspace’s average traffic once it is reported, and only then', async () => {
    serveLive()
    serveUsage(() => trafficHistory([trafficVm('a', 'Ada', 3_000_000), vm('z', 'Zoe', [100, 100, 100])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Network' })

    const headers = within(table()).getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers.slice(-2)).toEqual(['Network avg in · out', 'Disk avg read · write'])
    expect(cells('Ada').slice(-2)).toEqual(['3.0 MB/s · 300 KB/s', '3.0 MB/s · 1.5 MB/s'])
    // a workspace its Fleet reported no traffic for
    expect(cells('Zoe').slice(-2)).toEqual(['—', '—'])
  })

  test('an older Fleet’s table has no traffic columns', async () => {
    serveLive()
    serveUsage(() => history([vm('a', 'Ada', [1, 1, 1])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByText(THROUGHPUT_NOTE)

    expect(within(table()).queryByRole('columnheader', { name: /Network/ })).not.toBeInTheDocument()
  })
})

describe('UsageTab · the Workspaces table', () => {
  test('each row has its state and figures now beside its average and peak over the range', async () => {
    serveLive()
    serveUsage(() => history([vm('a', 'Ada', [900, 900, 900]), vm('b', 'Bea', [300, 0, 0]), vm('z', 'Zoe', [600, 0, 0])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })
    await userEvent.click(screen.getByRole('button', { name: '24 h' }))
    await waitFor(() => expect(within(table()).getAllByRole('row')).toHaveLength(5))

    expect(firstCells()).toEqual(['Ada', 'Zoe', 'Bea', 'Cy'])
    expect(cells('Ada').slice(1)).toEqual(['awake', 'node-a', '1.0 GB', '900 MB · 1000 MB', '1.5 vCPU', '0.9 vCPU · 1.8 vCPU'])
    expect(cells('Bea').slice(1)).toEqual(['paused', 'node-a', '512 MB', '100 MB · 400 MB', '—', '0.1 vCPU · 0.6 vCPU'])
    expect(cells('Cy').slice(1)).toEqual(['asleep', '—', '—', '—', '—', '—'])
    expect(cells('Zoe').slice(1, 3)).toEqual(['gone', 'node-a'])
  })

  test('the dot is the band’s colour, and choosing the row highlights that band in every chart', async () => {
    serveLive()
    serveUsage(() => history([vm('a', 'Ada', [900, 900, 900]), vm('b', 'Bea', [300, 300, 300])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })
    await waitFor(() => expect(layersIn(memorySection())).toEqual(['person:a', 'person:b']))
    const fill = memorySection().querySelector('[data-layer="person:b"]')?.getAttribute('fill')
    expect((within(rowOf('Bea')).getByRole('button', { name: 'Show Bea on the charts' }).firstChild as HTMLElement).style.background).toBe(fill)
    expect(highlightIn(memorySection())).toEqual(['person:a:null', 'person:b:null'])

    await userEvent.click(within(rowOf('Bea')).getAllByRole('cell')[2])

    expect(highlightIn(memorySection())).toEqual(['person:a:false', 'person:b:true'])
    expect(highlightIn(cpuSection())).toEqual(['person:a:false', 'person:b:true'])
    expect(within(table()).getByRole('button', { name: 'Bea' })).toHaveAttribute('aria-pressed', 'true')
    expect(memorySection().querySelector('[data-layer="person:a"]')).toHaveAttribute('fill-opacity', '0.2')

    within(table()).getByRole('button', { name: 'Ada' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(highlightIn(memorySection())).toEqual(['person:a:true', 'person:b:false'])
    await userEvent.keyboard('{Enter}')
    expect(highlightIn(memorySection())).toEqual(['person:a:null', 'person:b:null'])
  })

  test('the dot shows or hides its band in every chart, without highlighting it', async () => {
    serveLive()
    serveUsage(() => history([vm('a', 'Ada', [1, 2, 3]), vm('b', 'Bea', [3, 3, 3])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    const dot = await screen.findByRole('button', { name: 'Show Ada on the charts' })

    await userEvent.click(dot)

    expect(dot).toHaveAttribute('aria-pressed', 'false')
    expect(layersIn(memorySection())).toEqual(['person:b'])
    expect(layersIn(cpuSection())).toEqual(['person:b'])
    expect(within(table()).getByRole('button', { name: 'Ada' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('list', { name: 'Workspaces shown' })).not.toBeInTheDocument()
  })

  test('the node filter keeps only what ran on that node, in the charts and the table', async () => {
    serveLive()
    serveUsage(() => history([vm('a', 'Ada', [1, 1, 1], 'node-a'), vm('b', 'Bea', [2, 2, 2], 'node-b')]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })
    await userEvent.click(screen.getByRole('button', { name: '1 h' }))
    await screen.findByRole('region', { name: 'Memory' })

    await userEvent.click(screen.getByRole('combobox', { name: 'Node' }))
    await userEvent.click(screen.getByRole('option', { name: 'node-b' }))

    await waitFor(() => expect(firstCells()).toEqual(['Bea']))
    expect(adaAt(0)).toBeNull()
  })
})

describe('UsageTab · who sees what', () => {
  test('an organisation’s admin sees no node capacity and nothing of the rest of the node', async () => {
    serveLive()
    serveUsage(() => history([vm('a', 'Ada', [1000, 1000, 1000])]))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })

    expect(screen.queryByText('Node capacity')).not.toBeInTheDocument()
    expect(memorySection().querySelector('[data-line]')).toBeNull()
    expect(layersIn(memorySection())).toEqual(['person:a', 'person:b'])
    expect(screen.queryByRole('switch', { name: 'By node' })).not.toBeInTheDocument()
  })

  test('a super admin sees the nodes’ capacity over the stack, the rest of the node, and the nodes now', async () => {
    serveLive([{ node_id: 'node-a', vms: 2, memory_used_mib: 6000, memory_capacity_mib: 16384 }])
    serveUsage(() => history([vm('a', 'Ada', [1000, 1000, 1000])], NODES))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })

    expect(within(memorySection()).getByText('Node capacity')).toBeInTheDocument()
    expect(memorySection().querySelector('[data-line]')).toHaveAttribute('data-line', 'Node capacity')
    await waitFor(() => expect(layersIn(memorySection())).toEqual(['person:a', 'person:b', 'elsewhere']))
    expect(await screen.findByRole('switch', { name: 'By node' })).toBeInTheDocument()
    // an older Fleet sends no node CPU: the CPU chart has no line and no rest of the node
    expect(cpuSection().querySelector('[data-line]')).toBeNull()
    expect(layersIn(cpuSection())).not.toContain('elsewhere')
  })

  test('a super admin sees the nodes’ CPUs over the CPU stack, topped by the rest of the node', async () => {
    const nodes: CloudUsageHistory['nodes'] = [
      { node_id: 'node-a', points: TIMES.map((at) => ({ at, vms: 2, memory_used_mib: 5000, memory_used_mib_peak: 5200, memory_capacity_mib: 16384, cpu_pct: 400, cpu_pct_peak: 500, cpus: 16 })) },
    ]
    serveLive([{ node_id: 'node-a', vms: 2, memory_used_mib: 6000, memory_capacity_mib: 16384, cpu_pct: 400, cpus: 16 }])
    serveUsage(() => history([vm('a', 'Ada', [1000, 1000, 1000])], nodes))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'CPU' })

    expect(within(cpuSection()).getByText(/Node CPUs/)).toBeInTheDocument()
    expect(cpuSection().querySelector('[data-line]')).toHaveAttribute('data-line', 'Node CPUs')
    await waitFor(() => expect(layersIn(cpuSection())).toContain('elsewhere'))
    const chart = within(cpuSection()).getByRole('img')
    fireEvent.keyDown(chart, { key: 'ArrowRight' })
    const tip = within(cpuSection()).getByRole('status')
    expect(within(tip).getByText('Node CPUs').nextSibling).toHaveTextContent('16 vCPU')
    // the node's 4 vCPUs in use less Ada's 1: the rest of the node is 3
    expect(within(tip).getByText('Rest of the node').nextSibling).toHaveTextContent('3.0 vCPU')
  })
})

const GIB = 1024 ** 3
const VOLUME: LiveDisk = { disk: 'volume', size_bytes: 10 * GIB, used_bytes: 3 * GIB, allocated_bytes: 4 * GIB, shared: false }
const MEMORY_STATE: LiveDisk = { disk: 'memory', size_bytes: 4 * GIB, used_bytes: GIB / 4, allocated_bytes: GIB / 4, shared: false }
const IMAGE: LiveDisk = { disk: 'image', size_bytes: 2 * GIB, used_bytes: 1.5 * GIB, allocated_bytes: 1.5 * GIB, shared: true }
const LAYER: LiveDisk = { disk: 'layer', size_bytes: GIB / 2, used_bytes: GIB / 2, allocated_bytes: GIB / 2, shared: true }

/** Serves one live view whose producers and nodes are `over`'s, Ada working and Bea paused on node-a. */
function serveDisks(over: { ada?: LiveDisk[] | null; bea?: LiveDisk[] | null; nodes?: LiveNode[]; figures?: CloudLive['figures'] }) {
  const body = snapshot(0, over.nodes)
  body.producers = [
    { ...body.producers[0], disks: over.ada },
    { ...body.producers[1], disks: over.bea },
    body.producers[2],
  ]
  body.figures = over.figures ?? ['cpu', 'memory', 'disk_space']
  server.use(http.get(LIVE, () => HttpResponse.json(body)))
  serveUsage(() => history([vm('a', 'Ada', [1000, 1000, 1000])]))
}

const diskSection = () => screen.getByRole('region', { name: 'Disk used' })
const meter = (name: string) => within(diskSection()).getByRole('progressbar', { name })

describe('UsageTab · Disk used', () => {
  test('each workspace on a node shows its own disks used against their size, paused too, and names the shared ones once', async () => {
    serveDisks({ ada: [VOLUME, MEMORY_STATE, IMAGE, LAYER], bea: [{ ...VOLUME, used_bytes: 9 * GIB, allocated_bytes: 9 * GIB }] })
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('progressbar', { name: 'Ada · Workspace volume: 3.0 GB of 10 GB' })

    const list = within(diskSection()).getByRole('list', { name: 'Disk used by workspace' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows.map((r) => within(r).getByText(/^(Ada|Bea)$/).textContent)).toEqual(['Ada', 'Bea'])
    expect(meter('Ada · Workspace volume: 3.0 GB of 10 GB')).toHaveAttribute('aria-valuenow', '30')
    expect(meter('Ada · Memory state: 256 MB of 4.0 GB')).toHaveAttribute('aria-valuenow', '6')
    // the node holds more than the guest uses (freed blocks stay allocated): said beside the bar
    expect(within(rows[0]).getByText('The node holds 4.0 GB for it.')).toBeInTheDocument()
    // shared read-only disks: one plain line, no bar of their own, never added to the workspace
    expect(within(rows[0]).getByText('Shared read-only with other workspaces: image 1.5 GB · packages layer 512 MB')).toBeInTheDocument()
    expect(within(rows[0]).getAllByRole('progressbar')).toHaveLength(2)
    // Bea is paused: her disks are as they were, and a nearly full volume reads as such
    expect(meter('Bea · Workspace volume: 9.0 GB of 10 GB')).toHaveAttribute('aria-valuenow', '90')
    // Cy is asleep on disk: not on a node, not listed
    expect(within(list).queryByText('Cy')).not.toBeInTheDocument()
    expect(screen.queryByText(DISK_SPACE_NOTE)).not.toBeInTheDocument()
  })

  test('a volume whose guest image does not report its use shows what the node holds, and says so', async () => {
    serveDisks({ ada: [{ ...VOLUME, used_bytes: null, size_bytes: 20 * GIB }] })
    renderWithProviders(<UsageTab orgId="org-1" />)

    expect(await screen.findByRole('progressbar', { name: 'Ada · Workspace volume: 4.0 GB held of 20 GB' })).toHaveAttribute('aria-valuenow', '20')
    expect(within(diskSection()).getByText(NO_VOLUME_USE)).toBeInTheDocument()
  })

  test('an older Fleet measures no disks: the section says which Fleet it needs', async () => {
    serveDisks({ figures: ['cpu', 'memory', 'network', 'disk'] })
    renderWithProviders(<UsageTab orgId="org-1" />)

    expect(await screen.findByText(DISK_SPACE_NOTE)).toBeInTheDocument()
    expect(within(diskSection()).queryByRole('progressbar')).not.toBeInTheDocument()
  })

  test('a Fleet that measures disks with no workspace on a node says so instead of the note', async () => {
    serveDisks({ ada: null, bea: null })
    renderWithProviders(<UsageTab orgId="org-1" />)

    expect(await within(await screen.findByRole('region', { name: 'Disk used' })).findByText(/No workspace is on a node now/)).toBeInTheDocument()
    expect(screen.queryByText(DISK_SPACE_NOTE)).not.toBeInTheDocument()
  })

  test('a super admin sees each node’s filesystems, and a node too old to measure them says so', async () => {
    const nodes: LiveNode[] = [
      { node_id: 'node-a', vms: 2, memory_used_mib: 6000, memory_capacity_mib: 16384, disks: [{ disk: 'data', size_bytes: 500 * GIB, used_bytes: 120 * GIB, available_bytes: 300 * GIB }, { disk: 'volumes', size_bytes: 2000 * GIB, used_bytes: 1500 * GIB, available_bytes: 500 * GIB }] },
      { node_id: 'node-old', vms: 0, memory_used_mib: 0, memory_capacity_mib: 16384 },
    ]
    serveDisks({ ada: [VOLUME], nodes })
    renderWithProviders(<UsageTab orgId="org-1" />)

    const byNode = await screen.findByRole('list', { name: 'Disk used by node' })
    expect(within(byNode).getByRole('progressbar', { name: 'node-a · Node data: 120 GB of 500 GB' })).toHaveAttribute('aria-valuenow', '24')
    expect(within(byNode).getByRole('progressbar', { name: 'node-a · Volume storage: 1500 GB of 2000 GB' })).toHaveAttribute('aria-valuenow', '75')
    expect(within(byNode).getByText('300 GB free')).toBeInTheDocument()
    expect(within(byNode).getByText(NODE_DISK_NOTE)).toBeInTheDocument()
  })

  test('an organisation’s admin sees no node disks', async () => {
    serveDisks({ ada: [VOLUME] })
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('progressbar', { name: 'Ada · Workspace volume: 3.0 GB of 10 GB' })

    expect(screen.queryByRole('list', { name: 'Disk used by node' })).not.toBeInTheDocument()
  })

  test('a workspace stopped unexpectedly is listed beside its disks', async () => {
    const sentence = "This workspace's VM was stopped at 21:14 UTC on 6 Dec 2026 because the server it runs on ran out of memory."
    serveDisks({ ada: [VOLUME] })
    server.use(
      http.get('/v1/portal/orgs/org-1/vm-events', () =>
        HttpResponse.json({ events: [{ event_id: 'vmk-1', producer: { kind: 'person', id: 'b' }, at: '2026-12-06T21:14:05Z', reason: 'oom', next_start: 'clean_boot', processes_lost: true, summary: sentence }] }),
      ),
    )
    renderWithProviders(<UsageTab orgId="org-1" />)

    const stopped = await screen.findByRole('region', { name: 'Stopped unexpectedly' })
    expect(within(stopped).getByText('Bea')).toBeInTheDocument()
    expect(within(stopped).getByText(sentence, { exact: false })).toBeInTheDocument()
    expect(meter('Ada · Workspace volume: 3.0 GB of 10 GB')).toHaveAttribute('aria-valuenow', '30')
  })

  test('the disks follow the chosen node', async () => {
    const nodes: LiveNode[] = [
      { node_id: 'node-a', vms: 2, memory_used_mib: 1, memory_capacity_mib: 16384 },
      { node_id: 'node-b', vms: 0, memory_used_mib: 0, memory_capacity_mib: 16384 },
    ]
    serveDisks({ ada: [VOLUME], nodes })
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('progressbar', { name: 'Ada · Workspace volume: 3.0 GB of 10 GB' })

    await userEvent.click(screen.getByRole('combobox', { name: 'Node' }))
    await userEvent.click(screen.getByRole('option', { name: 'node-b' }))

    expect(within(diskSection()).getByText('No workspace is on node-b now.')).toBeInTheDocument()
    expect(within(diskSection()).queryByRole('progressbar', { name: /Ada/ })).not.toBeInTheDocument()
  })
})

const CACHE_ON: LiveNodePackageCache = { configured: true, enabled: true, listening: true, objects: 1200, bytes: 30 * GIB, max_objects: 2000, max_bytes: 100 * GIB, hits: 4800, misses: 200, last_error: null }
const CACHE_OFF: LiveNodePackageCache = { configured: true, enabled: false, listening: false, objects: 0, bytes: 0, max_objects: 0, max_bytes: 0, hits: 0, misses: 0, last_error: null }

const nodeWith = (node_id: string, package_cache: LiveNodePackageCache | null): LiveNode => ({ node_id, vms: 0, memory_used_mib: 0, memory_capacity_mib: 16384, package_cache })

/** Serves one live view with `nodes` and nothing on a node. */
function serveNodes(nodes: LiveNode[]) {
  server.use(http.get(LIVE, () => HttpResponse.json(snapshot(0, nodes))))
  serveUsage(() => history([vm('a', 'Ada', [1000, 1000, 1000])]))
}

const cacheSection = () => screen.getByRole('region', { name: 'Package caches' })
const cacheRows = async () => within(await screen.findByRole('list', { name: 'Package cache by node' })).getAllByRole('listitem')

describe('UsageTab · Package caches', () => {
  test('a super admin sees what each node’s cache holds against its limits, and a node too old to report one says so', async () => {
    serveNodes([
      nodeWith('node-a', CACHE_ON),
      nodeWith('node-b', { ...CACHE_ON, listening: false, last_error: 'the object store refused the token' }),
      { node_id: 'node-old', vms: 0, memory_used_mib: 0, memory_capacity_mib: 16384 },
    ])
    renderWithProviders(<UsageTab orgId="org-1" />)

    const rows = await cacheRows()
    expect(rows.map((r) => within(r).getByText(/^node-/).textContent)).toEqual(['node-a', 'node-b', 'node-old'])
    expect(within(cacheSection()).getByRole('progressbar', { name: 'node-a · package cache: 30 GB of 100 GB' })).toHaveAttribute('aria-valuenow', '30')
    expect(within(rows[0]).getByText('On.')).toBeInTheDocument()
    expect(within(rows[0]).getByText('1,200 of 2,000 files')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Served from the cache 4,800 of 5,000 requests.')).toBeInTheDocument()
    // one that is on but not answering says why
    expect(within(rows[1]).getByText('On, but not answering.')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Last error: the object store refused the token')).toBeInTheDocument()
    expect(within(rows[2]).getByText(PACKAGE_CACHE_NOTE)).toBeInTheDocument()
  })

  test('a cache that is switched off or not set up says so and shows no meter', async () => {
    serveNodes([nodeWith('node-off', CACHE_OFF), nodeWith('node-none', { ...CACHE_OFF, configured: false })])
    renderWithProviders(<UsageTab orgId="org-1" />)

    const rows = await cacheRows()
    expect(within(rows[0]).getByText('Switched off.')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Not set up on this node.')).toBeInTheDocument()
    expect(within(cacheSection()).queryByRole('progressbar')).not.toBeInTheDocument()
  })

  test('an organisation’s admin sees no package caches', async () => {
    serveNodes([])
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByText(DISK_SPACE_NOTE)

    expect(screen.queryByRole('region', { name: 'Package caches' })).not.toBeInTheDocument()
  })

  test('the caches follow the chosen node', async () => {
    serveNodes([nodeWith('node-a', CACHE_ON), nodeWith('node-b', CACHE_OFF)])
    renderWithProviders(<UsageTab orgId="org-1" />)
    await cacheRows()

    await userEvent.click(screen.getByRole('combobox', { name: 'Node' }))
    await userEvent.click(screen.getByRole('option', { name: 'node-b' }))

    expect((await cacheRows()).map((r) => within(r).getByText(/^node-/).textContent)).toEqual(['node-b'])
  })
})

describe('the disk model', () => {
  test('sizes read in the memory figures’ units', () => {
    expect(formatBytes(10 * GIB)).toBe('10 GB')
    expect(formatBytes(1.5 * GIB)).toBe('1.5 GB')
    expect(formatBytes(256 * 1024 * 1024)).toBe('256 MB')
  })

  test('a snapshot reports disk space from its figures, a workspace’s disks or a node’s', () => {
    const base = snapshot(0)
    expect(reportsDiskSpace({ ...base, figures: ['cpu', 'memory'] })).toBe(false)
    expect(reportsDiskSpace({ ...base, figures: ['cpu', 'memory', 'disk_space'] })).toBe(true)
    expect(reportsDiskSpace({ ...base, producers: [{ ...base.producers[0], disks: [VOLUME] }] })).toBe(true)
    expect(reportsDiskSpace({ ...base, nodes: [{ node_id: 'n', vms: 0, memory_used_mib: 0, memory_capacity_mib: null, disks: [] }] })).toBe(true)
  })
})

describe('live samples', () => {
  const sample = (secs: number, memory: number, nodes: LiveNode[] = []): LiveSample =>
    liveSample({ ...snapshot(0, nodes), producers: [producer('a', 'Ada', { state: 'working', cpu_pct: 10, memory_used_mib: memory, node_id: 'node-a' })] }, new Date(T0 + secs * 1000).toISOString())

  test('a poll is one sample; a repeated report adds nothing and old ones fall off', () => {
    let buf = appendSample([], sample(0, 1))
    buf = appendSample(buf, sample(5, 2))
    buf = appendSample(buf, sample(5, 3))
    expect(buf.map((s) => s.vms[0].memory_mib)).toEqual([1, 2])
    buf = appendSample(buf, sample(65, 4), 60_000)
    expect(buf.map((s) => s.vms[0].memory_mib)).toEqual([2, 4])
  })

  test('only VMs reporting a figure are sampled, and a super admin’s nodes with them', () => {
    const s = liveSample(snapshot(0, [{ node_id: 'node-a', vms: 2, memory_used_mib: 9, memory_capacity_mib: 99 }]), pollAt(0))
    expect(s.vms.map((v) => [v.producer_id, v.memory_mib, v.cpu_pct])).toEqual([
      ['a', 1024, 150],
      ['b', 512, 0],
    ])
    // an older Fleet: no node CPU, and no traffic but CPU and memory
    expect(s.nodes).toEqual([{ node_id: 'node-a', vms: 2, memory_used_mib: 9, memory_capacity_mib: 99, cpu_pct: null, cpus: null }])
    expect(s.figures).toEqual(['cpu', 'memory'])
    expect(s.vms[0].network_in_bytes_per_s).toBeNull()
  })

  test('a poll from a Fleet that reports traffic carries it, and the Live range then shows the pipes', () => {
    const live: CloudLive = {
      ...snapshot(0, [{ node_id: 'node-a', vms: 2, memory_used_mib: 9, memory_capacity_mib: 99, cpu_pct: 250, cpus: 8 }]),
      figures: ['cpu', 'memory', 'network', 'disk'],
      producers: [producer('a', 'Ada', { state: 'working', cpu_pct: 10, memory_used_mib: 100, node_id: 'node-a', network_in_bytes_per_s: 2000, network_out_bytes_per_s: 50, disk_read_bytes_per_s: 0, disk_write_bytes_per_s: 7 })],
    }
    const s = liveSample(live, pollAt(0))
    expect(s.vms[0]).toMatchObject({ network_in_bytes_per_s: 2000, network_out_bytes_per_s: 50, disk_read_bytes_per_s: 0, disk_write_bytes_per_s: 7 })
    expect(s.nodes[0]).toMatchObject({ cpu_pct: 250, cpus: 8 })

    const merged = mergeLive(history([vm('a', 'Ada', [1, 1, 1])]), [s], 'edge')
    expect(merged.figures).toEqual(['cpu', 'memory', 'network', 'disk'])
    expect(merged.vms[0].points.at(-1)).toMatchObject({ network_in_bytes_per_s: 2000, network_in_bytes_per_s_peak: 2000, disk_write_bytes_per_s: 7 })
    expect(merged.nodes[0].points.at(-1)).toMatchObject({ cpu_pct: 250, cpus: 8 })
    // a history that has no traffic and no poll that reports any: CPU and memory only
    expect(mergeLive(history([]), [liveSample(snapshot(0), pollAt(0))], 'live').figures).toEqual(['cpu', 'memory'])
  })

  test('Live keeps the seed only before the first sample, and the last fifteen minutes scroll', () => {
    const seed = history([vm('a', 'Ada', [100, 200, 300])])
    const samples = [sample(400, 7), sample(1000, 8), sample(1100, 9)]
    const merged = mergeLive(seed, samples, 'live')
    expect(merged.times.map((t) => (Date.parse(t) - T0) / 1000)).toEqual([300, 400, 1000, 1100])
    expect(alignedValues(merged.times, merged.vms[0], 'memory_mib', null)).toEqual([200, 7, 8, 9])

    const later = mergeLive(seed, [...samples, sample(1800, 10)], 'live')
    expect(later.times.map((t) => (Date.parse(t) - T0) / 1000)).toEqual([1000, 1100, 1800])
    expect(later.vms[0].points.map((p) => p.memory_mib)).toEqual([8, 9, 10])
  })

  test('Live with only a seed draws the seed', () => {
    const merged = mergeLive(history([vm('a', 'Ada', [100, 200, 300])]), [], 'live')
    expect(merged.times).toEqual(TIMES)
  })

  test('a history range keeps every step and adds only samples after its last', () => {
    const merged = mergeLive(history([vm('a', 'Ada', [100, 200, 300])], NODES), [sample(500, 7), sample(700, 8, [{ node_id: 'node-a', vms: 1, memory_used_mib: 50, memory_capacity_mib: 100 }])], 'edge')
    expect(merged.times.map((t) => (Date.parse(t) - T0) / 1000)).toEqual([0, 300, 600, 700])
    expect(merged.vms[0].points.map((p) => p.memory_mib)).toEqual([100, 200, 300, 8])
    expect(merged.nodes[0].points.map((p) => p.memory_capacity_mib)).toEqual([16384, 16384, 16384, 100])
  })

  test('a sample at the last step itself is that step, not a second point', () => {
    const merged = mergeLive(history([vm('a', 'Ada', [100, 200, 300])]), [sample(600, 7)], 'edge')
    expect(merged.times).toEqual(TIMES)
    expect(merged.vms[0].points.map((p) => p.memory_mib)).toEqual([100, 200, 300])
  })

  test('a VM seen only live joins after the history’s own, with its own band', () => {
    const live = liveSample({ ...snapshot(0), producers: [producer('n', 'New', { kind: 'app', state: 'working', cpu_pct: 5, memory_used_mib: 64 })] }, new Date(T0 + 700_000).toISOString())
    const merged = mergeLive(history([vm('a', 'Ada', [1, 2, 3])]), [live], 'edge')
    expect(merged.vms.map((v) => `${v.kind}:${v.producer_id}`)).toEqual(['person:a', 'app:n'])
  })

  test('only a range reaching today is carried on to now', () => {
    const now = new Date(2026, 11, 4, 15)
    expect([endsNow({ preset: 'live' }, now), endsNow({ preset: '7d' }, now), endsNow({ preset: 'day', day: '2026-12-04' }, now), endsNow({ preset: 'day', day: '2026-12-03' }, now)]).toEqual([true, true, true, false])
  })
})

describe('the workspace rows', () => {
  test('a row’s layer is its own band, or Other once folded; one with no band has none', () => {
    const vms = Array.from({ length: 9 }, (_, i) => vm(`v${i}`, `V${i}`, [i * 100 + 1, 0, 0]))
    const palette = assignPalette(vms)
    const rows = workspaceRows({ live: snapshot(0), history: history(vms), palette, nodeId: null })
    const byName = new Map(rows.map((r) => [r.name, r]))
    expect([byName.get('V8')?.layer, byName.get('V0')?.layer, byName.get('Ada')?.layer]).toEqual(['person:v8', 'other', null])
    expect(byName.get('V0')?.color).toBe('var(--usage-other)')
  })

  test('waking up and going to sleep are still awake; asleep is paused while held in memory', () => {
    const live = { ...snapshot(0), producers: [producer('w', 'Wes', { state: 'waking' }), producer('s', 'Sam', { state: 'suspending' }), producer('i', 'Ivy', { state: 'idle' }), producer('p', 'Pia', { paused: true })] }
    const rows = workspaceRows({ live, history: null, palette: assignPalette([]), nodeId: null })
    expect(rows.map((r) => `${r.name}:${r.state}`)).toEqual(['Ivy:awake', 'Pia:paused', 'Sam:awake', 'Wes:awake'])
  })

  test('a node keeps the workspaces on it now or in the range', () => {
    const usage = history([vm('a', 'Ada', [1, 1, 1], 'node-b')])
    const rows = workspaceRows({ live: snapshot(0), history: usage, palette: assignPalette(usage.vms), nodeId: 'node-b' })
    expect(rows.map((r) => r.name)).toEqual(['Ada'])
  })

  test('the highlighted band is full and the rest fade; none highlighted, all alike', () => {
    expect([bandOpacity('a', null), bandOpacity('a', 'a'), bandOpacity('b', 'a')]).toEqual([0.85, 0.95, 0.2])
  })
})

describe('the stacking model', () => {
  test('each band starts where the one beneath ends', () => {
    const bands = stack([
      { key: 'a', label: 'A', color: 'x', values: [1, 2] },
      { key: 'b', label: 'B', color: 'y', values: [3, 4] },
    ])
    expect(bands.map((b) => [b.y0, b.y1])).toEqual([
      [
        [0, 0],
        [1, 2],
      ],
      [
        [1, 2],
        [4, 6],
      ],
    ])
  })

  test('a missing step is 0 and another node’s point is left out', () => {
    const s = { ...vm('a', 'Ada', [5, 6]), points: [...vm('a', 'Ada', [5, 6]).points.slice(0, 1), { ...vm('a', 'Ada', [5, 6]).points[1], node_id: 'node-b' }] }
    expect(alignedValues(TIMES, s, 'memory_mib', null)).toEqual([5, 6, 0])
    expect(alignedValues(TIMES, s, 'memory_mib', 'node-a')).toEqual([5, 0, 0])
  })

  test('past eight, the seven largest keep their colour and the rest fold into Other', () => {
    const vms = Array.from({ length: 10 }, (_, i) => vm(`v${i}`, `V${i}`, [i * 100, i * 100, i * 100]))
    const palette = assignPalette(vms)
    const layers = vmLayers(history(vms), 'memory_mib', { nodeId: null, hidden: new Set(), palette })

    expect(layers.map((l) => l.key)).toEqual(['person:v3', 'person:v4', 'person:v5', 'person:v6', 'person:v7', 'person:v8', 'person:v9', 'other'])
    expect(layers.at(-1)?.values).toEqual([300, 300, 300])
    expect(palette.colors.get('person:v3')).toBe('var(--usage-series-1)')
  })

  test('a colour follows its workspace when another is hidden', () => {
    const vms = [vm('a', 'Ada', [1, 1, 1]), vm('b', 'Bea', [1, 1, 1])]
    const palette = assignPalette(vms)
    const layers = vmLayers(history(vms), 'memory_mib', { nodeId: null, hidden: new Set(['person:a']), palette })
    expect(layers.map((l) => l.color)).toEqual(['var(--usage-series-2)'])
  })

  test('averages are over every step of the range, asleep ones as nothing', () => {
    const usage = history([{ ...vm('a', 'Ada', [900]) }])
    const [ada] = consumers(usage, assignPalette(usage.vms), null)
    expect([ada.memory_mib, ada.memory_mib_peak, ada.cpu_pct, ada.cpu_pct_peak]).toEqual([300, 1000, 30, 180])
  })

  test('a preset ends at the next whole minute; Live reaches fifteen minutes back; a day today ends then too', () => {
    const now = new Date(2026, 11, 4, 15, 30, 20)
    const hour = rangeBounds({ preset: '1h' }, now)
    expect([hour.to.getTime() - hour.from.getTime(), hour.to.getSeconds()]).toEqual([3_600_000, 0])
    const live = rangeBounds({ preset: 'live' }, now)
    expect(live.to.getTime() - live.from.getTime()).toBe(900_000)
    const today = rangeBounds({ preset: 'day', day: '2026-12-04' }, now)
    expect([today.from, today.to]).toEqual([new Date(2026, 11, 4), new Date(2026, 11, 4, 15, 31)])
  })
})

describe('rates', () => {
  test('bytes a second read in the largest unit under a thousand', () => {
    expect([0, 999, 1000, 1500, 12_345, 999_999, 1_500_000, 2e9, 5e12].map(formatRate)).toEqual(['0 B/s', '999 B/s', '1.0 KB/s', '1.5 KB/s', '12 KB/s', '1000 KB/s', '1.5 MB/s', '2.0 GB/s', '5000 GB/s'])
  })

  test('a workspace’s average traffic is over every step, and none when it reported none', () => {
    const usage = trafficHistory([trafficVm('a', 'Ada', 900), vm('z', 'Zoe', [1, 1, 1])])
    usage.vms[0].points = usage.vms[0].points.slice(0, 1)
    const [ada, zoe] = consumers(usage, assignPalette(usage.vms), null).sort((x, y) => x.name.localeCompare(y.name))
    expect([ada.network_in, ada.network_out, ada.disk_write]).toEqual([300, 30, 150])
    expect([zoe.network_in, zoe.disk_read]).toEqual([null, null])
  })
})

describe('StackedAreaChart', () => {
  test('a pipe stacks inflow above the axis and outflow below it, and hover lists both', () => {
    render(
      <StackedAreaChart
        title="Network"
        summary="In and out"
        times={TIMES}
        layers={[{ key: 'in', label: 'Ada in', color: 'red', values: [1, 2, 3] }]}
        below={[{ key: 'out', label: 'Ada out', color: 'blue', values: [3, 2, 1] }]}
        format={(v) => `${v} MB/s`}
      />,
    )
    const chart = screen.getByRole('img', { name: 'Network. In and out' })
    expect(layersIn(chart.parentElement as HTMLElement)).toEqual(['in', 'out'])

    fireEvent.keyDown(chart, { key: 'ArrowRight' })

    const tip = screen.getByRole('status')
    expect(within(tip).getByText('Ada in').nextSibling).toHaveTextContent('1 MB/s')
    expect(within(tip).getByText('Ada out').nextSibling).toHaveTextContent('3 MB/s')
  })
})
