/** Each model a connection serves, one row each: its own switches and limits, blank taking the connection's. */

import type { KeyboardEvent } from 'react'

import { Switch } from '../../ui/Switch'
import { type Column, Table } from '../../ui/Table'
import { TextInput } from '../../ui/inputs'
import {
  type ConnectionDefaults,
  inheritedConcurrency,
  inheritedMaxOutput,
  INHERITED,
  MAX_OUTPUT_TOKENS_BOUND,
  type ModelSettingsDraft,
} from './nodeDraft'

interface ModelSettingsTableProps {
  models: string[]
  settings: Record<string, ModelSettingsDraft>
  defaults: ConnectionDefaults
  /** A row changed; absent renders the table read-only. */
  onChange?: (model: string, change: Partial<ModelSettingsDraft>) => void
  /** A number typed is done with: left, or Enter pressed. */
  onCommit?: () => void
  disabled?: boolean
}

export function ModelSettingsTable({ models, settings, defaults, onChange, onCommit, disabled }: ModelSettingsTableProps) {
  const rowOf = (model: string) => settings[model] ?? INHERITED
  const accepts = (row: ModelSettingsDraft) => row.multimodal ?? defaults.multimodal
  const commitOnEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') onCommit?.()
  }

  const number = (model: string, field: 'maxOutputTokens' | 'maxConcurrent', label: string, placeholder: string, max: number) => {
    const typed = rowOf(model)[field]
    if (!onChange) return typed ? <span>{typed}</span> : <span className="muted">{placeholder}</span>
    return (
      <TextInput
        type="number"
        min={1}
        max={max}
        aria-label={`${label} for ${model}`}
        placeholder={placeholder}
        value={typed}
        disabled={disabled}
        style={{ width: '100%' }}
        onChange={(e) => onChange(model, { [field]: e.target.value })}
        onBlur={() => onCommit?.()}
        onKeyDown={commitOnEnter}
      />
    )
  }

  const columns: Column<string>[] = [
    { key: 'model', header: 'Model', width: '32%', render: (model) => <span title={model}>{model}</span> },
    {
      key: 'enabled',
      header: 'Enabled',
      width: '13%',
      render: (model) => {
        const on = rowOf(model).enabled !== false
        if (!onChange) return <span>{on ? 'On' : 'Off'}</span>
        // On is the default: switched back on, the model follows the connection again.
        return (
          <Switch
            label={`${model} enabled`}
            checked={on}
            disabled={disabled}
            onChange={(next) => onChange(model, { enabled: next ? null : false })}
          />
        )
      },
    },
    {
      key: 'multimodal',
      header: 'Accepts images',
      width: '15%',
      render: (model) => {
        const row = rowOf(model)
        if (!onChange) return <span>{accepts(row) ? 'Yes' : 'No'}</span>
        // Set to the connection's own value, the model follows the connection again.
        return (
          <Switch
            label={`${model} accepts images`}
            checked={accepts(row)}
            disabled={disabled}
            onChange={(next) => onChange(model, { multimodal: next === defaults.multimodal ? null : next })}
          />
        )
      },
    },
    {
      key: 'max-output',
      header: 'Max output tokens',
      width: '22%',
      render: (model) => number(model, 'maxOutputTokens', 'Max output tokens', inheritedMaxOutput(defaults), MAX_OUTPUT_TOKENS_BOUND),
    },
    {
      key: 'concurrency',
      header: 'Requests at a time',
      width: '18%',
      render: (model) =>
        number(model, 'maxConcurrent', 'Requests at a time', inheritedConcurrency(defaults), defaults.maxConcurrent),
    },
  ]

  return <Table label="Models" columns={columns} rows={models} rowKey={(model) => model} />
}
