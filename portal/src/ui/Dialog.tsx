/** A modal: focus moves in and is kept there, Escape and the scrim close it, focus goes back after. */

import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export interface DialogProps {
  title: ReactNode
  onClose: () => void
  children?: ReactNode
  /** The actions row, right-aligned. */
  footer?: ReactNode
  /** `alertdialog` for a confirmation. */
  role?: 'dialog' | 'alertdialog'
  /** Where focus starts; otherwise the first field, then the first button. */
  initialFocusRef?: RefObject<HTMLElement | null>
  /** Where focus returns; otherwise whatever had it before. */
  returnFocusRef?: RefObject<HTMLElement | null>
  /** Wrap the body and footer in a form that submits with `onSubmit`. */
  onSubmit?: () => void
  /** While busy, Escape and the scrim do not close. */
  busy?: boolean
}

export function Dialog({ title, onClose, children, footer, role = 'dialog', initialFocusRef, returnFocusRef, onSubmit, busy }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const closeRef = useRef(onClose)
  const busyRef = useRef(busy)
  useEffect(() => {
    closeRef.current = onClose
    busyRef.current = busy
  })

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const returnTo = returnFocusRef?.current ?? previous
    const root = ref.current
    if (root) {
      const start =
        initialFocusRef?.current ??
        root.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), select:not([disabled])') ??
        root.querySelector<HTMLElement>(FOCUSABLE) ??
        root
      start.focus()
    }
    return () => returnTo?.focus?.()
    // Focus is placed once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (!busyRef.current) closeRef.current()
      return
    }
    if (e.key !== 'Tab' || !ref.current) return
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const content = (
    <>
      {children !== undefined && <div className="dialog-body">{children}</div>}
      {footer && <div className="dialog-actions">{footer}</div>}
    </>
  )

  return createPortal(
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busyRef.current) closeRef.current()
      }}
    >
      <div ref={ref} className="dialog" role={role} aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 className="dialog-title" id={titleId}>
          {title}
        </h2>
        {onSubmit ? (
          <form
            className="form-stack"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              onSubmit()
            }}
          >
            {content}
          </form>
        ) : (
          content
        )}
      </div>
    </div>,
    document.body,
  )
}
