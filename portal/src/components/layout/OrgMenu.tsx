import { useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { useOrg } from '../../auth/useOrg'
import { Avatar } from '../../ui/Avatar'
import { Icon } from '../../ui/Icon'
import { Menu, type MenuEntry } from '../../ui/Menu'
import { DeleteOrgDialog } from '../org/DeleteOrgDialog'
import type { OrganisationPageState } from '../org/organisationPageState'

/** The one confirmation the switcher asks: deleting the active organisation. */
type OrgDialog = { kind: 'delete'; id: string; name: string }

/** The org switcher at the top of the sidebar: pick the active organisation, and an admin's org actions. */
export function OrgMenu({ isSuperAdmin, loading = false }: { isSuperAdmin: boolean; loading?: boolean }) {
  const { activeOrg, organizations, switchOrg } = useOrg()
  const [dialog, setDialog] = useState<OrgDialog | null>(null)
  const navigate = useNavigate()
  const location = useLocation()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const close = () => setDialog(null)

  const items: MenuEntry[] = organizations.map((org) => ({
    label: org.display_name,
    description: org.role === 'admin' ? 'Admin' : 'Member',
    checked: org.id === activeOrg?.id,
    onSelect: () => switchOrg(org.id),
  }))
  if (activeOrg?.role === 'admin') {
    items.push(
      { kind: 'divider' },
      { kind: 'label', label: activeOrg.display_name },
      {
        label: 'Rename',
        icon: 'pencil',
        // The organisation's own page, with its name ready to change; Escape comes back here.
        onSelect: () =>
          navigate(`/organisations/${activeOrg.id}`, {
            state: { from: `${location.pathname}${location.search}`, rename: true } satisfies OrganisationPageState,
          }),
      },
      { label: 'Delete', icon: 'trash', danger: true, onSelect: () => setDialog({ kind: 'delete', id: activeOrg.id, name: activeOrg.display_name }) },
    )
  }
  // Organisations are created by super admins only; people join them by invitation.
  if (isSuperAdmin) items.push({ kind: 'divider' }, { label: 'Create organisation', icon: 'plus', onSelect: () => navigate('/organisations/new') })

  const name = activeOrg?.display_name ?? (loading ? '' : 'No organisation')
  const button = (props: Parameters<Parameters<typeof Menu>[0]['trigger']>[0]) => (
    <button
      {...props}
      type="button"
      className="sidebar-row-button"
    >
      <Avatar name={name || ' '} square />
      <span className="sidebar-row-text">
        <span className="sidebar-row-title">{name}</span>
        <span className="sidebar-row-meta">{activeOrg ? (activeOrg.role === 'admin' ? 'Admin' : 'Member') : loading ? '' : 'Not in one yet'}</span>
      </span>
      {/* Named by what it shows, then what it does (WCAG 2.5.3). */}
      <span className="ui-visually-hidden">Switch organization</span>
      <Icon name="chevronUpDown" />
    </button>
  )

  return (
    <>
      {items.length > 0 ? (
        <Menu label="Organisations" placement="start" block items={items} trigger={button} triggerRef={anchorRef} />
      ) : (
        button({ ref: anchorRef, onClick: () => undefined, 'aria-haspopup': 'menu', 'aria-expanded': false })
      )}

      {dialog?.kind === 'delete' && (
        <DeleteOrgDialog orgId={dialog.id} orgName={dialog.name} onClose={close} returnFocusRef={anchorRef} />
      )}
    </>
  )
}
