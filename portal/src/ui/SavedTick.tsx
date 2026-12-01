/** The inline "Saved" confirmation beside an instant-save control, announced politely. */

import { Icon } from './Icon'

export function SavedTick({ shown, label = 'Saved' }: { shown: boolean; label?: string }) {
  return (
    <span className="saved-tick" aria-live="polite">
      {shown && (
        <>
          <Icon name="check" size={12} />
          {label}
        </>
      )}
    </span>
  )
}
