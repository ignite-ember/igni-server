/** Tabs as links (the e2e suite finds them by role "link"); the active one is a raised pill. */

import { Link } from 'react-router-dom'

export interface TabItem {
  id: string
  label: string
  to: string
  count?: number
}

export function Tabs({ items, current, label }: { items: TabItem[]; current: string; label: string }) {
  return (
    <nav className="tabs" aria-label={label}>
      {items.map((tab) => (
        <Link key={tab.id} to={tab.to} className="tab" aria-current={tab.id === current ? 'page' : undefined}>
          {tab.label}
          {tab.count !== undefined && <span className="count-pill">{tab.count}</span>}
        </Link>
      ))}
    </nav>
  )
}
