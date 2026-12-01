import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { useAuth } from '../../auth/useAuth'
import { useOrg } from '../../auth/useOrg'
import { RankPip } from '../people/Insignia'
import type { UserMe } from '../../types'
import { Avatar } from '../../ui/Avatar'
import { Icon } from '../../ui/Icon'
import { Menu, type MenuEntry } from '../../ui/Menu'
import { useThemePreference } from '../../ui/useThemePreference'
import { DeleteAccountDialog } from '../account/DeleteAccountDialog'
import { resourceItems } from './sidebarResources'

/** The signed-in person at the sidebar's foot: their account, help, the theme, signing out. */
export function AccountMenu({ me, isLoading }: { me: UserMe | undefined; isLoading: boolean }) {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const { preference, setPreference } = useThemePreference()
  const { activeOrg } = useOrg()
  const [deleting, setDeleting] = useState(false)
  const anchorRef = useRef<HTMLButtonElement | null>(null)
  const displayName = me?.full_name || me?.email || ''

  const items: MenuEntry[] = [
    { label: 'Your account', icon: 'person', onSelect: () => navigate('/settings') },
    { kind: 'divider' },
    { kind: 'label', label: 'Help & docs' },
    ...resourceItems.map((r): MenuEntry => ({ label: r.label, icon: r.icon, href: r.href, external: true })),
    { kind: 'divider' },
    { kind: 'label', label: 'Theme' },
    { label: 'System', checked: preference === 'system', onSelect: () => setPreference('system') },
    { label: 'Light', checked: preference === 'light', onSelect: () => setPreference('light') },
    { label: 'Dark', checked: preference === 'dark', onSelect: () => setPreference('dark') },
    { kind: 'divider' },
    ...(me?.email ? [{ label: 'Delete account', icon: 'trash', danger: true, onSelect: () => setDeleting(true) } as MenuEntry] : []),
    { label: 'Sign out', icon: 'signOut', onSelect: logout },
  ]

  return (
    <>
      <Menu
        label="Account"
        placement="up"
        block
        triggerRef={anchorRef}
        items={items}
        trigger={(props) => (
          <button
            {...props}
            type="button"
            className="sidebar-row-button"
          >
            <span className="avatar-wrap">
              <Avatar name={displayName} />
              {me && <RankPip rank={me.is_super_admin ? 'super_admin' : activeOrg?.role === 'admin' ? 'admin' : 'member'} />}
            </span>
            <span className="sidebar-row-text">
              <span className="sidebar-row-title">{isLoading ? '' : displayName}</span>
              {me?.full_name && me.email && <span className="sidebar-row-meta">{me.email}</span>}
            </span>
            <span className="ui-visually-hidden">Account menu</span>
            <Icon name="chevronUpDown" />
          </button>
        )}
      />
      {deleting && me?.email && (
        <DeleteAccountDialog email={me.email} onClose={() => setDeleting(false)} returnFocusRef={anchorRef} />
      )}
    </>
  )
}
