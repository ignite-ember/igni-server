import { useState, type ReactNode } from 'react'

import type { VmProfile } from '../../types'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Select } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'

/**
 * A group's or app's own profile as a setting row, saved as it changes.
 * Giving internet access asks first and names who gets it: everyone in a
 * group, or the app.
 */
export function ProfilePickerRow({
  who,
  kind,
  value,
  profiles,
  label = who,
  hint,
  selectLabel = `Profile of ${who}`,
  disabled = false,
  error,
  onAssign,
}: {
  /** The group or app, by name. */
  who: string
  kind: 'group' | 'app'
  /** The profile it has now; null is the org default. */
  value: string | null
  profiles: VmProfile[]
  label?: ReactNode
  hint?: ReactNode
  selectLabel?: string
  disabled?: boolean
  /** Why the last change did not save, said in the row. */
  error?: ReactNode
  onAssign: (profileId: string | null) => Promise<unknown>
}) {
  const [saved, flash] = useSavedFlash()
  const [asking, setAsking] = useState<VmProfile | null>(null)
  const fallback = profiles.find((p) => p.is_default)
  const commit = (profileId: string | null) => onAssign(profileId).then(flash, () => undefined)
  const choose = (profileId: string | null) => {
    const next = profiles.find((p) => p.id === profileId) ?? fallback
    const current = profiles.find((p) => p.id === value) ?? fallback
    if (next?.internet && !current?.internet) setAsking(next)
    else void commit(profileId)
  }
  return (
    <>
      <SettingRow
        label={label}
        hint={hint}
        saved={saved}
        error={error}
        control={
          <Select aria-label={selectLabel} value={value ?? ''} disabled={disabled} onChange={(e) => choose(e.target.value || null)}>
            <option value="">{fallback ? `Org default (${fallback.name})` : 'Org default'}</option>
            {profiles
              .filter((p) => !p.is_default)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </Select>
        }
      />
      {asking && (
        <ConfirmDialog
          danger
          title={`Give ${who} internet access?`}
          confirmLabel="Give internet access"
          onConfirm={() => {
            const id = asking.is_default ? null : asking.id
            setAsking(null)
            void commit(id)
          }}
          onCancel={() => setAsking(null)}
          consequence={
            <p>
              {kind === 'group' ? `Everyone in ${who}` : who} gets a cloud workspace on {asking.name}, which can reach the internet, so code it
              runs may send data out. It applies the next time each workspace starts or wakes.
            </p>
          }
        />
      )}
    </>
  )
}
