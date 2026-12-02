/** A labelled panel of cards by kind ("Admins · 2 people"); its row scrolls sideways when full. */

import { useId, type ReactNode } from 'react'

interface PanelProps {
  title: ReactNode
  /** The faint count beside the title, in words ("2 people"). */
  count?: ReactNode
  /** `shelf` scrolls sideways (the app's agent groups); `grid` wraps in two columns (the plugins catalog). */
  layout?: 'shelf' | 'grid'
  actions?: ReactNode
  children: ReactNode
}

export function Panel({ title, count, layout = 'shelf', actions, children }: PanelProps) {
  const id = useId()
  return (
    <section className="panel-group" aria-labelledby={id}>
      <header className="panel-group-head">
        <h2 className="panel-group-title" id={id}>
          {title}
        </h2>
        {count !== undefined && <span className="panel-group-count">{count}</span>}
        {actions && <span className="panel-group-actions">{actions}</span>}
      </header>
      <div className={layout === 'shelf' ? 'panel-shelf' : 'panel-grid'} role="list">
        {children}
      </div>
    </section>
  )
}
