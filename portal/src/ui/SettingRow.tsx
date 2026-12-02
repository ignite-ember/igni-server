/** A setting as a row: what it is on the left, its control and the inline "Saved" on the right. */

import type { ReactNode } from 'react'

import { SavedTick } from './SavedTick'

export function SettingRow({ label, hint, control, saved = false, error }: { label: ReactNode; hint?: ReactNode; control: ReactNode; saved?: boolean; error?: ReactNode }) {
  return (
    <div className="setting-row">
      <div className="setting-row-text">
        <span className="setting-row-label">{label}</span>
        {hint && <span className="setting-row-hint">{hint}</span>}
        {error && (
          <span className="ui-error" role="alert">
            {error}
          </span>
        )}
      </div>
      <div className="setting-row-control">
        <SavedTick shown={saved} />
        {control}
      </div>
    </div>
  )
}
