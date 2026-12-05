/**
 * The organisation's usage budgets at a glance, on its Models page: each
 * budget's use this day or month, linking to the model's page, where it is
 * set. Nothing is changed here; nothing shows while there is no budget.
 */

import { Link } from 'react-router-dom'

import type { ModelBudget, NodeStatus } from '../../types'
import { DetailSection } from '../../ui/DetailSection'
import { Meter } from '../../ui/Meter'
import { modelPath } from '../inference/fleet'
import { isSpent, resetSentence, resetWhen, shareUsed } from './budgetText'
import { useModelBudgets } from './useModelBudgets'

import './budgets.css'

const PER: Record<ModelBudget['period'], string> = { day: 'Per day', month: 'Per month' }

/** "6,200 of 10,000 tokens · 3 of 50 requests": each limit the budget has. */
function readoutOf(budget: ModelBudget): string {
  return [
    budget.max_tokens !== null ? `${budget.used_tokens.toLocaleString()} of ${budget.max_tokens.toLocaleString()} tokens` : null,
    budget.max_requests !== null
      ? `${budget.used_requests.toLocaleString()} of ${budget.max_requests.toLocaleString()} requests`
      : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** A connection serving *model* whose page sets it: one added in the portal first. */
function servingOf(nodes: NodeStatus[], model: string): NodeStatus | undefined {
  const serving = nodes.filter((n) => n.models.includes(model))
  return serving.find((n) => n.source === 'pinned') ?? serving[0]
}

export function ModelBudgetMeters({ orgId, nodes }: { orgId: string; nodes: NodeStatus[] }) {
  const budgets = useModelBudgets(orgId)
  if (!budgets.data || budgets.data.budgets.length === 0) return null
  const models = [...new Set(budgets.data.budgets.map((b) => b.model))]
  return (
    <DetailSection
      title="Usage budgets"
      description="What this organisation has used of each budget. A spent budget refuses requests for its model until it resets; open the model to change it."
    >
      <div className="meter-grid">
        {models.map((model) => {
          const node = servingOf(nodes, model)
          return (
            <div key={model} className="budget-summary">
              {node ? (
                <Link className="text-link budget-summary-model" to={modelPath(node.id, model)}>
                  {model}
                </Link>
              ) : (
                <span className="budget-summary-model">{model}</span>
              )}
              {budgets.data.budgets
                .filter((b) => b.model === model)
                .map((budget) => (
                  <Meter
                    key={budget.period}
                    label={PER[budget.period]}
                    spokenLabel={`${model}, ${PER[budget.period].toLowerCase()}`}
                    readout={readoutOf(budget)}
                    ratio={shareUsed(budget)}
                    caption={isSpent(budget) ? `Spent: refused until ${resetWhen(budget)}.` : resetSentence(budget)}
                  />
                ))}
              {!node && <span className="faint small">No connection serves it now.</span>}
            </div>
          )
        })}
      </div>
    </DetailSection>
  )
}
