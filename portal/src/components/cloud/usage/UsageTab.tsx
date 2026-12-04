/**
 * Cloud workspaces · Usage over time: what each workspace's VM used, stacked
 * on one time axis, so the top edge is what they used together — memory
 * against the nodes' capacity for a super admin, and CPU. The consumers
 * table beside is the same figures as text.
 */

import { isAxiosError } from 'axios'
import { useMemo, useState } from 'react'

import { useDocumentTitle } from '../../../hooks/useDocumentTitle'
import { Callout } from '../../../ui/Callout'
import { TextInput } from '../../../ui/inputs'
import { PageEmpty } from '../../../ui/PageEmpty'
import { PageLoading, PageShell, type PageFrame } from '../../../ui/PageShell'
import { Select } from '../../../ui/Select'
import { Table, type Column } from '../../../ui/Table'
import { formatMib } from '../live/liveModel'
import { StackedAreaChart } from './StackedAreaChart'
import type { CloudUsageHistory } from './types'
import { useCloudUsage } from './useCloudUsage'
import {
  assignPalette,
  capacityLine,
  consumers,
  elsewhereLayer,
  formatCpu,
  formatMoment,
  localDay,
  nodeIds,
  OTHER_KEY,
  RANGE_PRESETS,
  seriesKey,
  stack,
  vmLayers,
  type Consumer,
  type StackLayer,
  type UsageRange,
} from './usageModel'
import './usage.css'

export const THROUGHPUT_NOTE =
  "Not reported yet: Fleet sends each VM's CPU and memory, not its network or disk traffic. When it does, this shows the flow in and out of each workspace as a pipe."

/** One sentence for assistive technology: how many layers, and the highest total and when. */
function summarise(times: string[], layers: StackLayer[], format: (v: number) => string): string {
  const totals = stack(layers).at(-1)?.y1 ?? []
  if (totals.length === 0 || layers.length === 0) return 'Nothing recorded.'
  let peak = 0
  totals.forEach((v, i) => {
    if (v > totals[peak]) peak = i
  })
  return `${layers.length} series stacked; highest together ${format(totals[peak])} at ${formatMoment(new Date(times[peak]))}.`
}

function errorText(error: unknown): string {
  if (isAxiosError(error) && typeof error.response?.data?.detail === 'string') return error.response.data.detail
  return 'Could not read the usage history.'
}

function Legend({ usage, palette, hidden, onToggle }: { usage: CloudUsageHistory; palette: ReturnType<typeof assignPalette>; hidden: Set<string>; onToggle: (key: string) => void }) {
  const entries = usage.vms.filter((series) => !palette.folded.has(seriesKey(series))).map((series) => ({ key: seriesKey(series), label: series.name, color: palette.colors.get(seriesKey(series)) ?? '' }))
  if (palette.folded.size > 0) entries.push({ key: OTHER_KEY, label: `Other workspaces (${palette.folded.size})`, color: 'var(--usage-other)' })
  return (
    <ul className="usage-legend" aria-label="Workspaces shown">
      {entries.map((e) => (
        <li key={e.key}>
          <button type="button" className="usage-legend-item" aria-pressed={!hidden.has(e.key)} onClick={() => onToggle(e.key)}>
            <span className="usage-swatch" style={{ background: e.color }} aria-hidden="true" />
            {e.label}
          </button>
        </li>
      ))}
    </ul>
  )
}

const CONSUMER_COLUMNS: Column<Consumer>[] = [
  {
    key: 'name',
    header: 'Workspace',
    width: '34%',
    render: (c) => (
      <span className="usage-consumer">
        <span className="usage-swatch" style={{ background: c.color }} aria-hidden="true" />
        {c.name}
      </span>
    ),
  },
  { key: 'memory', header: 'Memory, avg', render: (c) => formatMib(c.memory_mib) },
  { key: 'memory-peak', header: 'peak', render: (c) => formatMib(c.memory_mib_peak) },
  { key: 'cpu', header: 'CPU, avg', render: (c) => formatCpu(c.cpu_pct) },
  { key: 'cpu-peak', header: 'peak', render: (c) => formatCpu(c.cpu_pct_peak) },
]

function UsageBody({ usage }: { usage: CloudUsageHistory }) {
  const [nodeId, setNodeId] = useState<string | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(() => new Set())
  const palette = useMemo(() => assignPalette(usage.vms), [usage.vms])
  const nodes = useMemo(() => nodeIds(usage), [usage])
  const node = nodeId && nodes.includes(nodeId) ? nodeId : null
  const memory = useMemo(() => {
    const layers = vmLayers(usage, 'memory_mib', { nodeId: node, hidden, palette })
    const elsewhere = elsewhereLayer(usage, node)
    return elsewhere ? [...layers, elsewhere] : layers
  }, [usage, node, hidden, palette])
  const cpu = useMemo(() => vmLayers(usage, 'cpu_pct', { nodeId: node, hidden, palette }), [usage, node, hidden, palette])
  const capacity = useMemo(() => capacityLine(usage, node), [usage, node])
  const top = useMemo(() => consumers(usage, palette, node), [usage, palette, node])

  if (usage.vms.length === 0 && usage.nodes.length === 0) {
    return (
      <PageEmpty
        icon="gauge"
        title="No usage recorded in this range"
        hint="The history starts once the cloud reports live usage. One point a minute is kept for two days, fifteen-minute points for a month."
      />
    )
  }

  const toggle = (key: string) =>
    setHidden((cur) => {
      const next = new Set(cur)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  return (
    <>
      {nodes.length > 0 && (
        <div className="usage-tools">
          <label className="usage-field">
            <span>Node</span>
            <Select aria-label="Node" value={node ?? ''} onChange={(e) => setNodeId(e.target.value || null)}>
              <option value="">All nodes</option>
              {nodes.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </label>
        </div>
      )}
      <Legend usage={usage} palette={palette} hidden={hidden} onToggle={toggle} />
      <div className="usage-layout">
        <div className="usage-charts">
          <section className="usage-chart" aria-labelledby="usage-memory">
            <header className="usage-chart-head">
              <h2 id="usage-memory">Memory</h2>
              {capacity && (
                <span className="usage-chart-key">
                  <span className="usage-tip-line" aria-hidden="true" /> Node capacity
                </span>
              )}
            </header>
            <StackedAreaChart
              title="Memory in use, stacked by workspace"
              summary={summarise(usage.times, memory, formatMib)}
              times={usage.times}
              layers={memory}
              line={capacity ? { label: 'Node capacity', values: capacity } : null}
              format={formatMib}
            />
          </section>
          <section className="usage-chart" aria-labelledby="usage-cpu">
            <header className="usage-chart-head">
              <h2 id="usage-cpu">CPU</h2>
              <span className="usage-chart-key">in vCPUs</span>
            </header>
            <StackedAreaChart title="CPU in use, stacked by workspace" summary={summarise(usage.times, cpu, formatCpu)} times={usage.times} layers={cpu} format={formatCpu} />
          </section>
        </div>
        <aside className="usage-side" aria-labelledby="usage-top">
          <h2 id="usage-top" className="usage-side-title">
            Top consumers
          </h2>
          {top.length > 0 ? <Table columns={CONSUMER_COLUMNS} rows={top} rowKey={(c) => c.key} label="Workspaces by memory used" /> : <p className="usage-side-empty">No workspace was awake{node ? ` on ${node}` : ''}.</p>}
        </aside>
        {!usage.figures.includes('network') && (
          <section className="usage-chart" aria-labelledby="usage-throughput">
            <header className="usage-chart-head">
              <h2 id="usage-throughput">Throughput</h2>
            </header>
            <Callout>{THROUGHPUT_NOTE}</Callout>
          </section>
        )}
      </div>
    </>
  )
}

export function UsageTab({ frame, orgId, now = () => new Date() }: { frame?: PageFrame; orgId: string; now?: () => Date }) {
  useDocumentTitle(frame?.title ?? 'Usage over time')
  const [range, setRange] = useState<UsageRange>({ preset: '24h' })
  const q = useCloudUsage(orgId, range)
  const today = localDay(now())

  let body
  if (q.data) body = <UsageBody usage={q.data} />
  else if (q.isError) body = <Callout tone="attention">{errorText(q.error)}</Callout>
  else body = <PageLoading />

  return (
    <PageShell title={frame?.title ?? 'Usage over time'} tabs={frame?.tabs} subtitle="What each workspace used over time, and how they fill the nodes together.">
      <div className="usage">
        <div className="usage-tools">
          <div className="segmented" role="group" aria-label="Range">
            {RANGE_PRESETS.map((p) => (
              <button key={p.value} type="button" aria-pressed={range.preset === p.value} onClick={() => setRange(p.value === 'day' ? { preset: 'day', day: range.day ?? today } : { preset: p.value })}>
                {p.label}
              </button>
            ))}
          </div>
          {range.preset === 'day' && (
            <label className="usage-field">
              <span>Day</span>
              <TextInput type="date" aria-label="Day" value={range.day ?? today} max={today} onChange={(e) => e.target.value && setRange({ preset: 'day', day: e.target.value })} />
            </label>
          )}
        </div>
        {body}
      </div>
    </PageShell>
  )
}
