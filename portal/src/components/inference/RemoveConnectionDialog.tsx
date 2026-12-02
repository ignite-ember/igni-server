import type { RefObject } from 'react'

import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { countOf } from '../../utils/plural'

/** Removing takes a connection away from everyone it serves, so it asks first and says who. */
export function RemoveConnectionDialog({
  name,
  inFlight,
  own = false,
  busy,
  error,
  onConfirm,
  onCancel,
  returnFocusRef,
}: {
  /** What the connection is called, never its generated id. */
  name: string
  inFlight: number
  /** One organisation's own connection: only that organisation loses it. */
  own?: boolean
  busy: boolean
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  return (
    <ConfirmDialog
      danger
      title={`Remove ${name}?`}
      confirmLabel="Remove connection"
      busy={busy}
      error={error}
      onConfirm={onConfirm}
      onCancel={onCancel}
      returnFocusRef={returnFocusRef}
      consequence={
        <p>
          {own ? 'Your organisation stops getting answers from it at once.' : 'Every organisation on this server stops getting answers from it at once.'}{' '}
          {inFlight > 0 ? `${countOf(inFlight, 'request')} already running will finish.` : 'Nothing is running on it now.'} The
          machine or service itself is untouched, and you can add it again with the same address.
        </p>
      }
    />
  )
}
