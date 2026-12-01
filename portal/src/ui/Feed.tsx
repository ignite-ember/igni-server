/** The app's day-grouped feed: "Today", "Yesterday", then dates, each a list of sentence rows. */

import type { ReactNode } from 'react'

import { dayLabel } from './dates'

export interface FeedItem {
  id: string
  /** ISO time the row is grouped and ordered by. */
  at: string
  badge: ReactNode
  /** The paint hue of the badge, a CSS colour. */
  hue?: string
  title: ReactNode
  body?: ReactNode
  meta?: ReactNode[]
  /** Shown when the row is opened. */
  detail?: ReactNode
  /** The normal case, said quietly: a small neutral dot in place of the hued tile. */
  quiet?: boolean
}

export function Feed({ items, open, onToggle, label }: { items: FeedItem[]; open?: string | null; onToggle?: (id: string) => void; label: string }) {
  const groups: { day: string; items: FeedItem[] }[] = []
  for (const item of items) {
    const day = dayLabel(item.at)
    const last = groups[groups.length - 1]
    if (last?.day === day) last.items.push(item)
    else groups.push({ day, items: [item] })
  }
  return (
    <div className="feed" aria-label={label}>
      {groups.map((g) => (
        <section key={g.day} className="feed-day">
          <h2 className="feed-day-label">{g.day}</h2>
          <ul className="feed-list">
            {g.items.map((item) => (
              <li key={item.id} className={item.quiet ? 'ncard ncard--row ncard--quiet' : 'ncard ncard--row'} style={item.hue ? ({ '--ncard-hue': item.hue } as React.CSSProperties) : undefined}>
                <span className="ncard-badge" aria-hidden="true">
                  {item.quiet ? <span className="ncard-quiet-dot" /> : item.badge}
                </span>
                <div className="ncard-col">
                  <button
                    type="button"
                    className="ncard-open"
                    aria-expanded={item.detail ? open === item.id : undefined}
                    disabled={!item.detail || !onToggle}
                    onClick={() => onToggle?.(item.id)}
                  >
                    <span className="ncard-title">{item.title}</span>
                    {item.body && <span className="ncard-body">{item.body}</span>}
                  </button>
                  {item.meta && item.meta.length > 0 && (
                    <div className="ncard-meta">
                      {item.meta.map((m, i) => (
                        <span key={i}>{m}</span>
                      ))}
                    </div>
                  )}
                  {open === item.id && item.detail}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
