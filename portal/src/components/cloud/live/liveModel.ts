/** Pure helpers for the live grid: stable order, state classes, words. */

import type { LiveKind, LiveProducer, LiveState } from './types'

const KIND_RANK: Record<LiveKind, number> = { person: 0, app: 1, space: 2 }

/** Kind, then name — the order a first snapshot is shown in. */
export function byKindThenName(a: LiveProducer, b: LiveProducer): number {
  return KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.name.localeCompare(b.name) || a.producer_id.localeCompare(b.producer_id)
}

/**
 * The next display order: ids already shown keep their place, gone ones drop,
 * new ones join at the end in kind-then-name order. Updates never re-sort.
 */
export function nextOrder(previous: readonly string[], producers: readonly LiveProducer[]): string[] {
  const present = new Set(producers.map((p) => p.producer_id))
  const kept = previous.filter((id) => present.has(id))
  const known = new Set(kept)
  const added = producers.filter((p) => !known.has(p.producer_id)).sort(byKindThenName).map((p) => p.producer_id)
  return [...kept, ...added]
}

export function tileClass(state: LiveState): string {
  return `live-tile live-tile--${state}`
}

export const STATE_WORD: Record<LiveState, string> = {
  working: 'working',
  idle: 'awake, idle',
  waking: 'waking up',
  suspending: 'going to sleep',
  asleep: 'asleep',
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return 'under a minute'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
}

export function awakeFor(p: LiveProducer, now: number): string | null {
  if (p.state === 'asleep' || !p.awake_since) return null
  return formatDuration((now - Date.parse(p.awake_since)) / 1000)
}

export function tileLabel(p: LiveProducer, now: number, heldUntil?: string | null): string {
  const awake = awakeFor(p, now)
  return `${p.name} — ${STATE_WORD[p.state]}${p.paused ? ', paused in memory' : ''}${awake ? `, awake ${awake}` : ''}${heldUntil ? `, held awake until ${heldUntil}` : ''}`
}

export function formatMib(mib: number): string {
  return mib >= 1024 ? `${(mib / 1024).toFixed(mib >= 10240 ? 0 : 1)} GB` : `${Math.round(mib)} MB`
}

const TIP_W = 240
const TIP_H = 190
const GAP = 8

export interface TipPlace {
  above: boolean
  /** Horizontal shift from the tile's centre that keeps the card inside the panel. */
  shift: number
}

/** Below the tile unless the viewport has no room there; clamped inside the panel horizontally. */
export function placeTip(tile: DOMRect, panel: DOMRect, viewportH: number): TipPlace {
  const above = viewportH - tile.bottom < TIP_H + GAP && tile.top - panel.top > TIP_H + GAP
  const centre = tile.left + tile.width / 2
  const left = Math.min(Math.max(centre - TIP_W / 2, panel.left), panel.right - TIP_W)
  return { above, shift: Math.round(left - (centre - TIP_W / 2)) }
}
