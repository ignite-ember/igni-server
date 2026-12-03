/**
 * One list of cards on the page, two columns (one on a phone), in reading
 * order: card 0 left, card 1 right, and so on. Each card keeps its own
 * height — a tall one grows only its own column, never the card beside it.
 * The cards stay one list in reading order in the DOM, so the tab order and
 * a screen reader follow it too.
 */

import { Children, useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { useMediaQuery } from '../hooks/useMediaQuery'

/** One column below this width. */
export const ONE_COLUMN = '(max-width: 640px)'

/** Each cell's span in 1px rows, its card's height plus the gap below it; null while a card has no height (not laid out). */
function spansOf(grid: HTMLElement): number[] | null {
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 0
  const spans: number[] = []
  for (const cell of Array.from(grid.children) as HTMLElement[]) {
    const height = cell.getBoundingClientRect().height
    if (height <= 0) return null
    spans.push(Math.ceil(height + gap))
  }
  return spans
}

function same(a: number[] | null, b: number[] | null): boolean {
  return a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]))
}

export function CardGrid({ label, labelledBy, children }: { label?: string; labelledBy?: string; children: ReactNode }) {
  const columns = useMediaQuery(ONE_COLUMN) ? 1 : 2
  const items = Children.toArray(children)
  const ref = useRef<HTMLDivElement>(null)
  const [spans, setSpans] = useState<number[] | null>(null)

  const measure = useCallback(() => {
    const grid = ref.current
    if (!grid) return
    const next = spansOf(grid)
    setSpans((held) => (same(held, next) ? held : next))
  }, [])

  // After every render: a card may have changed, or moved to another place in the list.
  useLayoutEffect(measure)

  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    for (const cell of Array.from(grid.children)) observer.observe(cell)
    return () => observer.disconnect()
  }, [measure, items.length, columns])

  const measured = spans !== null && spans.length === items.length
  return (
    <div
      ref={ref}
      className="panel-grid"
      role="list"
      aria-label={label}
      aria-labelledby={labelledBy}
      data-columns={columns}
      data-flow={measured ? 'measured' : 'natural'}
      style={{ '--grid-columns': columns } as React.CSSProperties}
    >
      {items.map((item, i) => (
        <div
          key={(item as { key?: string | null }).key ?? i}
          className="panel-grid-cell"
          role="none"
          style={{ gridColumn: (i % columns) + 1, gridRowEnd: measured ? `span ${spans[i]}` : undefined }}
        >
          {item}
        </div>
      ))}
    </div>
  )
}
