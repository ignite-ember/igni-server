/**
 * What waits on you, as the app's notification rows: a hued badge, a
 * sentence, its category, and one button that names where it goes. Only
 * while something waits; otherwise one calm line.
 */

import { Link } from 'react-router-dom'

import { Icon, type IconName } from '../../ui/Icon'
import { HomeSkeleton } from './HomeSection'
import type { NeedItem } from './homeData'

const CATEGORY_ICON: Record<string, IconName> = {
  'Cloud workspaces': 'box',
  Extensions: 'puzzle',
  Platform: 'stack',
  Models: 'sparkle',
  Licence: 'docCheck',
  'This server': 'building',
  'Activity & compliance': 'scale',
  Team: 'person',
  'API keys': 'key',
}

function NeedRow({ item }: { item: NeedItem }) {
  const hue = item.tone === 'danger' ? 'var(--danger)' : 'var(--accent)'
  const actionClass = 'button button--secondary button--sm ncard-action'
  return (
    <li className="ncard ncard--row is-prominent home-need" style={{ '--ncard-hue': hue } as React.CSSProperties} data-tone={item.tone}>
      <span className="ncard-badge" aria-hidden="true">
        <Icon name={item.tone === 'danger' ? 'alert' : (CATEGORY_ICON[item.category] ?? 'info')} size={16} />
      </span>
      <div className="ncard-col home-need-col">
        <div className="home-need-text">
          <span className="ncard-title">{item.title}</span>
          {item.body && <span className="home-need-body">{item.body}</span>}
          <span className="ncard-meta">
            <span className="ncard-category">{item.tone === 'danger' ? 'Failing' : 'Needs you'}</span>
            <span>{item.category}</span>
          </span>
        </div>
        {item.action.href ? (
          <a className={actionClass} href={item.action.href} target="_blank" rel="noopener noreferrer">
            {item.action.label}
            <Icon name="external" size={12} />
          </a>
        ) : (
          <Link className={actionClass} to={item.action.to ?? '/'}>
            {item.action.label}
          </Link>
        )}
      </div>
    </li>
  )
}

interface NeedsYouProps {
  items: NeedItem[]
  /** Some source has not answered yet. */
  loading: boolean
  /** Sources that could not be read, in words ("extensions"). */
  unread: string[]
}

export function NeedsYou({ items, loading, unread }: NeedsYouProps) {
  const missed = unread.length > 0 && (
    <p className="home-need-missed small faint">Could not check {unread.join(', ')}. Refresh to try again.</p>
  )
  if (items.length === 0) {
    if (loading) return <HomeSkeleton rows={1} />
    return (
      <div className="home-calm">
        <p className="home-calm-line" data-testid="nothing-needs-you">
          <Icon name="check" size={14} />
          Nothing needs you
        </p>
        {missed}
      </div>
    )
  }
  return (
    <section className="home-needs" aria-labelledby="needs-you">
      <header className="home-needs-head">
        <h2 id="needs-you" className="home-needs-title">
          Needs you
        </h2>
        <span className="count-pill">{items.length}</span>
      </header>
      <ul className="home-need-list" aria-label="Needs you">
        {items.map((item) => (
          <NeedRow key={item.id} item={item} />
        ))}
      </ul>
      {missed}
    </section>
  )
}
