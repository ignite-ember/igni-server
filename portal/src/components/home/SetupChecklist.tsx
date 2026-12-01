import { useId, useState } from 'react'
import { Link } from 'react-router-dom'

import { Chip } from '../../ui/Chip'
import { Icon, type IconName } from '../../ui/Icon'
import { orderSteps, stepProgress } from './setupSteps'

import './home.css'

/** One thing to do: a step the server can tick, or one each person does themselves (`done: null`). */
export interface ChecklistItem {
  id: string
  title: string
  hint: string
  icon: IconName
  /** A page of the portal. */
  to?: string
  /** Somewhere else, opened in a new tab. */
  href?: string
  /** The link a step still to do offers ("Connect a model"); each person's step uses its title. */
  action?: string
  done: boolean | null
}

function StepRow({ item }: { item: ChecklistItem }) {
  const state = item.done === null ? 'each' : item.done ? 'done' : 'todo'
  return (
    <li className="checklist-row setup-row" data-done={item.done === null ? undefined : String(item.done)} data-state={state} aria-label={item.title}>
      <span className="checklist-mark setup-mark" aria-hidden="true">
        {item.done === true && <Icon name="check" size={12} />}
        {item.done === null && <Icon name="info" size={12} />}
      </span>
      <span className="checklist-text">
        <span className="checklist-title">
          {item.title}
          <span className="ui-visually-hidden">{state === 'done' ? ' (done)' : state === 'todo' ? ' (to do)' : ' (each person)'}</span>
        </span>
        <span className="checklist-hint">{item.hint}</span>
      </span>
      {state === 'done' && <span className="setup-done-word">Done</span>}
      {state === 'todo' && item.to && (
        <Link className="button button--secondary button--sm setup-action" to={item.to}>
          {item.action ?? item.title}
          <Icon name="chevronRight" size={12} />
        </Link>
      )}
      {state === 'each' && (
        <span className="setup-each">
          <Chip>Each person</Chip>
          {item.href && (
            <a className="button button--ghost button--sm setup-action" href={item.href} target="_blank" rel="noopener noreferrer">
              {item.action ?? item.title}
              <Icon name="external" size={12} />
            </a>
          )}
        </span>
      )}
    </li>
  )
}

/**
 * The first-run steps: what is left first, each with its one action; done
 * steps after, dimmed, with a green check. Once every step the server can
 * tick is done, it folds to one line that can open the steps again.
 */
export function SetupChecklist({ title, items }: { title: string; items: ChecklistItem[] }) {
  const id = useId()
  const progress = stepProgress(items)
  const [open, setOpen] = useState(false)

  if (progress.complete && !open) {
    return (
      <p className="home-calm-line setup-complete" data-testid="setup-complete">
        <span className="checklist-mark setup-mark setup-mark--done" aria-hidden="true">
          <Icon name="check" size={12} />
        </span>
        Setup complete
        <button type="button" className="link-button setup-show" onClick={() => setOpen(true)}>
          Show steps
        </button>
      </p>
    )
  }
  return (
    <section className="panel-group" aria-labelledby={id}>
      <header className="panel-group-head">
        <h2 className="panel-group-title" id={id}>
          {title}
        </h2>
        <span className="panel-group-count">
          {progress.done} of {progress.tracked} done
        </span>
        {progress.complete && (
          <span className="panel-group-actions">
            <button type="button" className="link-button" onClick={() => setOpen(false)}>
              Hide steps
            </button>
          </span>
        )}
      </header>
      <ul className="checklist" aria-label="Setup steps">
        {orderSteps(items).map((item) => (
          <StepRow key={item.id} item={item} />
        ))}
      </ul>
    </section>
  )
}
