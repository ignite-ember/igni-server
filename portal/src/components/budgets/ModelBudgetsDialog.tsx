/** The super admin's usage budgets for one organisation: per model, per day or month, in tokens and/or requests. */

import { useState, type RefObject } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { BudgetPeriod, DeploymentOrg, InferenceStatus, ModelBudgetInput, ModelBudgets } from '../../types'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { Select, TextInput } from '../../ui/inputs'
import { INFERENCE_STATUS_KEY } from '../inference/fleet'
import { inputsOf, limitsOf, PERIOD_WORD } from './budgetText'

function whole(text: string): number | null {
  const n = Number(text)
  return text.trim() !== '' && Number.isInteger(n) && n >= 1 ? n : null
}

export function ModelBudgetsDialog({
  org,
  onClose,
  returnFocusRef,
}: {
  org: DeploymentOrg
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const queryClient = useQueryClient()
  const key = ['model-budgets', org.id]
  const budgets = useQuery({
    queryKey: key,
    queryFn: () => client.get<ModelBudgets>(`/portal/orgs/${org.id}/model-budgets`).then((r) => r.data),
  })
  const fleet = useQuery({
    queryKey: INFERENCE_STATUS_KEY,
    queryFn: () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data),
  })
  const models = [...new Set((fleet.data?.nodes ?? []).flatMap((n) => n.models))].sort()
  const [model, setModel] = useState('')
  const [period, setPeriod] = useState<BudgetPeriod>('month')
  const [tokens, setTokens] = useState('')
  const [requests, setRequests] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: (next: ModelBudgetInput[]) =>
      client.put<ModelBudgets>(`/portal/orgs/${org.id}/model-budgets`, { budgets: next }).then((r) => r.data),
    onSuccess: (saved) => {
      queryClient.setQueryData(key, saved)
      setTokens('')
      setRequests('')
      setProblem(null)
    },
    onError: (err) => setProblem(refusalOf(err)),
  })
  const current = inputsOf(budgets.data?.budgets ?? [])

  function add() {
    const max_tokens = whole(tokens)
    const max_requests = whole(requests)
    if (!model) return setProblem('Choose a model.')
    if ((tokens.trim() && max_tokens === null) || (requests.trim() && max_requests === null))
      return setProblem('Limits are whole numbers of at least 1.')
    if (max_tokens === null && max_requests === null) return setProblem('Give a token limit, a request limit, or both.')
    const others = current.filter((b) => !(b.model === model && b.period === period))
    save.mutate([...others, { model, period, max_tokens, max_requests }])
  }

  return (
    <Dialog
      title={`Model budgets: ${org.display_name}`}
      onClose={onClose}
      busy={save.isPending}
      returnFocusRef={returnFocusRef}
      onSubmit={add}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Done
          </Button>
          <Button type="submit" variant="primary" busy={save.isPending}>
            Add budget
          </Button>
        </>
      }
    >
      <p className="help-line">
        A request past a budget is refused until the day or month (UTC) resets. Calls already running still finish, so use can
        go slightly over. Tokens count input and output.
      </p>
      {budgets.data && budgets.data.budgets.length === 0 && <p className="help-line">No budgets: this organisation is not limited.</p>}
      {budgets.data && budgets.data.budgets.length > 0 && (
        <ul className="form-stack" aria-label={`Budgets of ${org.display_name}`}>
          {budgets.data.budgets.map((b) => (
            <li key={`${b.model}:${b.period}`} className="chip-row">
              <span>
                <strong>{b.model}</strong>: {limitsOf(b)}
              </span>
              <Button
                size="sm"
                variant="danger"
                aria-label={`Remove the ${PERIOD_WORD[b.period].toLowerCase()} budget for ${b.model}`}
                disabled={save.isPending}
                onClick={() => save.mutate(current.filter((c) => !(c.model === b.model && c.period === b.period)))}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Field label="Model">
        <Select value={model} onChange={(e) => setModel(e.target.value)}>
          <option value="">Choose a model</option>
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Period">
        <Select value={period} onChange={(e) => setPeriod(e.target.value as BudgetPeriod)}>
          <option value="day">Each day</option>
          <option value="month">Each month</option>
        </Select>
      </Field>
      <Field label="Tokens" hint="Input plus output. Empty counts none.">
        <TextInput type="number" min={1} value={tokens} onChange={(e) => setTokens(e.target.value)} />
      </Field>
      <Field label="Requests" hint="Empty counts none.">
        <TextInput type="number" min={1} value={requests} onChange={(e) => setRequests(e.target.value)} />
      </Field>
      {problem && (
        <p className="ui-error" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  )
}
