import type { RefObject } from 'react'

import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { countOf } from '../../utils/plural'

/** Removing takes a connection away from every organisation, so it asks first and says so. */
export function RemoveConnectionDialog({
  id,
  inFlight,
  busy,
  error,
  onConfirm,
  onCancel,
  returnFocusRef,
}: {
  id: string
  inFlight: number
  busy: boolean
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  return (
    <ConfirmDialog
      danger
      title={`Remove ${id}?`}
      confirmLabel="Remove connection"
      busy={busy}
      error={error}
      onConfirm={onConfirm}
      onCancel={onCancel}
      returnFocusRef={returnFocusRef}
      consequence={
        <p>
          Every organisation on this server stops getting answers from it at once.{' '}
          {inFlight > 0 ? `${countOf(inFlight, 'request')} already running will finish.` : 'Nothing is running on it now.'} The
          machine or service itself is untouched, and you can add it again with the same address.
        </p>
      }
    />
  )
}
