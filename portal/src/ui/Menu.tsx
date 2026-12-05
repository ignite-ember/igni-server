/** An overflow menu: keyboard navigable, closes on Escape or a click outside, never rendered empty. */

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { Icon, type IconName } from './Icon'
import { useFloating } from './useFloating'

export type MenuEntry =
  | {
      kind?: 'item'
      label: ReactNode
      /** Accessible name when the label is not plain text. */
      ariaLabel?: string
      description?: ReactNode
      icon?: IconName
      danger?: boolean
      onSelect?: () => void
      href?: string
      external?: boolean
      /** Makes the item a `menuitemradio`. */
      checked?: boolean
    }
  | { kind: 'divider' }
  | { kind: 'label'; label: ReactNode }

interface MenuProps {
  /** Renders the trigger; spread `props` onto a button. */
  trigger: (props: { ref: React.Ref<HTMLButtonElement>; onClick: () => void; 'aria-haspopup': 'menu'; 'aria-expanded': boolean; 'aria-controls'?: string }) => ReactNode
  items: MenuEntry[]
  label?: string
  placement?: 'end' | 'start' | 'up'
  block?: boolean
  /** Use this ref for the trigger, e.g. to return a dialog's focus to it. */
  triggerRef?: React.RefObject<HTMLButtonElement | null>
}

export function Menu({ trigger, items, label, placement = 'end', block = false, triggerRef: externalRef }: MenuProps) {
  const [open, setOpen] = useState(false)
  const ownRef = useRef<HTMLButtonElement>(null)
  const triggerRef = externalRef ?? ownRef
  const menuRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLSpanElement>(null)
  const id = useId()
  const actionable = items.filter((i) => i.kind === undefined || i.kind === 'item')
  // Drawn on the page's top layer, so a card or table that clips its overflow cannot cut it.
  const floating = useFloating(triggerRef, menuRef, open, {
    align: placement === 'start' ? 'start' : 'end',
    side: placement === 'up' ? 'above' : 'below',
    width: placement === 'up' ? 'exact' : 'auto',
  })

  // Focus waits until the menu is placed: a browser does not focus an element that is still hidden.
  const placed = open && floating.position === 'fixed'
  useEffect(() => {
    if (placed) menuRef.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()
  }, [placed])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  if (actionable.length === 0) return null

  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const list = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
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
    } else if (e.key === 'Home') {
      e.preventDefault()
      list[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      list[list.length - 1]?.focus()
    } else if (e.key === 'Tab') {
      close(false)
    }
  }

  const placementClass = placement === 'up' ? 'overflow-list menu menu--up' : placement === 'start' ? 'overflow-list menu menu--start' : 'overflow-list menu'

  return (
    <span ref={rootRef} className={block ? 'menu-anchor menu-anchor--block' : 'menu-anchor'}>
      {trigger({
        ref: triggerRef,
        onClick: () => setOpen((o) => !o),
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
      })}
      {open && createPortal(
        <div ref={menuRef} id={id} role="menu" aria-label={label} className={placementClass} style={floating} onKeyDown={onKeyDown}>
          {items.map((item, index) => {
            if (item.kind === 'divider') return <div key={index} role="separator" className="overflow-sep" />
            if (item.kind === 'label') return <div key={index} className="menu-label">{item.label}</div>
            const radio = item.checked !== undefined
            const inner = (
              <>
                {!radio && item.icon && <Icon name={item.icon} size={14} />}
                <span className="menu-item-text">
                  <span>{item.label}</span>
                  {item.description && <span className="menu-item-desc">{item.description}</span>}
                </span>
                {item.external && <Icon name="external" size={12} />}
                {/* The app's menus tick the chosen row at its far end. */}
                {radio && item.checked && <span className="menu-check"><Icon name="check" size={14} /></span>}
              </>
            )
            const className = item.danger ? 'overflow-item menu-item overflow-item-danger' : 'overflow-item menu-item'
            if (item.href) {
              return (
                <a
                  key={index}
                  role="menuitem"
                  tabIndex={-1}
                  className={className}
                  href={item.href}
                  aria-label={item.ariaLabel}
                  target={item.external ? '_blank' : undefined}
                  rel={item.external ? 'noopener noreferrer' : undefined}
                  onClick={() => close(false)}
                >
                  {inner}
                </a>
              )
            }
            return (
              <button
                key={index}
                type="button"
                role={radio ? 'menuitemradio' : 'menuitem'}
                aria-checked={radio ? item.checked : undefined}
                aria-label={item.ariaLabel}
                tabIndex={-1}
                className={className}
                onClick={() => {
                  close()
                  item.onSelect?.()
                }}
              >
                {inner}
              </button>
            )
          })}
        </div>,
        document.body,
      )}
    </span>
  )
}
