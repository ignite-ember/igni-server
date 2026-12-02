/** How a usage budget reads: its limits, its period, and when it resets. */

import type { BudgetPeriod, ModelBudgetInput } from '../../types'

export const PERIOD_WORD: Record<BudgetPeriod, string> = { day: 'Daily', month: 'Monthly' }

/** "100,000 tokens and 500 requests a month". */
export function limitsOf(budget: ModelBudgetInput): string {
  const parts = [
    budget.max_tokens !== null ? `${budget.max_tokens.toLocaleString()} tokens` : null,
    budget.max_requests !== null ? `${budget.max_requests.toLocaleString()} requests` : null,
  ].filter(Boolean)
  return `${parts.join(' and ')} a ${budget.period}`
}

/** The budgets as the PUT body wants them, without what was used. */
export function inputsOf(budgets: ModelBudgetInput[]): ModelBudgetInput[] {
  return budgets.map(({ model, period, max_tokens, max_requests }) => ({ model, period, max_tokens, max_requests }))
}
