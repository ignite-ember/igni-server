import type { BackendKind } from '../../../types'
import { DetailSection } from '../../../ui/DetailSection'
import { TextInput } from '../../../ui/inputs'
import { Switch } from '../../../ui/Switch'
import { type Column, Table } from '../../../ui/Table'
import { servesClaudeKind } from '../modelSettings'
import { INHERITED, MAX_CONCURRENT_BOUND, MAX_OUTPUT_TOKENS_BOUND, type ModelSettingsDraft, modelRowProblem } from '../nodeDraft'
import '../inference.css'

/**
 * What each model the connection is added with takes for itself: switched
 * on or off, its longest reply, its requests at a time and, on Claude, how
 * long its prompt cache lives. Anything left empty takes the connection's
 * default, which its page sets once the connection is added. A model that
 * sets nothing is sent with no entry at all.
 */
export function ModelSettingsStep({
  kind,
  models,
  settings,
  onChange,
  maxConcurrent,
  showProblems,
}: {
  kind: BackendKind
  /** The models being added, by the name igni's users ask for. */
  models: string[]
  settings: Record<string, ModelSettingsDraft>
  onChange: (model: string, change: Partial<ModelSettingsDraft>) => void
  /** The connection's requests at a time, which no model of it may exceed. */
  maxConcurrent: number
  /** Say what is wrong with a row, once adding was tried. */
  showProblems: boolean
}) {
  if (models.length === 0) return null
  const rowOf = (model: string) => settings[model] ?? INHERITED
  const columns: Column<string>[] = [
    { key: 'model', header: 'Model', width: '34%', render: (model) => <span className="mono">{model}</span> },
    {
      key: 'enabled',
      header: 'On',
      width: '72px',
      render: (model) => (
        <Switch
          label={`${model} switched on`}
          checked={rowOf(model).enabled !== false}
          // Switched on, a model that sets nothing else is left out of the settings sent.
          onChange={(next) => onChange(model, { enabled: next ? null : false })}
        />
      ),
    },
    {
      key: 'maxOutputTokens',
      header: 'Max output tokens',
      width: '160px',
      render: (model) => (
        <TextInput
          type="number"
          min={1}
          max={MAX_OUTPUT_TOKENS_BOUND}
          aria-label={`Max output tokens for ${model}`}
          placeholder="not set"
          value={rowOf(model).maxOutputTokens}
          onChange={(e) => onChange(model, { maxOutputTokens: e.currentTarget.value })}
        />
      ),
    },
    {
      key: 'maxConcurrent',
      header: 'Requests at a time',
      width: '160px',
      render: (model) => (
        <TextInput
          type="number"
          min={1}
          max={Math.min(MAX_CONCURRENT_BOUND, maxConcurrent)}
          aria-label={`Requests at a time for ${model}`}
          placeholder={String(maxConcurrent)}
          value={rowOf(model).maxConcurrent}
          onChange={(e) => onChange(model, { maxConcurrent: e.currentTarget.value })}
        />
      ),
    },
  ]
  if (servesClaudeKind(kind)) {
    columns.push({
      key: 'promptCacheTtl',
      header: 'Prompt cache for an hour',
      width: '150px',
      render: (model) => (
        <Switch
          label={`Keep the prompt cache for an hour for ${model}`}
          checked={rowOf(model).promptCacheTtl === '1h'}
          onChange={(next) => onChange(model, { promptCacheTtl: next ? '1h' : '5m' })}
        />
      ),
    })
  }
  return (
    <DetailSection
      title="Each model's own settings"
      description="What each model takes for itself. Anything left empty takes the connection's default, set on its page once it is added."
    >
      <Table
        label="Each model's own settings"
        rows={models}
        rowKey={(model) => model}
        columns={columns}
        expanded={
          showProblems
            ? (model) => {
                const problem = modelRowProblem(model, rowOf(model), maxConcurrent)
                return problem ? (
                  <p className="ui-error" role="alert">
                    {problem}
                  </p>
                ) : null
              }
            : undefined
        }
      />
    </DetailSection>
  )
}
