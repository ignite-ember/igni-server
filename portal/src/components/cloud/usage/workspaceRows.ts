/** The Workspaces table: each workspace's state and figures now (live), beside its average and peak over the range (history). */

import type { CloudLive, LiveKind, LiveProducer } from '../live/types'
import type { KeepAwakeWindow } from '../keepawake/types'
import type { CloudUsageHistory } from './types'
import { consumers, OTHER_KEY, type Consumer, type Palette } from './usageModel'

export type NowState = 'awake' | 'asleep' | 'paused'

export interface WorkspaceRow {
  key: string
  name: string
  kind: LiveKind
  /** The producer's id: what the server calls this workspace. */
  producer_id: string
  /** Null when the live view does not list it (gone since the range). */
  state: NowState | null
  /** The row is here because the organisation holds it awake; the live view does not report it. */
  held: boolean
  node_id: string | null
  memory_now_mib: number | null
  cpu_now_pct: number | null
  /** Its average and peak over the range; null when it used nothing then. */
  range: Consumer | null
  /** Its band's colour, or null when it has no band on the charts. */
  color: string | null
  /** The chart layer that draws it: its own, or Other when folded. */
  layer: string | null
}

export function nowState(p: LiveProducer): NowState {
  if (p.state !== 'asleep') return 'awake'
  return p.paused ? 'paused' : 'asleep'
}

function lastNode(c: Consumer | undefined, history: CloudUsageHistory | null | undefined): string | null {
  const series = c && history?.vms.find((s) => `${s.kind}:${s.producer_id}` === c.key)
  return series?.points.at(-1)?.node_id ?? null
}

/**
 * One row per workspace the live view lists or the range recorded, on
 * `nodeId` when one is chosen; the largest memory over the range first,
 * then by name, so a poll never reorders the rows.
 *
 * A workspace the organisation holds awake gets a row of its own even when
 * neither the live view nor the range lists it — a space asleep on disk is
 * not in the live view, and the operator must still see that it is held.
 */
export function workspaceRows(opts: { live: CloudLive | null | undefined; history: CloudUsageHistory | null | undefined; palette: Palette; nodeId: string | null; held?: KeepAwakeWindow[] }): WorkspaceRow[] {
  const { live, history, palette, nodeId, held } = opts
  const ranged = new Map((history ? consumers(history, palette, nodeId) : []).map((c) => [c.key, c]))
  const rows = new Map<string, WorkspaceRow>()
  const colour = (key: string) => palette.colors.get(key) ?? null
  const layer = (key: string) => (palette.colors.has(key) ? (palette.folded.has(key) ? OTHER_KEY : key) : null)

  for (const p of live?.producers ?? []) {
    const key = `${p.kind}:${p.producer_id}`
    if (nodeId && p.node_id !== nodeId && !ranged.has(key)) continue
    const awake = p.state !== 'asleep' || p.paused === true
    rows.set(key, {
      key,
      name: p.name,
      kind: p.kind,
      producer_id: p.producer_id,
      state: nowState(p),
      held: false,
      node_id: p.node_id,
      memory_now_mib: awake ? p.memory_used_mib : null,
      cpu_now_pct: p.state !== 'asleep' ? p.cpu_pct : null,
      range: ranged.get(key) ?? null,
      color: colour(key),
      layer: layer(key),
    })
  }
  for (const c of ranged.values()) {
    if (rows.has(c.key)) continue
    rows.set(c.key, { key: c.key, name: c.name, kind: c.kind, producer_id: c.producer_id, state: null, held: false, node_id: lastNode(c, history), memory_now_mib: null, cpu_now_pct: null, range: c, color: colour(c.key), layer: layer(c.key) })
  }
  for (const w of held ?? []) {
    const key = `${w.kind}:${w.id}`
    if (rows.has(key)) continue
    rows.set(key, { key, name: w.name, kind: w.kind, producer_id: w.id, state: null, held: true, node_id: null, memory_now_mib: null, cpu_now_pct: null, range: null, color: null, layer: null })
  }
  return [...rows.values()].sort((a, b) => (b.range?.memory_mib ?? 0) - (a.range?.memory_mib ?? 0) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
}
