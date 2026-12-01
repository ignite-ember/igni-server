/** A filled, borderless tile; the whole card is the link when `to` is given. */

import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Icon } from './Icon'

interface EntityCardProps {
  name: ReactNode
  description?: ReactNode
  meta?: ReactNode
  glyph?: ReactNode
  /** Right side: chips or an action. A link card adds a chevron. */
  side?: ReactNode
  to?: string
  onClick?: () => void
  /** Accessible name of the link, when it must be exactly the entity's name. */
  linkLabel?: string
  className?: string
}

export function EntityCard({ name, description, meta, glyph, side, to, onClick, linkLabel, className }: EntityCardProps) {
  const body = (
    <>
      {glyph && <span className="entity-glyph" aria-hidden="true">{glyph}</span>}
      <span className="entity-body">
        <span className="entity-name">{name}</span>
        {description && <span className="entity-desc">{description}</span>}
        {meta && <span className="entity-meta">{meta}</span>}
      </span>
      {(side || to || onClick) && (
        <span className="entity-side">
          {side}
          {(to || onClick) && <Icon name="chevronRight" />}
        </span>
      )}
    </>
  )
  const classes = ['entity-card', className].filter(Boolean).join(' ')
  if (to) {
    return (
      <Link to={to} className={classes} aria-label={linkLabel}>
        {body}
      </Link>
    )
  }
  if (onClick) {
    return (
      <button type="button" className={classes} onClick={onClick} aria-label={linkLabel}>
        {body}
      </button>
    )
  }
  return <div className={classes}>{body}</div>
}

export function CardGrid({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="card-grid" role={label ? 'list' : undefined} aria-label={label}>
      {children}
    </div>
  )
}
