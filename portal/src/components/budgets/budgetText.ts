/** How a usage budget reads: how much of it is used, when it resets, and the chip a model's card carries. */

import type { BudgetPeriod, ModelBudget } from '../../types'
import type { ChipTone } from '../../ui/Chip'
import { meterTone } from '../../ui/meterTone'

/** "today's budget", "this month's budget". */
export const THIS_PERIODS: Record<BudgetPeriod, string> = { day: "today's", month: "this month's" }

/** The limits as the number fields name them. */
export type BudgetLimit = 'max_tokens' | 'max_requests'

/** What was used of one limit in the period now running. */
export function usedOf(budget: ModelBudget, limit: BudgetLimit): number {
  return limit === 'max_tokens' ? budget.used_tokens : budget.used_requests
}

/** The share of the budget used: the larger of its limits' shares, 1 or more once spent. */
export function shareUsed(budget: ModelBudget): number {
  const shares = (['max_tokens', 'max_requests'] as const).flatMap((limit) => {
    const max = budget[limit]
    return max === null ? [] : [max > 0 ? usedOf(budget, limit) / max : 1]
  })
  return Math.max(0, ...shares)
}

/** Whether a limit is reached, so the next request for the model is refused. */
export function isSpent(budget: ModelBudget): boolean {
  return shareUsed(budget) >= 1
}

/** The day it resets, in UTC: "1 Jan", or "1 January" with *long*. */
export function resetDay(budget: ModelBudget, long = false): string {
  return new Date(budget.resets_at).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: long ? 'long' : 'short',
    timeZone: 'UTC',
  })
}

/** "midnight UTC" for a day's budget, "1 January" for a month's: when a spent one lets requests through again. */
export function resetWhen(budget: ModelBudget): string {
  return budget.period === 'day' ? 'midnight UTC' : resetDay(budget, true)
}

/** "Resets at midnight UTC." or "Resets on 1 January (UTC)." */
export function resetSentence(budget: ModelBudget): string {
  return budget.period === 'day' ? 'Resets at midnight UTC.' : `Resets on ${resetDay(budget, true)} (UTC).`
}

/** Of a model's budgets, the one that holds it back first: a spent one resetting last, else the most used. */
export function tightestOf(budgets: ModelBudget[]): ModelBudget | null {
  const spent = budgets.filter(isSpent).sort((a, b) => b.resets_at.localeCompare(a.resets_at))
  if (spent.length > 0) return spent[0]
  return [...budgets].sort((a, b) => shareUsed(b) - shareUsed(a))[0] ?? null
}

const CHIP_TONE = { ok: 'neutral', attention: 'attention', broken: 'danger' } as const satisfies Record<string, ChipTone>

/** A model card's chip: "62% of today's budget", or "Budget spent until 1 Jan"; null for a model with no budget. */
export function budgetChip(budgets: ModelBudget[]): { words: string; tone: ChipTone } | null {
  const budget = tightestOf(budgets)
  if (!budget) return null
  if (isSpent(budget)) {
    return { words: `Budget spent until ${budget.period === 'day' ? 'midnight UTC' : resetDay(budget)}`, tone: 'danger' }
  }
  const share = shareUsed(budget)
  return { words: `${Math.floor(share * 100)}% of ${THIS_PERIODS[budget.period]} budget`, tone: CHIP_TONE[meterTone(share)] }
}
