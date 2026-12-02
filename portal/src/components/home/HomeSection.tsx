/**
 * One section of Home: a filled card with a quiet uppercase head, a link
 * to the page that has the rest, and calm loading, error and empty states,
 * so a slow or failing endpoint costs this card and nothing else.
 */

import { useId, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Icon } from '../../ui/Icon'

interface HomeSectionProps {
  title: string
  /** "Open Team" → /team: where the rest of it lives. */
  link?: { label: string; to: string }
  /** Controls beside the link (the You / Team toggle). */
  actions?: ReactNode
  loading?: boolean
  /** Set when the section's own read failed: it says so and offers a retry. */
  error?: { what: string; retry: () => void } | null
  /** Shown instead of the body when there is nothing to show yet. */
  empty?: ReactNode
  className?: string
  children?: ReactNode
}

export function HomeSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="home-skeleton" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} className="home-skeleton-bar" style={{ width: `${88 - i * 18}%` }} />
      ))}
    </div>
  )
}

export function HomeError({ what, retry }: { what: string; retry: () => void }) {
  return (
    <p className="home-error" role="alert">
      <Icon name="alert" size={14} />
      <span>Could not load {what}.</span>
      <button type="button" className="link-button" onClick={retry}>
        Try again
      </button>
    </p>
  )
}

export function HomeSection({ title, link, actions, loading, error, empty, className, children }: HomeSectionProps) {
  const id = useId()
  let body: ReactNode = children
  if (error) body = <HomeError what={error.what} retry={error.retry} />
  else if (loading) body = <HomeSkeleton />
  else if (empty) body = <div className="home-empty">{empty}</div>
  return (
    <section className={['detail-section', 'home-section', className].filter(Boolean).join(' ')} aria-labelledby={id}>
      <div className="detail-section-head">
        <h2 className="detail-section-title" id={id}>
          {title}
        </h2>
        {actions}
        {link && (
          <Link className="home-section-link" to={link.to}>
            {link.label}
            <Icon name="chevronRight" size={12} />
          </Link>
        )}
      </div>
      {body}
    </section>
  )
}

/** A big number with its label under it; a link when it has a page. */
export function Stat({ value, label, to, hint }: { value: ReactNode; label: string; to?: string; hint?: string }) {
  const inner = (
    <>
      <span className="home-stat-value">{value}</span>
      <span className="home-stat-label">{label}</span>
      {hint && <span className="home-stat-hint">{hint}</span>}
    </>
  )
  return to ? (
    <Link className="home-stat home-stat--link" to={to}>
      {inner}
    </Link>
  ) : (
    <div className="home-stat">{inner}</div>
  )
}

/** A part of a section this server is too old to answer: said once, calmly, with no retry. */
export function HomeUnavailable({ what }: { what: string }) {
  return (
    <p className="home-unavailable muted small">
      {what}: not available on this server version.
    </p>
  )
}
