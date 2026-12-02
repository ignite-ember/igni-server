/** Where each day of the usage trend sits: the chart's geometry, apart from its drawing so it can be tested. */

import type { UsageDataPoint } from '../../types'

export const PAD = { left: 44, right: 14, top: 12 }
export const PLOT_H = 150
export const GAP = 22
export const BARS_H = 34
const AXIS_H = 20
export const TREND_HEIGHT = PAD.top + PLOT_H + GAP + BARS_H + AXIS_H

/** A round ceiling for the axis: 1, 2 or 5 times a power of ten, never below 1. */
export function niceCeiling(max: number): number {
  if (max <= 1) return 1
  const p = 10 ** Math.floor(Math.log10(max))
  for (const m of [1, 2, 5, 10]) if (m * p >= max) return m * p
  return 10 * p
}

/** "1 Dec" for an ISO day, read as UTC like the server writes it. */
export function shortDay(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export interface TrendGeometry {
  xs: number[]
  ys: number[]
  line: string
  area: string
  top: number
  bars: { x: number; y: number; w: number; h: number }[]
}

/** Where each day sits in a chart `width` wide. */
export function trendGeometry(points: UsageDataPoint[], width: number): TrendGeometry {
  const innerW = Math.max(1, width - PAD.left - PAD.right)
  const step = points.length > 1 ? innerW / (points.length - 1) : 0
  const top = niceCeiling(Math.max(0, ...points.map((p) => p.total_tokens)))
  const xs = points.map((_, i) => PAD.left + i * step)
  const ys = points.map((p) => PAD.top + PLOT_H - (p.total_tokens / top) * PLOT_H)
  const line = xs.map((x, i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${ys[i].toFixed(1)}`).join(' ')
  const base = PAD.top + PLOT_H
  const area = points.length > 0 ? `${line} L${xs[xs.length - 1].toFixed(1)},${base} L${xs[0].toFixed(1)},${base} Z` : ''
  const maxReq = Math.max(1, ...points.map((p) => p.request_count))
  const barW = Math.max(2, Math.min(12, (points.length > 1 ? step : innerW) * 0.6))
  const barsTop = base + GAP
  const bars = points.map((p, i) => {
    const h = p.request_count > 0 ? Math.max(2, (p.request_count / maxReq) * BARS_H) : 0
    return { x: xs[i] - barW / 2, y: barsTop + BARS_H - h, w: barW, h }
  })
  return { xs, ys, line, area, top, bars }
}
