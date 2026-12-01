/** One list of cards on the page, two columns (one on a phone): the app's Plugins grid. */

import type { ReactNode } from 'react'

export function CardGrid({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="panel-grid" role="list" aria-label={label}>
      {children}
    </div>
  )
}
