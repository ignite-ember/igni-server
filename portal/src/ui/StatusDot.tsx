/** A dot and a word: colour is never the only signal. */

import type { ReactNode } from 'react'

export type Status = 'ok' | 'attention' | 'broken' | 'off' | 'live'

export function StatusDot({ status, children }: { status: Status; children: ReactNode }) {
  return (
    <span className={`status-dot status-dot--${status}`} data-status={status}>
      {children}
    </span>
  )
}
