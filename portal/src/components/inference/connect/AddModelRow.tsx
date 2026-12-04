import { useState } from 'react'

import type { BackendKind } from '../../../types'
import { Button } from '../../../ui/Button'
import { Field } from '../../../ui/Field'
import { Icon } from '../../../ui/Icon'
import { TextInput } from '../../../ui/inputs'
import { StatusChip } from '../../../ui/StatusChip'
import { KINDS } from '../kinds'
import { type AddedModel, nameFromId, type RowProblem, testWords, withProviderId } from './modelChoice'
import '../inference.css'

/**
 * One model added by its ID, the way a provider that does not list its
 * models is set up: the ID (an Azure deployment's name), the name igni's
 * users will ask for, and Test, which sends it one request. A model that
 * did not pass is added only when the person says so; refused credentials
 * are never added anyway.
 */
export function AddModelRow({
  row,
  kind,
  onChange,
  onTest,
  onRemove,
  problem,
  showHints = true,
}: {
  row: AddedModel
  kind: BackendKind
  onChange: (row: AddedModel) => void
  onTest: () => void
  onRemove?: () => void
  /** Why it cannot be added yet, once adding was tried. */
  problem?: RowProblem | null
  showHints?: boolean
}) {
  const form = KINDS[kind]
  const [needsId, setNeedsId] = useState(false)
  const words = row.test ? testWords(row.test, kind) : null
  const failed = row.test !== null && row.test.outcome !== 'ok'
  const mayAddAnyway = row.test?.outcome !== 'ok' && row.test?.outcome !== 'bad_credentials'

  function test() {
    if (!row.providerId.trim()) {
      setNeedsId(true)
      return
    }
    onTest()
  }

  return (
    <div className="add-model-row" role="group" aria-label={row.providerId ? `Model ${row.providerId}` : 'New model'}>
      <div className="add-model-fields">
        <Field
          label={form.modelIdLabel}
          hint={showHints ? form.modelIdHint : undefined}
          error={needsId && !row.providerId.trim() ? `Enter the ${form.modelIdLabel.toLowerCase()} first.` : undefined}
          className="add-model-id"
        >
          <TextInput
            mono
            value={row.providerId}
            placeholder={form.modelIdPlaceholder}
            onChange={(e) => onChange(withProviderId(row, e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                test()
              }
            }}
          />
        </Field>
        <Field label="Name in igni" hint={showHints ? 'What people pick in igni.' : undefined} className="add-model-name">
          <TextInput
            value={row.name}
            placeholder={nameFromId(row.providerId) || 'same as the ID'}
            onChange={(e) => onChange({ ...row, name: e.target.value, nameEdited: e.target.value !== '' })}
          />
        </Field>
        <div className="add-model-actions">
          {/* Under no label of its own, level with the inputs beside it. */}
          <span className="ui-label" aria-hidden="true">
            &nbsp;
          </span>
          <div className="add-model-buttons">
            <Button onClick={test} busy={row.testing} aria-label={row.providerId ? `Test ${row.providerId}` : 'Test this model'}>
              Test
            </Button>
            {onRemove && (
              <Button variant="icon" label={row.providerId ? `Remove ${row.providerId}` : 'Remove this row'} icon={<Icon name="trash" />} onClick={onRemove} />
            )}
          </div>
        </div>
      </div>

      {words && row.test && (
        <div className="add-model-outcome" role="status">
          <StatusChip status={words.status}>{words.word}</StatusChip>
          {row.test.message && <p className="small muted">{row.test.message}</p>}
          {words.fix && <p className="small">{words.fix}</p>}
        </div>
      )}

      {row.addAnyway ? (
        <p className="help-line add-model-anyway">
          Added without a passing test.{' '}
          <button type="button" className="link-button" onClick={() => onChange({ ...row, addAnyway: false })}>
            Undo
          </button>
        </p>
      ) : (
        <>
          {problem && (
            <p className="ui-error" role="alert">
              {problem.message}
            </p>
          )}
          {row.providerId.trim() && mayAddAnyway && ((failed && !problem) || problem?.anyway) && (
            <div>
              <Button size="sm" variant="ghost" onClick={() => onChange({ ...row, addAnyway: true })}>
                Add anyway
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
