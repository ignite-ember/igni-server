import { useState, type ReactNode } from 'react'

import type { VmProfile } from '../../types'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Select } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'

/**
 * A group's or app's own profile as a setting row, saved as it changes.
 * Giving internet access, or an app's users a terminal, asks first and
 * names who gets it: everyone in a group, or the app.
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
  const [asking, setAsking] = useState<{ profile: VmProfile; internet: boolean; terminal: boolean } | null>(null)
  const fallback = profiles.find((p) => p.is_default)
  const commit = (profileId: string | null) => onAssign(profileId).then(flash, () => undefined)
  const choose = (profileId: string | null) => {
    const next = profiles.find((p) => p.id === profileId) ?? fallback
    const current = profiles.find((p) => p.id === value) ?? fallback
    const internet = next?.internet === true && !current?.internet
    // The org default never gives an app's users a terminal, so only a profile of the app's own can.
    const hasTerminal = value !== null && current?.terminal === true
    const terminal = kind === 'app' && profileId !== null && next?.terminal === true && !hasTerminal
    if (next && (internet || terminal)) setAsking({ profile: next, internet, terminal })
    else void commit(profileId)
  }
  const grant = asking && [asking.internet && 'internet access', asking.terminal && 'a terminal'].filter(Boolean).join(' and ')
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
          title={`Give ${who} ${grant}?`}
          confirmLabel={`Give ${grant}`}
          onConfirm={() => {
            const id = asking.profile.is_default ? null : asking.profile.id
            setAsking(null)
            void commit(id)
          }}
          onCancel={() => setAsking(null)}
          consequence={
            <p>
              {kind === 'group' ? `Everyone in ${who}` : who} gets a cloud workspace on {asking.profile.name}
              {asking.internet && ', which can reach the internet, so code it runs may send data out. It applies the next time each workspace starts or wakes'}
              .{asking.terminal && ' Its users can open a terminal there and run any command.'}
            </p>
          }
        />
      )}
    </>
  )
}
