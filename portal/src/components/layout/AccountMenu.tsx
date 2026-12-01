import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { useAuth } from '../../auth/useAuth'
import { useOrg } from '../../auth/useOrg'
import { RankPip } from '../people/Insignia'
import type { UserMe } from '../../types'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'
import { Monogram } from '../../ui/Monogram'
import type { ThemePreference } from '../../ui/themePreference'
import { useThemePreference } from '../../ui/useThemePreference'
import { DeleteAccountDialog } from '../account/DeleteAccountDialog'
import { resourceItems } from './sidebarResources'

const NEXT_THEME: Record<ThemePreference, ThemePreference> = { system: 'light', light: 'dark', dark: 'system' }

/** Half sun, half moon: the app's "auto" glyph. */
function AutoIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="4.2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 3.8a4.2 4.2 0 0 0 0 8.4z" fill="currentColor" />
      <path d="M8 1.2v1.2M8 13.6v1.2M1.2 8h1.2M13.6 8h1.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

/** The app's ThemeToggle: one button that cycles system → light → dark. */
function ThemeToggle() {
  const { preference, setPreference } = useThemePreference()
  const next = NEXT_THEME[preference]
  const label = `Theme: ${preference} · click for ${next}`
  return (
    <button type="button" role="menuitem" tabIndex={-1} className="theme-toggle" title={label} aria-label={label} onClick={() => setPreference(next)}>
      {preference === 'light' ? <Icon name="sun" size={14} /> : preference === 'dark' ? <Icon name="moon" size={14} /> : <AutoIcon />}
    </button>
  )
}

/**
 * The account chip at the sidebar's foot and the menu that rises out of it:
 * the app's AccountChip and AccountMenu (who is signed in, Appearance, then
 * the portal's own rows, and signing out as the kit's button).
 */
export function AccountMenu({ me, isLoading }: { me: UserMe | undefined; isLoading: boolean }) {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const { activeOrg } = useOrg()
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const chipRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const displayName = me?.full_name || me?.email || ''
  const orgName = activeOrg?.display_name ?? me?.org_display_name

  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [open])

  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) chipRef.current?.focus()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const list = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const at = list.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      list[(at + 1) % list.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      list[(at - 1 + list.length) % list.length]?.focus()
    } else if (e.key === 'Tab') {
      close(false)
    }
  }

  /** A row's action: the menu closes first, and focus goes where the action takes it. */
  const choose = (run: () => void) => {
    setOpen(false)
    run()
  }

  return (
    <>
      <button ref={chipRef} type="button" className="chip account-chip" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="avatar-wrap">
          <Monogram name={displayName} />
          {me && <RankPip rank={me.is_super_admin ? 'super_admin' : activeOrg?.role === 'admin' ? 'admin' : 'member'} />}
        </span>
        <span className="chip-identity">
          <span className="chip-label">{isLoading ? '' : displayName}</span>
          {me?.full_name && me.email && <span className="chip-sub">{me.email}</span>}
        </span>
        <span className="ui-visually-hidden">Account menu</span>
        <Icon name="chevronUp" size={9} />
      </button>
      {open && (
        <>
          <div className="account-menu-backdrop" onClick={() => close(false)} />
          <div ref={menuRef} role="menu" aria-label="Account" className="dropdown account-menu" onKeyDown={onKeyDown}>
            {me && (
              <>
                <div className="popup-item account-menu-who">
                  <span className="desc">
                    Signed in as <span className="account-menu-name">{displayName}</span>
                    {orgName ? ` · ${orgName}` : ''}
                  </span>
                  {me.email && me.email !== displayName && <span className="desc account-menu-email">{me.email}</span>}
                </div>
                <div className="account-menu-sep" role="separator" />
              </>
            )}
            <div className="popup-item account-menu-theme">
              <span className="account-menu-label">Appearance</span>
              <ThemeToggle />
            </div>
            <div className="account-menu-sep" role="separator" />
            <button type="button" role="menuitem" tabIndex={-1} className="popup-item overflow-item" onClick={() => choose(() => navigate('/settings'))}>
              <Icon name="person" size={14} />
              Your account
            </button>
            {resourceItems.map((r) => (
              <a
                key={r.href}
                role="menuitem"
                tabIndex={-1}
                className="popup-item overflow-item"
                href={r.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => close(false)}
              >
                <Icon name={r.icon} size={14} />
                <span className="account-menu-link">{r.label}</span>
                <Icon name="external" size={12} />
              </a>
            ))}
            {me?.email && (
              <button type="button" role="menuitem" tabIndex={-1} className="popup-item overflow-item overflow-item-danger" onClick={() => choose(() => setDeleting(true))}>
                <Icon name="trash" size={14} />
                Delete account
              </button>
            )}
            <div className="account-menu-sep" role="separator" />
            <Button variant="secondary" size="sm" block role="menuitem" tabIndex={-1} onClick={() => choose(logout)}>
              Sign out
            </Button>
          </div>
        </>
      )}
      {deleting && me?.email && <DeleteAccountDialog email={me.email} onClose={() => setDeleting(false)} returnFocusRef={chipRef} />}
    </>
  )
}
