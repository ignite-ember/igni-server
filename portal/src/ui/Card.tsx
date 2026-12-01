/**
 * The app's card: a monogram or icon tile, the name with small icon
 * actions beside it, one plain line of what it is, chips, a quiet meta
 * line. The name is the link when the card opens something.
 */

import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { initialsOf } from './initials'

interface CardProps {
  name: string
  /** The tile: initials of the name by default, or an icon. */
  tile?: ReactNode
  description?: ReactNode
  chips?: ReactNode
  /** Plain words, spaced, never coloured. */
  meta?: ReactNode[]
  /** Small icon buttons beside the name. */
  actions?: ReactNode
  /** Opens the detail; the name becomes a link named exactly `name`. */
  to?: string
  /** A failure's reason, said on the card. */
  problem?: ReactNode
  variant?: 'shelf' | 'catalog'
  /** A pip on the tile's corner (a person's rank). */
  badge?: ReactNode
  /** A dashed, faded tile: someone who has not joined yet. */
  tileDashed?: boolean
}

export function Card({ name, tile, description, chips, meta, actions, to, problem, variant = 'shelf', badge, tileDashed = false }: CardProps) {
  const title = to ? (
    <Link to={to} className="card-name card-link">
      {name}
    </Link>
  ) : (
    <span className="card-name">{name}</span>
  )
  const tileNode = (
    <span className="card-tile-wrap">
      <span className={tileDashed ? 'card-tile card-tile--dashed' : 'card-tile'} aria-hidden="true">
        {tile ?? initialsOf(name)}
      </span>
      {badge}
    </span>
  )
  const words = (meta ?? []).filter((m) => m !== null && m !== undefined && m !== false && m !== '')
  const body = (
    <>
      <div className="card-name-row">
        {title}
        {actions && <span className="card-actions">{actions}</span>}
      </div>
      {description && <p className="card-desc">{description}</p>}
      {problem && <p className="card-problem">{problem}</p>}
      {chips && <div className="chip-row">{chips}</div>}
      {words.length > 0 && (
        <div className="card-meta">
          {words.map((m, i) => (
            <span key={i}>{m}</span>
          ))}
        </div>
      )}
    </>
  )
  return (
    <article className={variant === 'shelf' ? 'card card--shelf' : 'card card--catalog'} role="listitem" aria-label={name}>
      {variant === 'shelf' ? (
        <>
          {tileNode}
          {body}
        </>
      ) : (
        <>
          {tileNode}
          <div className="card-body">{body}</div>
        </>
      )}
    </article>
  )
}
