import { Link } from 'react-router-dom'

import { Icon } from '../../ui/Icon'
import type { SetupStep } from './setupSteps'

/** Ticked rows, each a link to where the step is done. */
export function SetupChecklist({ steps, extra }: { steps: SetupStep[]; extra?: React.ReactNode }) {
  return (
    <ol className="checklist" aria-label="Setup steps">
      {steps.map((step) => (
        <li key={step.id} className="checklist-row" data-done={step.done}>
          <span className="checklist-mark" aria-hidden="true">
            {step.done && <Icon name="check" size={12} />}
          </span>
          <span className="checklist-text">
            <Link to={step.to} className="checklist-title" style={{ textDecoration: 'none' }}>
              {step.title}
              <span className="visually-hidden">{step.done ? ' (done)' : ' (to do)'}</span>
            </Link>
            <span className="checklist-hint">{step.hint}</span>
          </span>
          {!step.done && <Icon name="chevronRight" className="faint" />}
        </li>
      ))}
      {extra}
    </ol>
  )
}
