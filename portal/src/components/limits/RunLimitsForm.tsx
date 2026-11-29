import { useState } from 'react'
import { Button, FormControl, Select, Stack, Text, TextInput } from '@primer/react'
import type { EffectiveRunLimits, RunLimitsValues } from '../../types'

/** What the form shows for a value left unset: what applies instead. */
function inherited(above: EffectiveRunLimits) {
  return {
    max_tool_calls: `${above.max_tool_calls}`,
    max_turn_seconds: `${above.max_turn_seconds}`,
    max_turn_tokens: above.max_turn_tokens === 0 ? 'No ceiling' : `${above.max_turn_tokens}`,
    detect_loops: above.detect_loops ? 'on' : 'off',
  }
}

function text(value: number | null): string {
  return value === null ? '' : String(value)
}

function numberOrNull(value: string): number | null {
  return value.trim() === '' ? null : Number(value)
}

/** Who last changed a set of limits, and when; nothing before anyone has. */
export function LastChanged({ by, at }: { by: string | null; at: string | null }) {
  if (!at) return <Text size="small">Not changed yet.</Text>
  return (
    <Text size="small">
      Last changed {new Date(at).toLocaleString()}
      {by ? ` by ${by}` : ''}. Every change is in the audit trail.
    </Text>
  )
}

/**
 * The four limits on one agent turn, each left empty to take the value
 * from the level above: an organisation's from the platform's, the
 * platform's from igni's defaults.
 */
export function RunLimitsForm({
  label,
  values,
  above,
  aboveName,
  saving,
  onSave,
}: {
  label: string
  values: RunLimitsValues
  above: EffectiveRunLimits
  aboveName: string
  saving: boolean
  onSave: (values: RunLimitsValues) => void
}) {
  const [calls, setCalls] = useState(text(values.max_tool_calls))
  const [seconds, setSeconds] = useState(text(values.max_turn_seconds))
  const [tokens, setTokens] = useState(text(values.max_turn_tokens))
  const [loops, setLoops] = useState(values.detect_loops === null ? '' : String(values.detect_loops))
  const shown = inherited(above)

  return (
    <form
      aria-label={label}
      onSubmit={(e) => {
        e.preventDefault()
        onSave({
          max_tool_calls: numberOrNull(calls),
          max_turn_seconds: numberOrNull(seconds),
          max_turn_tokens: numberOrNull(tokens),
          detect_loops: loops === '' ? null : loops === 'true',
        })
      }}
    >
      <Stack gap="normal">
        <Stack direction="horizontal" gap="normal" wrap="wrap">
          <FormControl>
            <FormControl.Label>Most tool calls in a turn</FormControl.Label>
            <TextInput type="number" min={1} value={calls} placeholder={shown.max_tool_calls} onChange={(e) => setCalls(e.target.value)} />
          </FormControl>
          <FormControl>
            <FormControl.Label>Longest turn (s)</FormControl.Label>
            <TextInput type="number" min={1} value={seconds} placeholder={shown.max_turn_seconds} onChange={(e) => setSeconds(e.target.value)} />
          </FormControl>
          <FormControl>
            <FormControl.Label>Most tokens in a turn</FormControl.Label>
            <TextInput type="number" min={0} value={tokens} placeholder={shown.max_turn_tokens} onChange={(e) => setTokens(e.target.value)} />
          </FormControl>
          <FormControl>
            <FormControl.Label>Stop a repeated call</FormControl.Label>
            <Select value={loops} onChange={(e) => setLoops(e.target.value)}>
              <Select.Option value="">{`As ${aboveName} (${shown.detect_loops})`}</Select.Option>
              <Select.Option value="true">On</Select.Option>
              <Select.Option value="false">Off</Select.Option>
            </Select>
          </FormControl>
        </Stack>
        <Text size="small">
          Empty: as {aboveName}. Tokens 0: no ceiling. A turn that reaches a limit stops, and the person is told why.
        </Text>
        <Stack direction="horizontal">
          <Button type="submit" disabled={saving}>
            Save
          </Button>
        </Stack>
      </Stack>
    </form>
  )
}
