/**
 * Stacked areas over a shared time axis: each layer's band is its value, so
 * the top edge is the total. Optional `below` layers stack downward from the
 * axis — a pipe, with inflow above and outflow below, the band's height the
 * flow — and an optional `line` (a capacity) is drawn over the stack. Hover,
 * or arrow keys while focused, shows each layer's value at that time; a pipe
 * given `upLabel` and `belowLabel` lists each side under its own heading
 * with its total, since the same workspace is on both sides.
 */

import { AxisBottom, AxisLeft } from '@visx/axis'
import { GridRows } from '@visx/grid'
import { Group } from '@visx/group'
import { ParentSize } from '@visx/responsive'
import { scaleLinear, scaleTime } from '@visx/scale'
import { Area, LinePath } from '@visx/shape'
import { useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react'

import { bandOpacity, formatMoment, formatTick, stack, type StackLayer } from './usageModel'

const MARGIN = { top: 12, right: 16, bottom: 28, left: 64 }
/** The width drawn at when the container reports none (a test, or a hidden tab). */
const FALLBACK_WIDTH = 720

export interface ChartLine {
  label: string
  values: (number | null)[]
}

interface StackedAreaChartProps {
  /** Names the chart for assistive technology, with `summary`. */
  title: string
  summary: string
  times: string[]
  layers: StackLayer[]
  below?: StackLayer[]
  line?: ChartLine | null
  format: (v: number) => string
  height?: number
  /** The layer drawn in full while the others fade back; none for all alike. */
  highlight?: string | null
  /** A pipe's sides as the readout names them ("In", "Out"). */
  upLabel?: string
  belowLabel?: string
}

interface TipGroupProps {
  title: string
  layers: StackLayer[]
  at: number
  format: (v: number) => string
}

/** One side of a pipe in the readout: its heading and total, then each layer that flowed. */
function TipGroup({ title, layers, at, format }: TipGroupProps) {
  const flowing = layers.filter((l) => l.values[at] > 0)
  return (
    <div className="usage-tip-group">
      <div className="usage-tip-row usage-tip-heading">
        <span aria-hidden="true" />
        <span className="usage-tip-label">{title}</span>
        <span className="usage-tip-value">{format(layers.reduce((sum, l) => sum + l.values[at], 0))}</span>
      </div>
      {flowing.map((l, i) => (
        <div className="usage-tip-row" key={`${l.key}-${i}`}>
          <span className="usage-swatch" style={{ background: l.color }} aria-hidden="true" />
          <span className="usage-tip-label">{l.label}</span>
          <span className="usage-tip-value">{format(l.values[at])}</span>
        </div>
      ))}
    </div>
  )
}


function Inner({ title, summary, times, layers, below = [], line, format, height, width, highlight, upLabel, belowLabel }: StackedAreaChartProps & { width: number; height: number }) {
  const [hover, setHover] = useState<number | null>(null)
  const innerW = Math.max(width - MARGIN.left - MARGIN.right, 10)
  const innerH = Math.max(height - MARGIN.top - MARGIN.bottom, 10)
  const dates = useMemo(() => times.map((t) => new Date(t)), [times])
  const up = useMemo(() => stack(layers), [layers])
  const down = useMemo(() => stack(below), [below])
  const top = Math.max(1, ...(up.at(-1)?.y1 ?? [0]), ...(line?.values.filter((v): v is number => v != null) ?? []))
  const bottom = Math.max(0, ...(down.at(-1)?.y1 ?? [0]))
  const span = dates.length > 1 ? dates[dates.length - 1].getTime() - dates[0].getTime() : 0
  const x = scaleTime({ domain: [dates[0] ?? new Date(), dates[dates.length - 1] ?? new Date()], range: [0, innerW] })
  const y = scaleLinear({ domain: [-bottom, top], range: [innerH, 0], nice: true })

  const pick = (e: MouseEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const at = x.invert(e.clientX - box.left).getTime()
    let best = 0
    dates.forEach((d, i) => {
      if (Math.abs(d.getTime() - at) < Math.abs(dates[best].getTime() - at)) best = i
    })
    setHover(best)
  }
  const keys = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const step = e.key === 'ArrowLeft' ? -1 : 1
    setHover((h) => Math.min(Math.max((h ?? (step > 0 ? -1 : dates.length)) + step, 0), dates.length - 1))
  }

  const tipLayers = [...up].reverse().map((b) => b.layer)
  const hx = hover != null ? x(dates[hover]) : 0
  return (
    <div className="usage-chart-plot">
      <svg width={width} height={height} role="img" aria-label={`${title}. ${summary}`} tabIndex={0} onKeyDown={keys} onBlur={() => setHover(null)}>
        <Group left={MARGIN.left} top={MARGIN.top}>
          <GridRows scale={y} width={innerW} numTicks={4} stroke="var(--border-soft)" strokeOpacity={0.6} />
          {[
            ...up.map((b) => ({ ...b, side: 'up' })),
            ...down.map((b) => ({ ...b, side: 'down', y0: b.y0.map((v) => -v), y1: b.y1.map((v) => -v) })),
          ].map((band) => (
            <Area
              key={`${band.side}-${band.layer.key}`}
              data={dates.map((_, i) => i)}
              x={(i) => x(dates[i])}
              y0={(i) => y(band.y0[i])}
              y1={(i) => y(band.y1[i])}
              fill={band.layer.color}
              fillOpacity={bandOpacity(band.layer.key, highlight)}
              stroke="var(--bg-surface)"
              strokeWidth={1}
              data-layer={band.layer.key}
              data-highlighted={highlight ? String(band.layer.key === highlight) : undefined}
            />
          ))}
          {below.length > 0 && <line x1={0} x2={innerW} y1={y(0)} y2={y(0)} stroke="var(--fg-muted)" strokeWidth={1} />}
          {line && (
            <LinePath
              data={dates.map((_, i) => i).filter((i) => line.values[i] != null)}
              x={(i) => x(dates[i])}
              y={(i) => y(line.values[i] ?? 0)}
              stroke="var(--fg)"
              strokeWidth={2}
              strokeDasharray="6,4"
              data-line={line.label}
            />
          )}
          {hover != null && <line x1={hx} x2={hx} y1={0} y2={innerH} stroke="var(--fg-muted)" strokeDasharray="3,3" pointerEvents="none" />}
          <AxisBottom
            top={innerH}
            scale={x}
            numTicks={Math.max(2, Math.floor(innerW / 110))}
            tickFormat={(v) => formatTick(v as Date, span)}
            stroke="var(--border-soft)"
            tickStroke="var(--border-soft)"
            tickLabelProps={() => ({ fill: 'var(--fg-muted)', fontSize: 11, textAnchor: 'middle' as const })}
          />
          <AxisLeft
            scale={y}
            numTicks={4}
            tickFormat={(v) => format(Math.abs(Number(v)))}
            stroke="var(--border-soft)"
            tickStroke="var(--border-soft)"
            tickLabelProps={() => ({ fill: 'var(--fg-muted)', fontSize: 11, textAnchor: 'end' as const, dx: -4, dy: 4 })}
          />
          <rect width={innerW} height={innerH} fill="transparent" onMouseMove={pick} onMouseLeave={() => setHover(null)} />
        </Group>
      </svg>
      {hover != null && (
        <div className="usage-tip" role="status" style={{ left: Math.min(MARGIN.left + hx + 12, width - 220) }}>
          <div className="usage-tip-time">{formatMoment(dates[hover])}</div>
          {line && line.values[hover] != null && (
            <div className="usage-tip-row">
              <span className="usage-tip-line" aria-hidden="true" />
              <span className="usage-tip-label">{line.label}</span>
              <span className="usage-tip-value">{format(line.values[hover] ?? 0)}</span>
            </div>
          )}
          {below.length > 0 && upLabel && belowLabel ? (
            <>
              <TipGroup title={upLabel} layers={tipLayers} at={hover} format={format} />
              <TipGroup title={belowLabel} layers={below} at={hover} format={format} />
            </>
          ) : (
            [...tipLayers, ...below]
              .filter((l) => l.values[hover] > 0)
              .map((l, i) => (
                <div className="usage-tip-row" key={`${l.key}-${i}`}>
                  <span className="usage-swatch" style={{ background: l.color }} aria-hidden="true" />
                  <span className="usage-tip-label">{l.label}</span>
                  <span className="usage-tip-value">{format(l.values[hover])}</span>
                </div>
              ))
          )}
        </div>
      )}
    </div>
  )
}

export function StackedAreaChart(props: StackedAreaChartProps) {
  const height = props.height ?? 220
  return (
    <div className="usage-chart-frame" style={{ height }}>
      <ParentSize debounceTime={50}>{({ width }) => <Inner {...props} height={height} width={width || FALLBACK_WIDTH} />}</ParentSize>
    </div>
  )
}
