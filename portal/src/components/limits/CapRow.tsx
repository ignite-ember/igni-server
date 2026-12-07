import { useState, type ReactNode } from 'react'

import { TextInput } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'

/** A number setting that commits when the field is left; empty commits null when `optional`, shown as `emptyLabel` (the field widens to fit a long one); above `max` is refused with the server's ceiling. */
export function CapRow({
  label,
  hint,
  initial,
  min,
  max = null,
  step,
  optional = false,
  emptyLabel = 'None',
  extra,
  disabled,
  aboveMessage,
  belowMessage,
  onCommit,
}: {
  label: string
  hint: ReactNode
  initial: number | null
  min: number
  /** The server's ceiling: a larger value is refused before it is sent. */
  max?: number | null
  step?: number
  optional?: boolean
  emptyLabel?: string
  extra?: ReactNode
  disabled?: boolean
  /** Said when a value above `max` is typed; the server's ceiling by default. */
  aboveMessage?: string
  /** Said when a value below `min` is typed. */
  belowMessage?: string
  onCommit: (value: number | null) => Promise<void>
}) {
  const start = initial === null ? '' : String(initial)
  const [value, setValue] = useState(start)
  const [committed, setCommitted] = useState(start)
  const [error, setError] = useState<string | null>(null)
  const [saved, flash] = useSavedFlash()
  const commit = async () => {
    if (value === committed) return
    if (value.trim() === '' && !optional) return setError('This one needs a value.')
    const next = value.trim() === '' ? null : Number(value)
    if (next !== null && (Number.isNaN(next) || next < min)) return setError(belowMessage ?? `At least ${min}.`)
    if (next !== null && max !== null && next > max) return setError(aboveMessage ?? `The server allows at most ${max}.`)
    setError(null)
    try {
      await onCommit(next)
      setCommitted(value)
      flash()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <SettingRow
      label={label}
      hint={hint}
      saved={saved}
      error={error}
      control={
        <>
          {extra}
          <TextInput
            type="number"
            aria-label={label}
            min={min}
            max={max ?? undefined}
            step={step}
            value={value}
            disabled={disabled}
            placeholder={optional ? emptyLabel : undefined}
            style={{ width: optional && emptyLabel.length > 14 ? `${emptyLabel.length + 5}ch` : 120 }}
            onChange={(e) => setValue(e.target.value)}
            onBlur={() => void commit()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commit()
            }}
          />
        </>
      }
    />
  )
}
