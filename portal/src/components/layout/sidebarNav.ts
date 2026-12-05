/**
 * The sidebar's sections, as data, and who sees which.
 *
 * Kept out of `Sidebar.tsx` because a component module that exports a
 * constant breaks fast refresh (`react-refresh/only-export-components`).
 */

import type { IconName } from '../../ui/Icon'

export interface NavItem {
  label: string
  /** Route path, without the leading slash. */
  path: string
  icon: IconName
  /** Shown only to an admin of the active organisation. */
  adminOnly?: boolean
  /** An `adminOnly` row a super admin sees too, whatever their role here: they may decide in any organisation. */
  superAdminToo?: boolean
  /** Lit for its own path only, not the pages under it. */
  exact?: boolean
  /** Other paths whose pages are this row's (without the leading slash). */
  owns?: string[]
}

export interface NavSection {
  id: string
  /** None for the top row (Home). */
  title?: string
  /** A faint note beside the title ("all organisations"). */
  caption?: string
  items: NavItem[]
  /** The whole section is a super admin's. */
  superAdminOnly?: boolean
}

export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'org',
    items: [
      { label: 'Home', path: 'dashboard', icon: 'home' },
      { label: 'Team', path: 'team', icon: 'person' },
      { label: 'Groups', path: 'groups', icon: 'people' },
      // Everyone sees whether the team's AI works; managing it is a server page.
      // A connection's pages live under inference/nodes/: they are this organisation's.
      { label: 'Models & limits', path: 'models', icon: 'sparkle', owns: ['inference/nodes'] },
      { label: 'Apps', path: 'apps', icon: 'grid', adminOnly: true },
      // What the server offers and which of it this organisation enables: this organisation only, for a super admin too.
      { label: 'Extensions', path: 'extensions', icon: 'puzzle', adminOnly: true, superAdminToo: true },
      // A member runs commands on, and sees the background access of, their own workspace.
      { label: 'Cloud workspaces', path: 'cloud-workspaces', icon: 'box' },
      // Every endpoint behind it is `require_admin`: hidden for a member rather than shown and refused.
      { label: 'Activity & compliance', path: 'compliance', icon: 'scale', adminOnly: true },
    ],
  },
  {
    id: 'server',
    title: 'Server',
    caption: 'All organisations',
    superAdminOnly: true,
    items: [
      { label: 'Organisations', path: 'organisations', icon: 'building' },
      { label: 'Super admins', path: 'super-admins', icon: 'crown' },
      // Registrations, approval and revoking for every organisation, priority and licence; each organisation's own decision is its Extensions row.
      { label: 'All extensions', path: 'services', icon: 'shield' },
      // The cloud's own components (Fleet's gateway, node agents): they serve every organisation, offered to none.
      { label: 'Platform', path: 'platform', icon: 'stack' },
      // Every organisation's connections, read-only; the org row of the same name is where one is managed.
      { label: 'All models & limits', path: 'inference', icon: 'plug', exact: true },
      // The only place a command reaches every organisation; an org's Commands tab stays within it.
      { label: 'Run across organisations', path: 'server-commands', icon: 'terminal' },
    ],
  },
]

/** Whether a row is the page shown: its own path and pages under it, or a path it owns. */
export function navRowCurrent(item: NavItem, pathname: string): boolean {
  const own = `/${item.path}`
  if (pathname === own) return true
  if (!item.exact && pathname.startsWith(`${own}/`)) return true
  return (item.owns ?? []).some((path) => pathname === `/${path}` || pathname.startsWith(`/${path}/`))
}

/** The sections this person sees, with the rows they may open. */
export function visibleSections(isOrgAdmin: boolean, isSuperAdmin: boolean): NavSection[] {
  return NAV_SECTIONS.filter((section) => !section.superAdminOnly || isSuperAdmin)
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !item.adminOnly || isOrgAdmin || (item.superAdminToo === true && isSuperAdmin)),
    }))
    .filter((section) => section.items.length > 0)
}
