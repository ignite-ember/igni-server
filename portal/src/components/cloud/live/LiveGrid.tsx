/** One square tile per producer, in a stable order; arrows move between tiles, hover or focus shows a card. */

import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'

import { Icon } from '../../../ui/Icon'
import { formatUntil } from '../keepawake/keepAwakeModel'
import type { KeepAwakeView } from '../keepawake/types'
import { LiveCard } from './LiveCard'
import { placeTip, tileClass, tileLabel, type TipPlace } from './liveModel'
import type { LiveProducer } from './types'

interface LiveGridProps {
  producers: LiveProducer[]
  label: string
  now: number
  selectedId: string | null
  onSelect: (id: string) => void
  /** The windows the organisation holds awake, so a tile can say so. */
  keepAwake?: KeepAwakeView
}

/** How many tiles share the first row, read from the layout. */
function columnsOf(grid: HTMLElement): number {
  const tiles = Array.from(grid.querySelectorAll<HTMLElement>('.live-tile'))
  if (tiles.length === 0) return 1
  const top = tiles[0].offsetTop
  const n = tiles.filter((t) => t.offsetTop === top).length
  return Math.max(1, n)
}

interface Tip extends TipPlace {
  id: string
}

export function LiveGrid({ producers, label, now, selectedId, onSelect, keepAwake }: LiveGridProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [focusIdx, setFocusIdx] = useState(0)
  const [tip, setTip] = useState<Tip | null>(null)
  const shown = tip?.id ?? null
  const show = (id: string, el: HTMLElement) => {
    const panel = (el.closest('.live-board') ?? el.closest('.live-grid') ?? el).getBoundingClientRect()
    setTip({ id, ...placeTip(el.getBoundingClientRect(), panel, window.innerHeight) })
  }
  const hide = (id: string) => setTip((t) => (t?.id === id ? null : t))
  const active = Math.min(focusIdx, Math.max(0, producers.length - 1))

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const grid = ref.current
    if (!grid) return
    const cols = columnsOf(grid)
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }
    let next: number | null = null
    if (e.key in step) next = active + step[e.key]
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = producers.length - 1
    if (next === null) return
    e.preventDefault()
    next = Math.min(producers.length - 1, Math.max(0, next))
    setFocusIdx(next)
    grid.querySelectorAll<HTMLElement>('.live-tile')[next]?.focus()
  }

  return (
    <div className="live-grid" role="group" aria-label={label} ref={ref} onKeyDown={move}>
      {producers.map((p, i) => {
        const tipId = `live-tip-${p.producer_id}`
        const held = keepAwake?.held(p.kind, p.producer_id)
        return (
          <div className="live-cell" key={p.producer_id}>
            <button
              type="button"
              className={`${tileClass(p.state)} live-tile--${p.kind}${selectedId === p.producer_id ? ' is-selected' : ''}`}
              data-state={p.state}
              data-kind={p.kind}
              aria-label={tileLabel(p, now, held ? formatUntil(held.keep_awake_until) : null)}
              aria-pressed={selectedId === p.producer_id}
              aria-describedby={shown === p.producer_id ? tipId : undefined}
              tabIndex={i === active ? 0 : -1}
              onClick={() => onSelect(p.producer_id)}
              onFocus={(e) => {
                setFocusIdx(i)
                show(p.producer_id, e.currentTarget)
              }}
              onBlur={() => hide(p.producer_id)}
              onMouseEnter={(e) => show(p.producer_id, e.currentTarget)}
              onMouseLeave={() => hide(p.producer_id)}
            >
              <Icon name={p.kind === 'person' ? 'person' : p.kind === 'app' ? 'grid' : 'box'} size={16} />
              {held && (
                <span className="live-tile-held" aria-hidden="true">
                  <Icon name="clockSync" size={10} />
                </span>
              )}
            </button>
            {tip && tip.id === p.producer_id && (
              <div className={`live-tip${tip.above ? ' live-tip--above' : ''}`} role="tooltip" id={tipId} style={{ '--tip-shift': `${tip.shift}px` } as CSSProperties}>
                <LiveCard producer={p} now={now} compact keepAwake={keepAwake} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
