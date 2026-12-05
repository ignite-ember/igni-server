import { describe, expect, test } from 'vitest'

import type { ModelBudget } from '../../../types'
import { budgetChip, isSpent, resetSentence, shareUsed, tightestOf } from '../budgetText'

const BASE: ModelBudget = {
  model: 'm',
  period: 'day',
  max_tokens: null,
  max_requests: null,
  used_tokens: 0,
  used_requests: 0,
  resets_at: '2026-12-05T00:00:00Z',
}

const day = (over: Partial<ModelBudget>): ModelBudget => ({ ...BASE, ...over })
const month = (over: Partial<ModelBudget>): ModelBudget => ({ ...BASE, period: 'month', resets_at: '2027-01-01T00:00:00Z', ...over })

describe('A usage budget, in words', () => {
  test('its share used is the larger of its two limits', () => {
    expect(shareUsed(day({ max_tokens: 1000, used_tokens: 200, max_requests: 10, used_requests: 9 }))).toBeCloseTo(0.9)
    expect(shareUsed(day({ max_tokens: 1000, used_tokens: 200, used_requests: 999 }))).toBeCloseTo(0.2)
  })

  test('it is spent once a limit is reached, not before', () => {
    expect(isSpent(day({ max_requests: 10, used_requests: 9 }))).toBe(false)
    expect(isSpent(day({ max_requests: 10, used_requests: 10 }))).toBe(true)
    expect(isSpent(day({ max_tokens: 10, used_tokens: 12 }))).toBe(true)
  })

  test('it resets at midnight UTC, or on the first of next month, named in UTC', () => {
    expect(resetSentence(day({}))).toBe('Resets at midnight UTC.')
    expect(resetSentence(month({}))).toBe('Resets on 1 January (UTC).')
  })

  test('the card names the tightest: a spent one resetting last, else the most used', () => {
    const daily = day({ max_requests: 100, used_requests: 62 })
    const monthly = month({ max_requests: 1000, used_requests: 700 })
    expect(tightestOf([daily, monthly])).toBe(monthly)
    expect(budgetChip([daily, monthly])).toEqual({ words: "70% of this month's budget", tone: 'attention' })
    expect(budgetChip([daily])).toEqual({ words: "62% of today's budget", tone: 'neutral' })
    expect(budgetChip([day({ max_requests: 100, used_requests: 95 })])).toEqual({ words: "95% of today's budget", tone: 'danger' })
    expect(budgetChip([day({ max_requests: 100, used_requests: 100 }), monthly])).toEqual({ words: 'Budget spent until midnight UTC', tone: 'danger' })
    expect(budgetChip([day({ max_requests: 100, used_requests: 100 }), month({ max_requests: 5, used_requests: 5 })])).toEqual({
      words: 'Budget spent until 1 Jan',
      tone: 'danger',
    })
  })

  test('99.6% used is not yet 100%', () => {
    expect(budgetChip([day({ max_tokens: 1000, used_tokens: 996 })])?.words).toBe("99% of today's budget")
  })

  test('a model with no budget has no chip', () => {
    expect(budgetChip([])).toBeNull()
  })
})
