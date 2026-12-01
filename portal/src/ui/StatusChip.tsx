/** A state as the app's status chip: a coloured dot and a word, never colour alone. */

import type { ReactNode } from 'react'

import type { Status } from './StatusDot'
import './status.css'

export function StatusChip({ status, children, title }: { status: Status; children: ReactNode; title?: string }) {
  return (
    <span className="hero-chip status-chip" data-status={status} title={title}>
      <span className={`status-chip-dot status-chip-dot--${status}`} aria-hidden="true" />
      {children}
    </span>
  )
}
