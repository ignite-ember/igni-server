/**
 * Tokens per day as the app draws a series: an orange line over a soft
 * area, faint grid lines, the latest day emphasised; requests per day as
 * quiet bars under it, on the same days. Hand-drawn SVG, no chart library.
 */

import { useEffect, useRef, useState } from 'react'

import type { UsageDataPoint } from '../../types'
import { formatTokens } from '../../utils/formatTokens'
import { BARS_H, GAP, PAD, PLOT_H, shortDay, TREND_HEIGHT, trendGeometry } from './trendGeometry'

function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width) || fallback))
    ro.observe(el)
    return () => ro.disconnect()
  }, [fallback])
  return [ref, width] as const
}

export function UsageTrend({ points }: { points: UsageDataPoint[] }) {
  const [ref, width] = useWidth(760)
  const [hover, setHover] = useState<number | null>(null)
  if (points.length === 0) return null
  const g = trendGeometry(points, width)
  const last = points.length - 1
  const shown = hover ?? last
  const day = points[shown]
  const base = PAD.top + PLOT_H
  const ticks = [0, 0.5, 1].map((f) => ({ y: base - f * PLOT_H, label: formatTokens(Math.round(g.top * f)) }))
  const labelDays = [0, Math.floor(last / 2), last].filter((v, i, a) => a.indexOf(v) === i)

  const pick = (clientX: number, rect: DOMRect) => {
    const x = clientX - rect.left
    let best = 0
    for (let i = 1; i < g.xs.length; i++) if (Math.abs(g.xs[i] - x) < Math.abs(g.xs[best] - x)) best = i
    setHover(best)
  }

  return (
    <div className="home-trend" ref={ref}>
      <p className="home-trend-readout" aria-live="polite">
        <span className="home-trend-day">{hover === null ? `Latest · ${shortDay(day.date)}` : shortDay(day.date)}</span>
        <span>
          <strong>{formatTokens(day.total_tokens)}</strong> tokens
        </span>
        <span>
          <strong>{day.request_count.toLocaleString()}</strong> {day.request_count === 1 ? 'request' : 'requests'}
        </span>
      </p>
      <svg
        className="home-trend-svg"
        width={width}
        height={TREND_HEIGHT}
        viewBox={`0 0 ${width} ${TREND_HEIGHT}`}
        role="img"
        aria-label={`Tokens and requests per day, ${shortDay(points[0].date)} to ${shortDay(points[last].date)}`}
        onMouseMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="home-trend-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t.y}>
            <line className="home-trend-grid" x1={PAD.left} x2={width - PAD.right} y1={t.y} y2={t.y} />
            <text className="home-trend-tick" x={PAD.left - 8} y={t.y + 3} textAnchor="end">
              {t.label}
            </text>
          </g>
        ))}
        <path className="home-trend-area" d={g.area} fill="url(#home-trend-fill)" />
        <path className="home-trend-line" d={g.line} />
        {g.bars.map((b, i) =>
          b.h > 0 ? <rect key={i} className={i === shown ? 'home-trend-bar is-on' : 'home-trend-bar'} x={b.x} y={b.y} width={b.w} height={b.h} rx={1.5} /> : null,
        )}
        <text className="home-trend-tick" x={PAD.left - 8} y={base + GAP + BARS_H / 2 + 3} textAnchor="end">
          req.
        </text>
        {hover !== null && <line className="home-trend-cursor" x1={g.xs[shown]} x2={g.xs[shown]} y1={PAD.top} y2={base + GAP + BARS_H} />}
        <circle className="home-trend-halo" cx={g.xs[shown]} cy={g.ys[shown]} r={7} />
        <circle className="home-trend-dot" cx={g.xs[shown]} cy={g.ys[shown]} r={3.5} />
        {labelDays.map((i) => (
          <text key={i} className="home-trend-tick" x={g.xs[i]} y={TREND_HEIGHT - 4} textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'}>
            {shortDay(points[i].date)}
          </text>
        ))}
      </svg>
    </div>
  )
}
