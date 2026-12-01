/** The app's empty state, centred: whether it is normal and what to do next. */

import type { ReactNode } from 'react'

import { Icon, type IconName } from './Icon'

export function PageEmpty({ title, hint, action, icon }: { title: ReactNode; hint?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="page-empty">
      {icon && <Icon name={icon} />}
      <p className="page-empty-title">{title}</p>
      {hint && <p className="page-empty-hint">{hint}</p>}
      {action && <div className="page-empty-action">{action}</div>}
    </div>
  )
}
