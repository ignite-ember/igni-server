/**
 * Live samples on the usage charts: each poll of the live view becomes one
 * point, kept in a short rolling buffer, and merged with the history so the
 * Live range scrolls through its last fifteen minutes and every other range
 * carries its right edge on to now.
 */

import type { CloudLive, LiveKind } from '../live/types'
import type { CloudUsageHistory, NodeUsagePoint, NodeUsageSeries, UsageFigure, VmUsagePoint, VmUsageSeries } from './types'
import { LIVE_WINDOW_MS } from './usageModel'

/** How long polled samples are kept: past the longest step a preset reads (30 min, for 7 days). */
export const SAMPLE_KEEP_MS = 35 * 60_000

export interface LiveVmSample {
  kind: LiveKind
  producer_id: string
  name: string
  cpu_pct: number
  memory_mib: number
  node_id: string | null
  /** Bytes a second; null when the cloud did not report them. */
  network_in_bytes_per_s: number | null
  network_out_bytes_per_s: number | null
  disk_read_bytes_per_s: number | null
  disk_write_bytes_per_s: number | null
}

export interface LiveNodeSample {
  node_id: string
  vms: number
  memory_used_mib: number
  memory_capacity_mib: number | null
  cpu_pct: number | null
  cpus: number | null
}

/** One poll of the live view, as a point in time. */
export interface LiveSample {
  /** ISO 8601, when the cloud reported it. */
  at: string
  /** What the poll reported: network and disk only from a Fleet that sends them. */
  figures: UsageFigure[]
  vms: LiveVmSample[]
  nodes: LiveNodeSample[]
}

/** The sample a live read stands for at `at`: every VM that reports a figure, and the nodes a super admin sees. */
export function liveSample(live: CloudLive, at: string): LiveSample {
  return {
    at: new Date(at).toISOString(),
    figures: live.figures ?? ['cpu', 'memory'],
    vms: live.producers
      .filter((p) => p.cpu_pct !== null || p.memory_used_mib !== null)
      .map((p) => ({
        kind: p.kind,
        producer_id: p.producer_id,
        name: p.name,
        cpu_pct: p.cpu_pct ?? 0,
        memory_mib: p.memory_used_mib ?? 0,
        node_id: p.node_id,
        network_in_bytes_per_s: p.network_in_bytes_per_s ?? null,
        network_out_bytes_per_s: p.network_out_bytes_per_s ?? null,
        disk_read_bytes_per_s: p.disk_read_bytes_per_s ?? null,
        disk_write_bytes_per_s: p.disk_write_bytes_per_s ?? null,
      })),
    nodes: (live.nodes ?? []).map((n) => ({ node_id: n.node_id, vms: n.vms, memory_used_mib: n.memory_used_mib, memory_capacity_mib: n.memory_capacity_mib, cpu_pct: n.cpu_pct ?? null, cpus: n.cpus ?? null })),
  }
}

/** The buffer with `sample` added: a sample no newer than the last is a repeat (a stale report) and dropped; ones older than `keepMs` before it fall off. */
export function appendSample(samples: readonly LiveSample[], sample: LiveSample, keepMs: number = SAMPLE_KEEP_MS): LiveSample[] {
  const at = Date.parse(sample.at)
  const last = samples.at(-1)
  if (last && Date.parse(last.at) >= at) return [...samples]
  return [...samples.filter((s) => Date.parse(s.at) >= at - keepMs), sample]
}

export type MergeMode = 'live' | 'edge'

function vmPoint(at: string, v: LiveVmSample): VmUsagePoint {
  return {
    at,
    cpu_pct: v.cpu_pct,
    cpu_pct_peak: v.cpu_pct,
    memory_mib: v.memory_mib,
    memory_mib_peak: v.memory_mib,
    node_id: v.node_id,
    network_in_bytes_per_s: v.network_in_bytes_per_s,
    network_in_bytes_per_s_peak: v.network_in_bytes_per_s,
    network_out_bytes_per_s: v.network_out_bytes_per_s,
    network_out_bytes_per_s_peak: v.network_out_bytes_per_s,
    disk_read_bytes_per_s: v.disk_read_bytes_per_s,
    disk_read_bytes_per_s_peak: v.disk_read_bytes_per_s,
    disk_write_bytes_per_s: v.disk_write_bytes_per_s,
    disk_write_bytes_per_s_peak: v.disk_write_bytes_per_s,
  }
}

function nodePoint(at: string, n: LiveNodeSample): NodeUsagePoint {
  return { at, vms: n.vms, memory_used_mib: n.memory_used_mib, memory_used_mib_peak: n.memory_used_mib, memory_capacity_mib: n.memory_capacity_mib, cpu_pct: n.cpu_pct, cpu_pct_peak: n.cpu_pct, cpus: n.cpus }
}

const FIGURE_ORDER: UsageFigure[] = ['cpu', 'memory', 'network', 'disk']

/** Every figure the history or a sample reports, in the history's order. */
function unionFigures(base: UsageFigure[], samples: readonly LiveSample[]): UsageFigure[] {
  const all = new Set([...base, ...samples.flatMap((s) => s.figures)])
  return FIGURE_ORDER.filter((f) => all.has(f))
}

const EMPTY: CloudUsageHistory = { start: '', end: '', step_s: 60, resolution_s: 60, times: [], figures: ['cpu', 'memory'], vms: [], nodes: [] }

/**
 * The history with the live samples merged in, on one time axis.
 *
 * `edge` (a range read from the history): every history step stays, and the
 * samples newer than its last step are added after it — the right edge
 * keeps reaching now between the minutely refetches.
 *
 * `live` (the Live range): the samples are the chart; history steps are kept
 * only before the first sample, as the seed, and everything older than
 * fifteen minutes before the newest moment falls off the left edge.
 */
export function mergeLive(history: CloudUsageHistory | null | undefined, samples: readonly LiveSample[], mode: MergeMode): CloudUsageHistory {
  const base = history ?? EMPTY
  const lastStep = base.times.length > 0 ? Date.parse(base.times[base.times.length - 1]) : -Infinity
  const firstSample = samples.length > 0 ? Date.parse(samples[0].at) : Infinity
  const keepStep = mode === 'live' ? (t: number) => t < firstSample : () => true
  const added = mode === 'live' ? [...samples] : samples.filter((s) => Date.parse(s.at) > lastStep)
  const kept = base.times.filter((t) => keepStep(Date.parse(t)))
  const newest = Math.max(lastStep, ...samples.map((s) => Date.parse(s.at)))
  const since = mode === 'live' ? newest - LIVE_WINDOW_MS : -Infinity
  const inWindow = (at: string) => Date.parse(at) >= since
  const times = [...kept, ...added.map((s) => s.at)].filter(inWindow)
  const keepPoint = (at: string) => keepStep(Date.parse(at)) && inWindow(at)

  const vms = new Map<string, VmUsageSeries>()
  for (const series of base.vms) vms.set(`${series.kind}:${series.producer_id}`, { ...series, points: series.points.filter((p) => keepPoint(p.at)) })
  const nodes = new Map<string, NodeUsageSeries>()
  for (const series of base.nodes) nodes.set(series.node_id, { ...series, points: series.points.filter((p) => keepPoint(p.at)) })

  for (const sample of added) {
    if (!inWindow(sample.at)) continue
    for (const v of sample.vms) {
      const key = `${v.kind}:${v.producer_id}`
      const series = vms.get(key) ?? { org_id: base.vms[0]?.org_id ?? '', kind: v.kind, producer_id: v.producer_id, name: v.name, points: [] }
      series.points = [...series.points, vmPoint(sample.at, v)]
      vms.set(key, series)
    }
    for (const n of sample.nodes) {
      const series = nodes.get(n.node_id) ?? { node_id: n.node_id, points: [] }
      series.points = [...series.points, nodePoint(sample.at, n)]
      nodes.set(n.node_id, series)
    }
  }

  return {
    ...base,
    figures: unionFigures(base.figures, added),
    start: times[0] ?? base.start,
    end: times.at(-1) ?? base.end,
    times,
    vms: [...vms.values()].filter((s) => s.points.length > 0),
    nodes: [...nodes.values()],
  }
}
