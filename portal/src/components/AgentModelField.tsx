import { useQuery } from '@tanstack/react-query'

import client from '../api/client'
import type { AvailableModels } from '../types'
import { Field } from '../ui/Field'
import { Select } from '../ui/inputs'

/**
 * Which model one agent runs against: a list, because adapter names are
 * whatever somebody passed to `--lora-modules` and typing one from memory
 * is how an agent ends up pointed at a model nothing serves. Empty means
 * the group's default, then the deployment's.
 */
export function AgentModelField({
  value,
  onChange,
  groupDefault,
  disabled = false,
  label = 'Model',
}: {
  value: string | null
  onChange: (model: string | null) => void
  /** The group's own default, shown as what "inherit" resolves to. */
  groupDefault?: string | null
  /** Read-only: the entry belongs to the group that holds what igni ships. */
  disabled?: boolean
  label?: string
}) {
  // The portal endpoint, not /chat/models: that one answers a portal
  // session 401, which the API client reads as an expired login.
  const modelsQuery = useQuery({
    queryKey: ['portal-inference-models'],
    queryFn: () => client.get<AvailableModels>('/portal/inference/models').then((r) => r.data),
    enabled: !disabled,
  })

  const served = modelsQuery.data?.models ?? []
  const models = value && !served.includes(value) ? [value, ...served] : served
  const inherited = groupDefault ? `Group default (${groupDefault})` : 'Group default'

  if (disabled) {
    return (
      <div className="ui-field">
        <span className="ui-label">{label}</span>
        <span className="small muted">{value ?? inherited}</span>
      </div>
    )
  }

  return (
    <Field
      label={label}
      hint={
        modelsQuery.isError
          ? 'Could not reach the model connections; the list may be incomplete.'
          : 'Falls back to the deployment default if the group sets none.'
      }
    >
      <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{inherited}</option>
        {models.map((model) => (
          <option key={model} value={model}>
            {model}
          </option>
        ))}
      </Select>
    </Field>
  )
}
