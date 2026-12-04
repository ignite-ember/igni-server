/** Cloud workspaces · Usage over time: stacked series, the range refetching, what an org admin and a super admin see. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'

import { renderWithProviders } from '../../../../test/render'
import { server } from '../../../../test/server'
import { StackedAreaChart } from '../StackedAreaChart'
import type { CloudUsageHistory, VmUsageSeries } from '../types'
import { THROUGHPUT_NOTE, UsageTab } from '../UsageTab'
import { alignedValues, assignPalette, consumers, rangeBounds, stack, vmLayers } from '../usageModel'

const ENDPOINT = '/v1/portal/orgs/org-1/cloud-usage'
const T0 = Date.parse('2026-12-04T10:00:00Z')
const TIMES = [0, 1, 2].map((i) => new Date(T0 + i * 300_000).toISOString())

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

const NODES: CloudUsageHistory['nodes'] = [
  { node_id: 'node-a', points: TIMES.map((at) => ({ at, vms: 2, memory_used_mib: 5000, memory_used_mib_peak: 5200, memory_capacity_mib: 16384 })) },
]

const memorySection = () => screen.getByRole('region', { name: 'Memory' })
const layersIn = (el: HTMLElement) => [...el.querySelectorAll('[data-layer]')].map((p) => p.getAttribute('data-layer'))

describe('UsageTab', () => {
  test('each workspace is one band, stacked in the answer’s order, the largest consumer first in the table', async () => {
    server.use(http.get(ENDPOINT, () => HttpResponse.json(history([vm('a', 'Ada', [1000, 2000, 1500]), vm('b', 'Bea', [3000, 3000, 3000])]))))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })

    expect(layersIn(memorySection())).toEqual(['person:a', 'person:b'])
    const rows = within(screen.getByRole('table', { name: 'Workspaces by memory used' })).getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual(['Bea', 'Ada'])
    expect(within(rows[0]).getAllByRole('cell')[1]).toHaveTextContent('2.9 GB')
    expect(screen.getByRole('img', { name: /Memory in use, stacked by workspace\. 2 series stacked; highest together 4.9 GB/ })).toBeInTheDocument()
  })

  test('a legend button hides its workspace from every chart and says so', async () => {
    server.use(http.get(ENDPOINT, () => HttpResponse.json(history([vm('a', 'Ada', [1, 2, 3]), vm('b', 'Bea', [3, 3, 3])]))))
    renderWithProviders(<UsageTab orgId="org-1" />)
    const ada = await screen.findByRole('button', { name: 'Ada' })

    await userEvent.click(ada)

    expect(ada).toHaveAttribute('aria-pressed', 'false')
    expect(layersIn(memorySection())).toEqual(['person:b'])
    expect(layersIn(screen.getByRole('region', { name: 'CPU' }))).toEqual(['person:b'])
  })

  test('choosing another range asks for that range', async () => {
    const asked: { from: number; to: number }[] = []
    server.use(
      http.get(ENDPOINT, ({ request }) => {
        const params = new URL(request.url).searchParams
        asked.push({ from: Date.parse(params.get('from') ?? ''), to: Date.parse(params.get('to') ?? '') })
        return HttpResponse.json(history([vm('a', 'Ada', [1, 2, 3])]))
      }),
    )
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })

    await userEvent.click(screen.getByRole('button', { name: 'Last hour' }))
    await waitFor(() => expect(asked).toHaveLength(2))
    await userEvent.click(screen.getByRole('button', { name: '7 days' }))
    await waitFor(() => expect(asked).toHaveLength(3))

    expect(asked.map((a) => (a.to - a.from) / 3_600_000)).toEqual([24, 1, 168])
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('a day asks from its local midnight to the next', async () => {
    const asked: string[] = []
    server.use(
      http.get(ENDPOINT, ({ request }) => {
        const params = new URL(request.url).searchParams
        asked.push(`${params.get('from')}/${params.get('to')}`)
        return HttpResponse.json(history([]))
      }),
    )
    renderWithProviders(<UsageTab orgId="org-1" now={() => new Date(2026, 11, 4, 15)} />)
    await screen.findByText('No usage recorded in this range')

    await userEvent.click(screen.getByRole('button', { name: 'A day' }))
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-02' } })

    await waitFor(() => expect(asked.at(-1)).toBe(`${new Date(2026, 11, 2).toISOString()}/${new Date(2026, 11, 3).toISOString()}`))
  })

  test('an organisation’s admin sees no node capacity and nothing of the rest of the node', async () => {
    server.use(http.get(ENDPOINT, () => HttpResponse.json(history([vm('a', 'Ada', [1000, 1000, 1000])]))))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })

    expect(screen.queryByText('Node capacity')).not.toBeInTheDocument()
    expect(memorySection().querySelector('[data-line]')).toBeNull()
    expect(layersIn(memorySection())).toEqual(['person:a'])
  })

  test('a super admin sees the nodes’ capacity over the stack and the rest of the node filling it', async () => {
    server.use(http.get(ENDPOINT, () => HttpResponse.json(history([vm('a', 'Ada', [1000, 1000, 1000])], NODES))))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })

    expect(within(memorySection()).getByText('Node capacity')).toBeInTheDocument()
    expect(memorySection().querySelector('[data-line]')).toHaveAttribute('data-line', 'Node capacity')
    expect(layersIn(memorySection())).toEqual(['person:a', 'elsewhere'])
  })

  test('the node filter keeps only what ran on that node', async () => {
    server.use(http.get(ENDPOINT, () => HttpResponse.json(history([vm('a', 'Ada', [1, 1, 1], 'node-a'), vm('b', 'Bea', [2, 2, 2], 'node-b')]))))
    renderWithProviders(<UsageTab orgId="org-1" />)
    await screen.findByRole('region', { name: 'Memory' })

    await userEvent.click(screen.getByRole('combobox', { name: 'Node' }))
    await userEvent.click(screen.getByRole('option', { name: 'node-b' }))

    const rows = within(screen.getByRole('table', { name: 'Workspaces by memory used' })).getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual(['Bea'])
  })

  test('throughput says it is not reported yet', async () => {
    server.use(http.get(ENDPOINT, () => HttpResponse.json(history([vm('a', 'Ada', [1, 1, 1])]))))
    renderWithProviders(<UsageTab orgId="org-1" />)
    expect(await screen.findByText(THROUGHPUT_NOTE)).toBeInTheDocument()
  })

  test('a refused range shows the server’s reason', async () => {
    server.use(http.get(ENDPOINT, () => HttpResponse.json({ detail: 'at most 1440 points: ask for a longer step' }, { status: 422 })))
    renderWithProviders(<UsageTab orgId="org-1" />)
    expect(await screen.findByText('at most 1440 points: ask for a longer step')).toBeInTheDocument()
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

  test('a preset ends at the next whole minute; a day today ends then too', () => {
    const now = new Date(2026, 11, 4, 15, 30, 20)
    const hour = rangeBounds({ preset: '1h' }, now)
    expect([hour.to.getTime() - hour.from.getTime(), hour.to.getSeconds()]).toEqual([3_600_000, 0])
    const today = rangeBounds({ preset: 'day', day: '2026-12-04' }, now)
    expect([today.from, today.to]).toEqual([new Date(2026, 11, 4), new Date(2026, 11, 4, 15, 31)])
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
