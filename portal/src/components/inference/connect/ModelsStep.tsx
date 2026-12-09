import type { BackendKind, ConnectionCheck, ListedModel } from '../../../types'
import { Button } from '../../../ui/Button'
import { DetailSection } from '../../../ui/DetailSection'
import { Icon } from '../../../ui/Icon'
import { AddModelRow } from './AddModelRow'
import type { ModelsMode } from './connectionTest'
import { ListedModels } from './ListedModels'
import type { AddedModel, RowProblem } from './modelChoice'
import type { Provider } from './providers'

/**
 * The third step: the models the connection is added with. Ticked in what
 * the provider listed, with a row for any model the list does not show; or,
 * where the provider does not list, added one row at a time and tested.
 */
export function ModelsStep({
  mode,
  provider,
  kind,
  check,
  listed,
  selected,
  onSelect,
  rows,
  onAddRow,
  onChangeRow,
  onRemoveRow,
  onTestRow,
  problemOf,
  error,
  untestable,
}: {
  mode: ModelsMode
  provider: Provider
  kind: BackendKind
  check: ConnectionCheck | null
  listed: ListedModel[]
  selected: string[]
  onSelect: (selected: string[]) => void
  rows: AddedModel[]
  onAddRow: () => void
  onChangeRow: (row: AddedModel) => void
  onRemoveRow: (key: string) => void
  onTestRow: (key: string) => void
  problemOf: (row: AddedModel) => RowProblem | null
  error: string | null
  /** An own server added before it is up: its models cannot answer a test yet. */
  untestable: boolean
}) {
  const byId = mode === 'by-id'
  return (
    <DetailSection title="Models" description={descriptionOf(mode, provider, kind, untestable)}>
      {mode === 'listed' && check && (
        <ListedModels kind={kind} models={listed} detected={check.detected} selected={selected} onChange={onSelect} />
      )}
      {rows.length > 0 && (
        <div className="add-model-rows">
          {rows.map((row, index) => (
            <AddModelRow
              key={row.key}
              row={row}
              kind={kind}
              onChange={onChangeRow}
              onTest={() => onTestRow(row.key)}
              onRemove={byId && rows.length === 1 ? undefined : () => onRemoveRow(row.key)}
              problem={problemOf(row)}
              showHints={index === 0}
            />
          ))}
        </div>
      )}
      <div className="connection-test">
        <Button size="sm" variant="ghost" icon={<Icon name="plus" />} onClick={onAddRow}>
          {byId ? 'Add another model' : 'Add a model by ID'}
        </Button>
        {!byId && rows.length === 0 && <span className="small faint">For a model the list does not show.</span>}
      </div>
      {error && (
        <p className="ui-error" role="alert">
          {error}
        </p>
      )}
    </DetailSection>
  )
}

function descriptionOf(mode: ModelsMode, provider: Provider, kind: BackendKind, untestable: boolean): string {
  if (mode === 'listed') {
    return provider.id === 'own'
      ? 'Everything the server serves is ticked. Untick any that people should not use.'
      : 'Tick the models people can use. The others stay on the connection, to switch on later.'
  }
  if (untestable) return 'Add each model the server will serve, by its ID exactly as the server knows it.'
  switch (kind) {
    case 'azure_openai':
    case 'azure_anthropic':
      return 'Azure does not list a resource’s deployments here. Add each deployment by its name and test it.'
    case 'vertex_openai':
    case 'vertex_anthropic':
      return 'Vertex AI does not say which models a project can use. Add each one by its ID and test it.'
    default:
      return 'It does not list its models. Add each one by its ID and test it.'
  }
}
