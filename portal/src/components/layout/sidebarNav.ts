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
  { id: 'home', items: [{ label: 'Home', path: 'dashboard', icon: 'home' }] },
  {
    id: 'people',
    title: 'People',
    items: [
      { label: 'Team', path: 'team', icon: 'person' },
      { label: 'Groups', path: 'groups', icon: 'stack' },
    ],
  },
  {
    id: 'ai',
    title: 'AI',
    items: [
      // Everyone sees whether the team's AI works; managing it is a server page.
      { label: 'Models', path: 'models', icon: 'sparkle' },
      { label: 'Apps', path: 'apps', icon: 'grid', adminOnly: true },
      { label: 'Agent limits', path: 'agent-limits', icon: 'gauge', adminOnly: true },
    ],
  },
  {
    id: 'cloud',
    title: 'Cloud workspaces',
    items: [
      { label: 'Profiles', path: 'vm-profiles', icon: 'box', adminOnly: true },
      // A member runs commands on, and sees the access of, their own workspace.
      { label: 'Run commands', path: 'vm-commands', icon: 'terminal' },
      { label: 'Background access', path: 'vm-credentials', icon: 'clockSync' },
    ],
  },
  {
    id: 'security',
    title: 'Security',
    items: [
      // Your access, handed to a program; an admin sees everybody's.
      { label: 'API keys', path: 'api-keys', icon: 'key' },
      // Every endpoint behind it is `require_admin`: hidden for a member rather than shown and refused.
      { label: 'Compliance', path: 'compliance', icon: 'scale', adminOnly: true },
    ],
  },
  {
    id: 'server',
    title: 'Server',
    caption: 'all organisations',
    superAdminOnly: true,
    items: [
      { label: 'Organisations', path: 'organisations', icon: 'building' },
      { label: 'Super admins', path: 'super-admins', icon: 'crown' },
      { label: 'Extensions', path: 'services', icon: 'puzzle' },
      { label: 'Model connections', path: 'inference', icon: 'plug' },
      { label: 'Server limits', path: 'cloud-limits', icon: 'meter' },
      { label: 'Licence', path: 'licence', icon: 'docCheck' },
    ],
  },
]

/** The sections this person sees, with the rows they may open. */
export function visibleSections(isOrgAdmin: boolean, isSuperAdmin: boolean): NavSection[] {
  return NAV_SECTIONS.filter((section) => !section.superAdminOnly || isSuperAdmin)
    .map((section) => ({ ...section, items: section.items.filter((item) => !item.adminOnly || isOrgAdmin) }))
    .filter((section) => section.items.length > 0)
}
