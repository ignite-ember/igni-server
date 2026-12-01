/** Toasts stack bottom-right and leave on their own after a few seconds. */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { Button } from './Button'
import { Icon } from './Icon'
import { ToastContext, type ToastInput } from './toastContext'

interface Shown extends ToastInput {
  id: number
}

const LIFETIME_MS = 5000

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Shown[]>([])
  const next = useRef(1)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setToasts((all) => all.filter((t) => t.id !== id))
  }, [])

  const show = useCallback(
    (toast: ToastInput) => {
      const id = next.current++
      setToasts((all) => [...all.slice(-3), { ...toast, id }])
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), LIFETIME_MS),
      )
    },
    [dismiss],
  )

  useEffect(() => {
    const all = timers.current
    return () => all.forEach((t) => clearTimeout(t))
  }, [])

  return (
    <ToastContext.Provider value={show}>
      {children}
      {createPortal(
        <div className="ui-toasts" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className="ui-toast toast" data-tone={t.tone === 'danger' ? 'danger' : 'success'}>
              <Icon name={t.tone === 'danger' ? 'alert' : 'check'} />
              <div className="ui-toast-body">
                <strong>{t.title}</strong>
                {t.body && <div className="muted small">{t.body}</div>}
              </div>
              <Button variant="icon" size="sm" label="Dismiss" icon={<Icon name="close" />} onClick={() => dismiss(t.id)} />
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  )
}
