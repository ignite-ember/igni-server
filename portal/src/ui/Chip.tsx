/** The app's neutral tag (`.hero-chip`), with soft tints for state. */

import type { ReactNode } from 'react'

export type ChipTone = 'neutral' | 'attention' | 'danger' | 'info' | 'live' | 'faint'

export function Chip({ tone = 'neutral', children, title }: { tone?: ChipTone; children: ReactNode; title?: string }) {
  return (
    <span className={tone === 'neutral' ? 'hero-chip' : `hero-chip hero-chip--${tone}`} title={title}>
      {children}
    </span>
  )
}
