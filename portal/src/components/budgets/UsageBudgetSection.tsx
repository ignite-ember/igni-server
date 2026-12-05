/**
 * A model's usage budget, on the model's own page: per calendar day and
 * month (UTC), in tokens and requests, for the whole organisation.
 *
 * It saves as the page's other settings do — a number when it is left or
 * Enter is pressed, with "Saved" beside it — and sends only the limit that
 * changed (`PATCH …/model-budgets`), so two admins changing different
 * limits never undo each other. An empty field is no limit.
 */

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../../api/client'
import { formRefusalOf, refusalOf } from '../../api/refusal'
import type { BudgetPeriod, ModelBudget, ModelBudgetChange, ModelBudgets } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Callout } from '../../ui/Callout'
import { formatDay } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { TextInput } from '../../ui/inputs'
import { Meter } from '../../ui/Meter'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'
import { isSpent, resetSentence, resetWhen, THIS_PERIODS, tightestOf, usedOf, type BudgetLimit } from './budgetText'
import { budgetsKey, useModelBudgets } from './useModelBudgets'

import './budgets.css'

/** One number on the section: a limit of one period. */
interface Field {
  period: BudgetPeriod
  limit: BudgetLimit
  label: string
  /** The largest number the server keeps. */
  most: number
}

const FIELDS: Field[] = [
  { period: 'day', limit: 'max_tokens', label: 'Tokens per day', most: Number.MAX_SAFE_INTEGER },
  { period: 'day', limit: 'max_requests', label: 'Requests per day', most: 2_147_483_647 },
  { period: 'month', limit: 'max_tokens', label: 'Tokens per month', most: Number.MAX_SAFE_INTEGER },
  { period: 'month', limit: 'max_requests', label: 'Requests per month', most: 2_147_483_647 },
]

const USED_IN: Record<BudgetPeriod, string> = { day: 'Used today', month: 'Used this month' }

function keyOf(field: Field): string {
  return `${field.period}:${field.limit}`
}

function without(drafts: Record<string, string>, at: string): Record<string, string> {
  const rest = { ...drafts }
  delete rest[at]
  return rest
}

/** A typed limit: a whole number, null for an empty field, or why it cannot be saved. */
function parsed(text: string, most: number): { value: number | null } | { problem: string } {
  const trimmed = text.trim()
  if (trimmed === '') return { value: null }
  const n = Number(trimmed)
  if (!Number.isInteger(n) || n < 1) return { problem: 'A whole number of at least 1, or empty for no limit.' }
  if (n > most) return { problem: `At most ${most.toLocaleString()}.` }
  return { value: n }
}

export function UsageBudgetSection({ orgId, orgName, model }: { orgId: string; orgName: string | null; model: string }) {
  const budgets = useModelBudgets(orgId)
  if (budgets.isError && isAxiosError(budgets.error) && budgets.error.response?.status === 403) return null
  if (budgets.isPending) {
    return (
      <DetailSection title="Usage budget">
        <span className="muted small">Checking the budget…</span>
      </DetailSection>
    )
  }
  if (budgets.isError) {
    return (
      <DetailSection title="Usage budget">
        <Banner title="The budget could not be loaded">{refusalOf(budgets.error, 'Reload to try again.')}</Banner>
      </DetailSection>
    )
  }
  return <BudgetForm orgId={orgId} orgName={orgName} model={model} held={budgets.data.budgets.filter((b) => b.model === model)} />
}

function BudgetForm({ orgId, orgName, model, held }: { orgId: string; orgName: string | null; model: string; held: ModelBudget[] }) {
  const queryClient = useQueryClient()
  /** What is typed and not yet saved, by field; a field without one shows what is saved. */
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [where, setWhere] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, flash] = useSavedFlash()
  /** The field the last save was for, which alone shows "Saved". */
  const [savedAt, setSavedAt] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: ({ field, value }: { field: Field; value: number | null }) => {
      const change: ModelBudgetChange = { model, period: field.period, [field.limit]: value }
      return client.patch<ModelBudgets>(`/portal/orgs/${orgId}/model-budgets`, change).then((r) => r.data)
    },
    onSuccess: (next, { field }) => {
      queryClient.setQueryData(budgetsKey(orgId), next)
      setDrafts((d) => without(d, keyOf(field)))
      setSavedAt(keyOf(field))
      flash()
    },
  })

  const budgetOf = (period: BudgetPeriod) => held.find((b) => b.period === period)
  const savedText = (field: Field) => {
    const value = budgetOf(field.period)?.[field.limit]
    return value === null || value === undefined ? '' : String(value)
  }
  const shown = (field: Field) => drafts[keyOf(field)] ?? savedText(field)

  function send(field: Field, value: number | null) {
    setWhere(keyOf(field))
    setProblem(null)
    save.mutate({ field, value })
  }

  /** A number is done with: saved when it changed and would be accepted. */
  function commit(field: Field) {
    const at = keyOf(field)
    const text = shown(field)
    const result = parsed(text, field.most)
    if ('problem' in result) {
      setWhere(at)
      setProblem(result.problem)
      return
    }
    if (String(result.value ?? '') === savedText(field)) {
      setDrafts((d) => without(d, at))
      if (where === at) setProblem(null)
      return
    }
    send(field, result.value)
  }

  function clear(field: Field) {
    setDrafts((d) => ({ ...d, [keyOf(field)]: '' }))
    send(field, null)
  }

  const rowError = (field: Field) => {
    if (where !== keyOf(field)) return undefined
    if (problem) return problem
    return save.isError ? formRefusalOf(save.error, 'Not saved.') : undefined
  }

  const org = orgName ?? 'this organisation'
  const tightest = tightestOf(held)
  const spent = tightest && isSpent(tightest) ? tightest : null
  const lastChange = held
    .filter((b) => b.updated_at)
    .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))[0]

  return (
    <DetailSection
      title="Usage budget"
      description={
        <>
          The most {org} may use this model in a calendar day or month (UTC). Every request for it counts — from the
          organisation&apos;s people, apps and spaces, on every connection that serves it, not only this one. An empty field is
          no limit. Each saves as you change it.
        </>
      }
    >
      {spent && (
        <Callout tone="attention">
          {orgName ?? 'This organisation'} has used {THIS_PERIODS[spent.period]} budget for {model}. Requests for it are refused
          until {resetWhen(spent)}.
        </Callout>
      )}
      {FIELDS.map((field) => {
        const budget = budgetOf(field.period)
        const max = budget?.[field.limit] ?? null
        const at = keyOf(field)
        return (
          <SettingRow
            key={at}
            label={field.label}
            saved={saved && savedAt === at && !(where === at && problem)}
            error={rowError(field)}
            hint={
              budget && max !== null ? (
                <>
                  <span className="budget-meter">
                    <Meter
                      label={USED_IN[field.period]}
                      readout={`${usedOf(budget, field.limit).toLocaleString()} of ${max.toLocaleString()}`}
                      ratio={usedOf(budget, field.limit) / max}
                      caption={resetSentence(budget)}
                    />
                  </span>
                  <span className="budget-clear">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove the limit on ${field.label.toLowerCase()}`}
                      onClick={() => clear(field)}
                      disabled={save.isPending}
                    >
                      Remove limit
                    </Button>
                  </span>
                </>
              ) : (
                'No limit.'
              )
            }
            control={
              <TextInput
                type="number"
                min={1}
                max={field.most}
                aria-label={field.label}
                placeholder="No limit"
                value={shown(field)}
                style={{ width: 140 }}
                onChange={(e) => {
                  const value = e.target.value
                  setDrafts((d) => ({ ...d, [at]: value }))
                }}
                onBlur={() => commit(field)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commit(field)
                }}
              />
            }
          />
        )
      })}
      <p className="help-line">
        Tokens are input plus output. Calls already running when a budget runs out still finish, so use can go slightly over.
        {lastChange?.updated_by && ` Last changed by ${lastChange.updated_by}, ${formatDay(lastChange.updated_at)}.`}
      </p>
    </DetailSection>
  )
}
