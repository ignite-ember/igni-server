import { Link, useLocation } from 'react-router-dom'

import { useOrg } from '../../auth/useOrg'
import { useMe } from '../../hooks/useMe'
import { Icon } from '../../ui/Icon'
import { IgniLogo } from '../IgniLogo'
import { AccountMenu } from './AccountMenu'
import { Licensee } from './Licensee'
import { OrgMenu } from './OrgMenu'
import { visibleSections } from './sidebarNav'

/** Paths that light up a nav row besides its own (aliases and sub-pages). */
const ALSO_CURRENT: Record<string, string[]> = {
  'agent-limits': ['/run-limits'],
  compliance: ['/erasures'],
}

/**
 * The sidebar: org switcher on top, the sections, the account at the foot.
 *
 * Rows are real router links, so cmd-click, middle-click and "copy link"
 * all work.
 */
export function Sidebar() {
  const { activeOrg } = useOrg()
  const meQuery = useMe()
  const { pathname } = useLocation()
  const sections = visibleSections(activeOrg?.role === 'admin', meQuery.data?.is_super_admin === true)

  return (
    <aside className="sidebar">
      <Link to="/dashboard" className="sidebar-brand" aria-label="igni home">
        <IgniLogo size={22} label="" />
        <span className="sidebar-brand-name">igni</span>
      </Link>
      <div className="sidebar-org">
        <OrgMenu isSuperAdmin={meQuery.data?.is_super_admin === true} loading={meQuery.isLoading} />
      </div>
      <nav className="sidebar-scroll" aria-label="Main navigation">
        {sections.map((section) => (
          <div key={section.id}>
            {section.title && (
              <h2 className="sidebar-section" id={`nav-${section.id}`}>
                {section.title}
                {section.caption && <span className="sidebar-section-caption">{section.caption}</span>}
              </h2>
            )}
            <ul className="sidebar-list" aria-labelledby={section.title ? `nav-${section.id}` : undefined}>
              {section.items.map((item) => {
                const href = `/${item.path}`
                const current =
                  pathname === href ||
                  pathname.startsWith(`${href}/`) ||
                  (ALSO_CURRENT[item.path] ?? []).some((p) => pathname.startsWith(p))
                return (
                  <li key={item.path}>
                    <Link to={href} className="nav-row" aria-current={current ? 'page' : undefined}>
                      <Icon name={item.icon} />
                      {item.label}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="sidebar-foot">
        <Licensee />
        <AccountMenu me={meQuery.data} isLoading={meQuery.isLoading} />
      </div>
    </aside>
  )
}
