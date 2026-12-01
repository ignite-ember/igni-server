/** An on/off control that applies at once: orange when on, with the "Saved" tick beside it. */

import { SavedTick } from './SavedTick'

interface SwitchProps {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  /** Show the visible label beside the switch; otherwise it only names it. */
  showLabel?: boolean
  disabled?: boolean
  saved?: boolean
}

export function Switch({ checked, onChange, label, showLabel = false, disabled, saved = false }: SwitchProps) {
  return (
    <span className="switch-row">
      <button
        type="button"
        role="switch"
        className="ui-switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      />
      {showLabel && <span aria-hidden="true">{label}</span>}
      <SavedTick shown={saved} />
    </span>
  )
}
