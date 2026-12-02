/** One key fact on a soft tint — not an error. */

import type { ReactNode } from 'react'

import { Icon } from './Icon'

export function Callout({ tone = 'info', children, action }: { tone?: 'info' | 'attention'; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={tone === 'info' ? 'callout' : 'callout callout--attention'}>
      <Icon name={tone === 'info' ? 'info' : 'alert'} />
      <div className="callout-body">{children}</div>
      {action && <div className="callout-action">{action}</div>}
    </div>
  )
}
