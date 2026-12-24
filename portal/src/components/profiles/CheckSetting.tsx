/** One yes-or-no setting of a profile: its checkbox, what it does under its name, and whatever turning it on adds. */

import { useId, type ReactNode } from 'react'

interface CheckSettingProps {
  label: string
  hint: ReactNode
  checked: boolean
  onChange: (next: boolean) => void
  children?: ReactNode
}

export function CheckSetting({ label, hint, checked, onChange, children }: CheckSettingProps) {
  const hintId = useId()
  return (
    <div className="check-setting">
      <label className="ui-check">
        <input type="checkbox" checked={checked} aria-describedby={hintId} onChange={(e) => onChange(e.target.checked)} />
        <span>{label}</span>
      </label>
      <div className="check-setting-body">
        <p className="help-line" id={hintId}>
          {hint}
        </p>
        {children}
      </div>
    </div>
  )
}
