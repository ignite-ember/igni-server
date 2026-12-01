/**
 * Agent limits as setting rows. Each row saves on its own (on leaving the
 * field, or at once for the switch-like choice) and shows "Saved" beside
 * it; an empty field means "use the default", which the hint spells out.
 */

import { useState } from 'react'

import type { EffectiveRunLimits, RunLimitsValues } from '../../types'
import { formatDay } from '../../ui/dates'
import { Select, TextInput } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'

type Key = keyof RunLimitsValues

function text(value: number | null): string {
  return value === null ? '' : String(value)
}

export function LastChanged({ by, at }: { by: string | null; at: string | null }) {
  if (!at) return null
  return (
    <p className="help-line">
      Last changed {formatDay(at)}
      {by ? ` by ${by}` : ''}. Every change is in the audit trail.
    </p>
  )
}

function NumberRow({
  label,
  hint,
  initial,
  min,
  onCommit,
}: {
  label: string
  hint: string
  initial: number | null
  min: number
  onCommit: (value: number | null) => Promise<void>
}) {
  const [value, setValue] = useState(text(initial))
  const [committed, setCommitted] = useState(text(initial))
  const [error, setError] = useState<string | null>(null)
  const [saved, flash] = useSavedFlash()
  const commit = async () => {
    if (value === committed) return
    const next = value.trim() === '' ? null : Number(value)
    if (next !== null && (!Number.isInteger(next) || next < min)) return setError(`Enter a whole number of at least ${min}, or leave it empty.`)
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
        <TextInput
          type="number"
          min={min}
          aria-label={label}
          value={value}
          placeholder="Default"
          style={{ width: 110 }}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void commit()
          }}
        />
      }
    />
  )
}

export function RunLimitsForm({
  label,
  values,
  above,
  aboveName,
  onSave,
}: {
  label: string
  values: RunLimitsValues
  above: EffectiveRunLimits
  /** What "default" means here: "the server" or "igni". */
  aboveName: string
  /** Saves the whole set; rejects with the reason when refused. */
  onSave: (values: RunLimitsValues) => Promise<void>
}) {
  // Only the four limits: the record it came in also carries caps and who changed it.
  const [current, setCurrent] = useState<RunLimitsValues>({
    max_tool_calls: values.max_tool_calls,
    max_turn_seconds: values.max_turn_seconds,
    max_turn_tokens: values.max_turn_tokens,
    detect_loops: values.detect_loops,
  })
  const [loopsSaved, flashLoops] = useSavedFlash()
  const [loopsError, setLoopsError] = useState<string | null>(null)
  const save = async (key: Key, value: number | boolean | null) => {
    const next = { ...current, [key]: value }
    await onSave(next)
    setCurrent(next)
  }
  const tokens = above.max_turn_tokens === 0 ? 'no limit' : String(above.max_turn_tokens)

  return (
    <div role="group" aria-label={label}>
      <NumberRow
        label="Max steps per answer"
        hint={`Steps are tool uses. Default: ${above.max_tool_calls} (${aboveName}).`}
        initial={values.max_tool_calls}
        min={1}
        onCommit={(v) => save('max_tool_calls', v)}
      />
      <NumberRow
        label="Max time per answer (seconds)"
        hint={`Default: ${above.max_turn_seconds} s (${aboveName}).`}
        initial={values.max_turn_seconds}
        min={1}
        onCommit={(v) => save('max_turn_seconds', v)}
      />
      <NumberRow
        label="Max tokens per answer"
        hint={`0 means no limit. Default: ${tokens} (${aboveName}).`}
        initial={values.max_turn_tokens}
        min={0}
        onCommit={(v) => save('max_turn_tokens', v)}
      />
      <SettingRow
        label="Stop if it repeats the same action"
        hint="Ends an answer that is stuck calling the same tool the same way."
        saved={loopsSaved}
        error={loopsError}
        control={
          <Select
            aria-label="Stop if it repeats the same action"
            style={{ width: 170 }}
            value={current.detect_loops === null ? '' : String(current.detect_loops)}
            onChange={async (e) => {
              const v = e.target.value === '' ? null : e.target.value === 'true'
              try {
                setLoopsError(null)
                await save('detect_loops', v)
                flashLoops()
              } catch (err) {
                setLoopsError(err instanceof Error ? err.message : String(err))
              }
            }}
          >
            <option value="">{`Default (${above.detect_loops ? 'on' : 'off'})`}</option>
            <option value="true">On</option>
            <option value="false">Off</option>
          </Select>
        }
      />
    </div>
  )
}
