import { useId, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Chip } from '../../ui/Chip'
import { Icon, type IconName } from '../../ui/Icon'

/** One thing to do: a step the server can tick, or one it cannot (`done: null`). */
export interface ChecklistItem {
  id: string
  title: string
  hint: string
  icon: IconName
  /** A page of the portal. */
  to?: string
  /** Somewhere else, opened in a new tab. */
  href?: string
  done: boolean | null
}

function StepCard({ item }: { item: ChecklistItem }) {
  const state = item.done === null ? null : item.done ? ' (done)' : ' (to do)'
  const name: ReactNode = (
    <>
      {item.title}
      {state && <span className="ui-visually-hidden">{state}</span>}
    </>
  )
  return (
    <article className="card" role="listitem" aria-label={item.title} data-done={item.done ?? undefined}>
      <span className="card-tile-wrap">
        <span className="card-tile" aria-hidden="true">
          <Icon name={item.done ? 'check' : item.icon} />
        </span>
      </span>
      <div className="card-body">
        <div className="card-name-row">
          {item.href ? (
            <a className="card-name card-link" href={item.href} target="_blank" rel="noopener noreferrer">
              {name}
            </a>
          ) : (
            <Link className="card-name card-link" to={item.to ?? '/'}>
              {name}
            </Link>
          )}
          <span className="card-actions" aria-hidden="true">
            <Icon name={item.href ? 'external' : 'chevronRight'} className="faint" />
          </span>
        </div>
        <p className="card-desc">{item.hint}</p>
        <div className="chip-row">
          {item.done === null ? <Chip>Each person</Chip> : item.done ? <Chip tone="faint">Done</Chip> : <Chip tone="live">To do</Chip>}
        </div>
      </div>
    </article>
  )
}

/** The first-run steps as a panel of cards, each a link to where the step is done, each with its state as a chip. */
export function SetupChecklist({ title, items }: { title: string; items: ChecklistItem[] }) {
  const id = useId()
  const tracked = items.filter((i) => i.done !== null)
  const done = tracked.filter((i) => i.done).length
  return (
    <section className="panel-group" aria-labelledby={id}>
      <header className="panel-group-head">
        <h2 className="panel-group-title" id={id}>
          {title}
        </h2>
        <span className="panel-group-count">
          {done} of {tracked.length} done
        </span>
      </header>
      <div className="panel-grid" role="list" aria-label="Setup steps">
        {items.map((item) => (
          <StepCard key={item.id} item={item} />
        ))}
      </div>
    </section>
  )
}
