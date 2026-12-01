/** The Overview's quiet tiles: one number each, each a way to the tab or page with the rest. */

import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

export interface Glance {
  label: string
  value: ReactNode
  hint?: ReactNode
  to: string
}

export function GlanceTiles({ tiles }: { tiles: Glance[] }) {
  if (tiles.length === 0) return null
  return (
    <ul className="tiles home-glance" aria-label="At a glance">
      {tiles.map((t) => (
        <li key={t.label}>
          <Link className="tile home-glance-tile" to={t.to}>
            <span className="tile-label">{t.label}</span>
            <span className="home-glance-value">{t.value}</span>
            {t.hint && <span className="home-glance-hint">{t.hint}</span>}
          </Link>
        </li>
      ))}
    </ul>
  )
}
