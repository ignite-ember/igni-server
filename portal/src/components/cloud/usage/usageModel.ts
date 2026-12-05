/** Cloud workspaces · Usage: ranges, the stacked layers each chart draws, and the consumers list. */

import type { CloudUsageHistory, VmUsageSeries } from './types'

export type RangePreset = 'live' | '1h' | '6h' | '24h' | '7d' | 'day'

export interface UsageRange {
  preset: RangePreset
  /** `YYYY-MM-DD`, a local calendar day; only for `day`. */
  day?: string
}

export const RANGE_PRESETS: { value: RangePreset; label: string }[] = [
  { value: 'live', label: 'Live' },
  { value: '1h', label: '1 h' },
  { value: '6h', label: '6 h' },
  { value: '24h', label: '24 h' },
  { value: '7d', label: '7 days' },
  { value: 'day', label: 'A day' },
]

const HOUR = 3_600_000
/** How far back the Live range reaches: the window its polled samples scroll through. */
export const LIVE_WINDOW_MS = 15 * 60_000
/** The step the Live range's seed is read at: the history's finest. */
export const LIVE_SEED_STEP_S = 60
const SPANS: Record<Exclude<RangePreset, 'day'>, number> = { live: LIVE_WINDOW_MS, '1h': HOUR, '6h': 6 * HOUR, '24h': 24 * HOUR, '7d': 7 * 24 * HOUR }

/** The local date `YYYY-MM-DD` of `d`. */
export function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Whether a range reaches the present, so live samples carry its right edge on to now. */
export function endsNow(range: UsageRange, now: Date): boolean {
  return range.preset !== 'day' || (range.day ?? localDay(now)) === localDay(now)
}

/** The instants a range asks for: a preset ends at the current minute; a day is local midnight to midnight. */
export function rangeBounds(range: UsageRange, now: Date): { from: Date; to: Date } {
  if (range.preset === 'day') {
    const [y, m, d] = (range.day ?? localDay(now)).split('-').map(Number)
    const from = new Date(y, m - 1, d)
    const to = new Date(y, m - 1, d + 1)
    return { from, to: to > now ? new Date(Math.ceil(now.getTime() / 60_000) * 60_000) : to }
  }
  const to = new Date(Math.ceil(now.getTime() / 60_000) * 60_000)
  return { from: new Date(to.getTime() - SPANS[range.preset]), to }
}

/** The categorical slots, in fixed order; the ninth series onward folds into Other. */
export const SLOT_COUNT = 8
export const OTHER_KEY = 'other'

export interface StackLayer {
  key: string
  label: string
  /** A CSS colour: a `var(--usage-series-n)` slot, or the muted Other. */
  color: string
  /** One value per time, aligned to the shared axis. */
  values: number[]
}

export interface Palette {
  /** Series key → colour, for every VM in the answer. */
  colors: Map<string, string>
  /** Series keys folded into Other. */
  folded: Set<string>
}

export function seriesKey(s: VmUsageSeries): string {
  return `${s.kind}:${s.producer_id}`
}

function total(s: VmUsageSeries): number {
  return s.points.reduce((sum, p) => sum + p.memory_mib, 0)
}

/**
 * Colours follow the VM, never its rank in a chart. With more than eight,
 * the seven that used the most memory over the range keep a slot, in the
 * answer's own order (kind, then name), and the rest are Other.
 */
export function assignPalette(vms: VmUsageSeries[]): Palette {
  const colors = new Map<string, string>()
  const folded = new Set<string>()
  const keep = vms.length <= SLOT_COUNT ? new Set(vms.map(seriesKey)) : new Set([...vms].sort((a, b) => total(b) - total(a)).slice(0, SLOT_COUNT - 1).map(seriesKey))
  let slot = 0
  for (const series of vms) {
    const key = seriesKey(series)
    if (keep.has(key)) colors.set(key, `var(--usage-series-${++slot})`)
    else {
      colors.set(key, 'var(--usage-other)')
      folded.add(key)
    }
  }
  return { colors, folded }
}

export type VmFigure = 'cpu_pct' | 'memory_mib'

/** One VM's values on the shared axis: 0 where it was not sampled, or not on `nodeId`. */
export function alignedValues(times: string[], s: VmUsageSeries, figure: VmFigure, nodeId: string | null): number[] {
  const at = new Map<number, number>()
  for (const p of s.points) {
    if (nodeId && p.node_id !== nodeId) continue
    at.set(Date.parse(p.at), p[figure])
  }
  return times.map((t) => at.get(Date.parse(t)) ?? 0)
}

/** The layers of one stacked chart, bottom first: each shown VM, then Other; hidden VMs are left out. */
export function vmLayers(usage: CloudUsageHistory, figure: VmFigure, opts: { nodeId: string | null; hidden: Set<string>; palette: Palette }): StackLayer[] {
  const layers: StackLayer[] = []
  const other = usage.times.map(() => 0)
  let anyOther = false
  for (const series of usage.vms) {
    const key = seriesKey(series)
    if (opts.hidden.has(key)) continue
    const values = alignedValues(usage.times, series, figure, opts.nodeId)
    if (opts.palette.folded.has(key)) {
      values.forEach((v, i) => (other[i] += v))
      anyOther = true
    } else layers.push({ key, label: series.name, color: opts.palette.colors.get(key) ?? 'var(--usage-other)', values })
  }
  if (anyOther && !opts.hidden.has(OTHER_KEY)) layers.push({ key: OTHER_KEY, label: 'Other workspaces', color: 'var(--usage-other)', values: other })
  return layers
}

/** The nodes' memory capacity per time (super admin): the line the memory stack fills up to. */
export function capacityLine(usage: CloudUsageHistory, nodeId: string | null): (number | null)[] | null {
  const nodes = usage.nodes.filter((n) => !nodeId || n.node_id === nodeId)
  if (nodes.length === 0) return null
  const sums = usage.times.map(() => null as number | null)
  for (const n of nodes) {
    const at = new Map(n.points.map((p) => [Date.parse(p.at), p.memory_capacity_mib]))
    usage.times.forEach((t, i) => {
      const c = at.get(Date.parse(t))
      if (c != null) sums[i] = (sums[i] ?? 0) + c
    })
  }
  return sums.some((v) => v != null) ? sums : null
}

/** What the nodes hold beyond this organisation's VMs (super admin): other organisations' VMs and the node's own use. */
export function elsewhereLayer(usage: CloudUsageHistory, nodeId: string | null): StackLayer | null {
  const nodes = usage.nodes.filter((n) => !nodeId || n.node_id === nodeId)
  if (nodes.length === 0) return null
  const used = usage.times.map(() => 0)
  for (const n of nodes) {
    const at = new Map(n.points.map((p) => [Date.parse(p.at), p.memory_used_mib]))
    usage.times.forEach((t, i) => (used[i] += at.get(Date.parse(t)) ?? 0))
  }
  const mine = usage.times.map(() => 0)
  const ids = new Set(nodes.map((n) => n.node_id))
  for (const s of usage.vms) {
    for (const p of s.points) {
      if (!p.node_id || !ids.has(p.node_id)) continue
      const i = usage.times.findIndex((t) => Date.parse(t) === Date.parse(p.at))
      if (i >= 0) mine[i] += p.memory_mib
    }
  }
  const values = used.map((u, i) => Math.max(0, u - mine[i]))
  return values.some((v) => v > 0) ? { key: 'elsewhere', label: 'Rest of the node', color: 'var(--usage-elsewhere)', values } : null
}

/** A band's fill: the highlighted layer in full and the rest faded back; all alike when none is highlighted. */
export function bandOpacity(key: string, highlight: string | null | undefined): number {
  if (!highlight) return 0.85
  return key === highlight ? 0.95 : 0.2
}

export interface StackedBand {
  layer: StackLayer
  y0: number[]
  y1: number[]
}

/** Each layer's band: from the sum of those beneath it to that sum plus its own value. */
export function stack(layers: StackLayer[]): StackedBand[] {
  const base = layers[0]?.values.map(() => 0) ?? []
  return layers.map((layer) => {
    const y0 = [...base]
    const y1 = layer.values.map((v, i) => (base[i] += v))
    return { layer, y0, y1 }
  })
}

export interface Consumer {
  key: string
  name: string
  kind: VmUsageSeries['kind']
  color: string
  /** Averages over the whole range (asleep counts as 0) and the peaks. */
  cpu_pct: number
  cpu_pct_peak: number
  memory_mib: number
  memory_mib_peak: number
}

/** Every VM with its averages and peaks over the range, the largest memory first. */
export function consumers(usage: CloudUsageHistory, palette: Palette, nodeId: string | null): Consumer[] {
  const steps = Math.max(usage.times.length, 1)
  return usage.vms
    .map((series) => {
      const points = series.points.filter((p) => !nodeId || p.node_id === nodeId)
      return {
        key: seriesKey(series),
        name: series.name,
        kind: series.kind,
        color: palette.colors.get(seriesKey(series)) ?? 'var(--usage-other)',
        cpu_pct: points.reduce((sum, p) => sum + p.cpu_pct, 0) / steps,
        cpu_pct_peak: Math.max(0, ...points.map((p) => p.cpu_pct_peak)),
        memory_mib: points.reduce((sum, p) => sum + p.memory_mib, 0) / steps,
        memory_mib_peak: Math.max(0, ...points.map((p) => p.memory_mib_peak)),
      }
    })
    .filter((c) => c.memory_mib_peak > 0 || c.cpu_pct_peak > 0)
    .sort((a, b) => b.memory_mib - a.memory_mib || a.name.localeCompare(b.name))
}

/** Every node a VM was on, or a node series names, sorted. */
export function nodeIds(usage: CloudUsageHistory): string[] {
  const ids = new Set(usage.nodes.map((n) => n.node_id))
  for (const s of usage.vms) for (const p of s.points) if (p.node_id) ids.add(p.node_id)
  return [...ids].sort()
}

/** CPU in vCPUs: 150 % of one vCPU is 1.5. */
export function formatCpu(pct: number): string {
  const v = pct / 100
  return `${v >= 10 ? v.toFixed(0) : v.toFixed(v > 0 && v < 0.1 ? 2 : 1)} vCPU`
}

/** A time label sized to the range: the clock within a day, the date and hour beyond. */
export function formatTick(d: Date, spanMs: number): string {
  if (spanMs <= 26 * HOUR) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function formatMoment(d: Date): string {
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
