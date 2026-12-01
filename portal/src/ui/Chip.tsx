/** A neutral pill for counts and tags, with soft tints for state. */

import type { ReactNode } from 'react'

export type ChipTone = 'neutral' | 'attention' | 'danger' | 'info' | 'live' | 'faint'

export function Chip({ tone = 'neutral', children, title }: { tone?: ChipTone; children: ReactNode; title?: string }) {
  return (
    <span className={tone === 'neutral' ? 'chip' : `chip chip--${tone}`} title={title}>
      {children}
    </span>
  )
}
