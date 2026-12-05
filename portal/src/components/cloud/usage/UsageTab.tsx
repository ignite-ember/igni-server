/**
 * Cloud workspaces · Usage: who is awake now, what each workspace's VM used
 * over the chosen range — stacked on one time axis, memory against the
 * nodes' capacity for a super admin, and CPU — and the Workspaces table,
 * the same figures as text. The Live range is the last fifteen minutes,
 * built from the live view's polls; every other range is read from the
 * history and carried on to now by the same polls.
 */

import { isAxiosError } from 'axios'
import { useMemo, useState } from 'react'

import { useDocumentTitle } from '../../../hooks/useDocumentTitle'
import { Callout } from '../../../ui/Callout'
import { Icon } from '../../../ui/Icon'
import { TextInput } from '../../../ui/inputs'
import { PageEmpty } from '../../../ui/PageEmpty'
import { PageLoading, PageShell, type PageFrame } from '../../../ui/PageShell'
import { Select } from '../../../ui/Select'
import { LiveNow } from '../live/LiveNow'
import { formatMib } from '../live/liveModel'
import type { CloudLive } from '../live/types'
import { useCloudLive } from '../live/useCloudLive'
import { mergeLive } from './liveSeries'
import { StackedAreaChart } from './StackedAreaChart'
import type { CloudUsageHistory } from './types'
import { useCloudUsage } from './useCloudUsage'
import { useLiveSamples } from './useLiveSamples'
import { assignPalette, capacityLine, elsewhereLayer, endsNow, formatCpu, formatMoment, localDay, nodeIds, RANGE_PRESETS, stack, vmLayers, type Palette, type StackLayer, type UsageRange } from './usageModel'
import { WorkspacesTable } from './WorkspacesTable'
import { workspaceRows, type WorkspaceRow } from './workspaceRows'
import './usage.css'

export const THROUGHPUT_NOTE =
  "Not reported yet: Fleet sends each VM's CPU and memory, not its network or disk traffic. When it does, this shows the flow in and out of each workspace as a pipe."

const EMPTY_HINT = 'The history starts once the cloud reports live usage. One point a minute is kept for two days, fifteen-minute points for a month.'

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

/** Every node the history or the live view names, sorted. */
function allNodes(usage: CloudUsageHistory | null, live: CloudLive | undefined): string[] {
  const ids = new Set(usage ? nodeIds(usage) : [])
  for (const p of live?.producers ?? []) if (p.node_id) ids.add(p.node_id)
  for (const n of live?.nodes ?? []) ids.add(n.node_id)
  return [...ids].sort()
}

interface ChartsProps {
  usage: CloudUsageHistory
  node: string | null
  hidden: Set<string>
  highlight: string | null
  palette: Palette
}

function Charts({ usage, node, hidden, highlight, palette }: ChartsProps) {
  const memory = useMemo(() => {
    const layers = vmLayers(usage, 'memory_mib', { nodeId: node, hidden, palette })
    const elsewhere = elsewhereLayer(usage, node)
    return elsewhere ? [...layers, elsewhere] : layers
  }, [usage, node, hidden, palette])
  const cpu = useMemo(() => vmLayers(usage, 'cpu_pct', { nodeId: node, hidden, palette }), [usage, node, hidden, palette])
  const capacity = useMemo(() => capacityLine(usage, node), [usage, node])

  return (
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
          highlight={highlight}
        />
      </section>
      <section className="usage-chart" aria-labelledby="usage-cpu">
        <header className="usage-chart-head">
          <h2 id="usage-cpu">CPU</h2>
          <span className="usage-chart-key">in vCPUs</span>
        </header>
        <StackedAreaChart title="CPU in use, stacked by workspace" summary={summarise(usage.times, cpu, formatCpu)} times={usage.times} layers={cpu} format={formatCpu} highlight={highlight} />
      </section>
      {!usage.figures.includes('network') && (
        <section className="usage-chart" aria-labelledby="usage-throughput">
          <header className="usage-chart-head">
            <h2 id="usage-throughput">Throughput</h2>
          </header>
          <Callout>{THROUGHPUT_NOTE}</Callout>
        </section>
      )}
    </div>
  )
}

export function UsageTab({ frame, orgId, now = () => new Date() }: { frame?: PageFrame; orgId: string; now?: () => Date }) {
  useDocumentTitle(frame?.title ?? 'Usage')
  const [range, setRange] = useState<UsageRange>({ preset: 'live' })
  const [nodeId, setNodeId] = useState<string | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(() => new Set())
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const live = useCloudLive(orgId)
  const samples = useLiveSamples(live.data, live.dataUpdatedAt)
  const history = useCloudUsage(orgId, range)
  const today = localDay(now())
  const isLive = range.preset === 'live'
  const reachesNow = endsNow(range, now())

  const usage = useMemo(() => {
    if (isLive) return mergeLive(history.data, samples, 'live')
    if (!history.data) return null
    return reachesNow ? mergeLive(history.data, samples, 'edge') : history.data
  }, [isLive, reachesNow, history.data, samples])
  const palette = useMemo(() => assignPalette(usage?.vms ?? []), [usage])
  const nodes = allNodes(usage, live.data?.live)
  const node = nodeId && nodes.includes(nodeId) ? nodeId : null
  const rows = useMemo(() => workspaceRows({ live: live.data?.live, history: history.data, palette, nodeId: node }), [live.data, history.data, palette, node])
  const highlightRow = rows.find((r) => r.key === highlighted) ?? null
  const highlight = highlightRow && !hidden.has(highlightRow.key) ? highlightRow.layer : null

  const toggle = (row: WorkspaceRow) =>
    setHidden((cur) => {
      const next = new Set(cur)
      if (next.has(row.key)) next.delete(row.key)
      else next.add(row.key)
      return next
    })
  const choose = (row: WorkspaceRow) => setHighlighted((cur) => (cur === row.key ? null : row.key))

  let charts
  if (usage && usage.times.length > 0 && (usage.vms.length > 0 || usage.nodes.length > 0)) charts = <Charts usage={usage} node={node} hidden={hidden} highlight={highlight} palette={palette} />
  else if (!isLive && history.isError) charts = <Callout tone="attention">{errorText(history.error)}</Callout>
  else if (usage && (!isLive || !live.isPending)) charts = <PageEmpty icon="gauge" title={isLive ? 'Nothing reported in the last fifteen minutes' : 'No usage recorded in this range'} hint={EMPTY_HINT} />
  else charts = <PageLoading />

  return (
    <PageShell title={frame?.title ?? 'Usage'} tabs={frame?.tabs} subtitle="Who is awake now, what each workspace used over time, and how they fill the nodes together.">
      <div className="usage">
        {/* Live whatever range is picked, so it sits above the range and node it does not follow. */}
        <section className="usage-now" aria-labelledby="usage-now">
          <header className="usage-chart-head">
            <h2 id="usage-now">Now</h2>
            <span className="usage-chart-key">Who is awake in the cloud right now. Updates every few seconds.</span>
          </header>
          <LiveNow query={live} />
        </section>
        <div className="usage-tools">
          <div className="segmented usage-ranges" role="group" aria-label="Range">
            {RANGE_PRESETS.map((p) => (
              <button key={p.value} type="button" aria-pressed={range.preset === p.value} onClick={() => setRange(p.value === 'day' ? { preset: 'day', day: range.day ?? today } : { preset: p.value })}>
                {p.label}
                {p.value === 'day' && <Icon name="chevronDown" size={12} />}
              </button>
            ))}
          </div>
          {range.preset === 'day' && (
            <label className="usage-field">
              <span>Day</span>
              <TextInput type="date" aria-label="Day" value={range.day ?? today} max={today} onChange={(e) => e.target.value && setRange({ preset: 'day', day: e.target.value })} />
            </label>
          )}
          {nodes.length > 0 && (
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
          )}
        </div>
        {charts}
        <section className="usage-side" aria-labelledby="usage-workspaces">
          <h2 id="usage-workspaces" className="usage-side-title">
            Workspaces
          </h2>
          {rows.length > 0 ? (
            <WorkspacesTable rows={rows} hidden={hidden} highlighted={highlightRow?.key ?? null} onToggle={toggle} onHighlight={choose} />
          ) : (
            <p className="usage-side-empty">{node ? `No workspace on ${node}.` : 'No workspace yet.'}</p>
          )}
        </section>
      </div>
    </PageShell>
  )
}
