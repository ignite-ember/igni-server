/** An organisation's use of each budgeted model this day or month, against its budget, on its Models page. */

import { useQuery } from '@tanstack/react-query'

import client from '../../api/client'
import type { ModelBudget, ModelBudgets } from '../../types'
import { formatDay } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { Meter } from '../../ui/Meter'
import { PERIOD_WORD } from './budgetText'

function meters(budget: ModelBudget) {
  const label = `${budget.model}, ${PERIOD_WORD[budget.period].toLowerCase()}`
  const caption = `Resets ${formatDay(budget.resets_at)} (UTC).`
  return [
    budget.max_tokens !== null && (
      <Meter
        key="tokens"
        label={`${label}: tokens`}
        readout={`${budget.used_tokens.toLocaleString()} of ${budget.max_tokens.toLocaleString()}`}
        ratio={budget.max_tokens ? budget.used_tokens / budget.max_tokens : 1}
        caption={caption}
      />
    ),
    budget.max_requests !== null && (
      <Meter
        key="requests"
        label={`${label}: requests`}
        readout={`${budget.used_requests.toLocaleString()} of ${budget.max_requests.toLocaleString()}`}
        ratio={budget.max_requests ? budget.used_requests / budget.max_requests : 1}
        caption={caption}
      />
    ),
  ]
}

export function ModelBudgetMeters({ orgId }: { orgId: string }) {
  const budgets = useQuery({
    queryKey: ['model-budgets', orgId],
    queryFn: () => client.get<ModelBudgets>(`/portal/orgs/${orgId}/model-budgets`).then((r) => r.data),
    enabled: !!orgId,
    refetchInterval: 60_000,
  })
  if (!budgets.data || budgets.data.budgets.length === 0) return null
  return (
    <DetailSection
      title="Usage budgets"
      footer={
        <span className="help-line">
          Set by the server&apos;s admins. Once a budget is used up, requests to that model are refused until it resets.
        </span>
      }
    >
      {budgets.data.budgets.map((b) => (
        <div key={`${b.model}:${b.period}`}>{meters(b)}</div>
      ))}
    </DetailSection>
  )
}
