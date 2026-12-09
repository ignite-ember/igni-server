import { useState } from 'react'

import client from '../../../api/client'
import { formRefusalOf } from '../../../api/refusal'
import type { ModelTestResult, PinnedNode } from '../../../types'
import { Button } from '../../../ui/Button'
import { DetailSection } from '../../../ui/DetailSection'
import { foundModels } from '../modelSettings'
import { AddModelRow } from './AddModelRow'
import { type AddedModel, nameFromId, newRow, type RowProblem, rowProblem } from './modelChoice'
import '../inference.css'

/**
 * A model the provider's listing does not show, added to a saved
 * connection by its ID: the same row as on the add page, tested with the
 * connection's stored address and credentials before it is added.
 */
export function AddSavedModel({
  node,
  params,
  saving,
  onAdd,
  onCancel,
}: {
  node: PinnedNode
  /** `?org_id=` for a super admin's view of another organisation's connection. */
  params?: Record<string, string>
  saving: boolean
  /** Adds *name*, the provider's *providerId*, once it passed its test or was added anyway. */
  onAdd: (name: string, providerId: string) => void
  onCancel: () => void
}) {
  const [row, setRow] = useState<AddedModel>(newRow)
  const [problem, setProblem] = useState<RowProblem | null>(null)
  const name = row.name.trim() || nameFromId(row.providerId)
  const served = foundModels(node)

  async function test() {
    const id = row.providerId.trim()
    setRow((current) => ({ ...current, testing: true }))
    let result: ModelTestResult
    try {
      result = (
        await client.post<ModelTestResult>(`/portal/inference/nodes/${encodeURIComponent(node.node_id)}/models/test`, { model: id }, { params })
      ).data
    } catch (err) {
      result = { model: id, outcome: 'other', latency_ms: null, status_code: null, message: formRefusalOf(err, 'The test could not be run.') }
    }
    setRow((current) => (current.providerId.trim() === id ? { ...current, testing: false, test: result, addAnyway: false } : { ...current, testing: false }))
  }

  function add() {
    if (!row.providerId.trim()) {
      setProblem({ message: `Enter the model's ID, then test it.`, anyway: false })
      return
    }
    if (served.includes(name)) {
      setProblem({
        message: node.models.includes(name)
          ? `${name} is already on this connection.`
          : `${name} is already on this connection, switched off. Switch it on under Disabled.`,
        anyway: false,
      })
      return
    }
    const found = rowProblem(row, () => false)
    setProblem(found)
    if (found) return
    onAdd(name, row.providerId.trim())
  }

  return (
    <DetailSection
      as="h3"
      title="Add a model"
      description={`By its ID, for a model the provider does not list. It is tested with this connection’s ${node.kind === 'openai' ? 'address and key' : 'credentials'}.`}
      footer={
        <div className="form-actions">
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" onClick={add} busy={saving}>
            Add model
          </Button>
        </div>
      }
    >
      <AddModelRow
        row={row}
        kind={node.kind}
        onChange={(next) => {
          setRow(next)
          setProblem(null)
        }}
        onTest={() => void test()}
        problem={problem}
      />
    </DetailSection>
  )
}
