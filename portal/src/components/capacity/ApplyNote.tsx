/** A "Running at once" section's line about the cloud applying it: an old Fleet, or saved and applying. */

import { applyNote } from './capacityText'
import type { CapacityApplied } from './types'

export function ApplyNote({ applied }: { applied: CapacityApplied | undefined }) {
  const note = applyNote(applied)
  if (!note) return null
  return (
    <p className="help-line" role="status">
      {note}
    </p>
  )
}
