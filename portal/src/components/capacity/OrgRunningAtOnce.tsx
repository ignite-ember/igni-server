/**
 * Cloud workspaces › Limits › Running at once. First the organisation's own
 * limit, an org admin's, at most the ceiling. Then what a super admin sets
 * for the organisation (the ceiling, whether people count, its priority, the
 * apps' range and the longest wait), which an org admin reads as one
 * sentence each. Every row saves on its own.
 */

import { useState } from 'react'

import { TextInput } from '../../ui/inputs'
import { DetailSection } from '../../ui/DetailSection'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'
import { CapRow } from '../limits/CapRow'
import { ApplyNote } from './ApplyNote'
import { countText, KEEP_RUNNING, limitText, minutesOf, readSentences } from './capacityText'
import type { OrgCapacity, OrgCapacityBody } from './types'
import { useOrgCapacity } from './useCapacity'
import './capacity.css'

/** "At most 10, the limit your server's administrator set." */
function ceilingRefusal(ceiling: number): string {
  return `At most ${ceiling}, the limit your server's administrator set.`
}

function OwnLimit({ capacity, save }: { capacity: OrgCapacity; save: (own: number | null) => Promise<unknown> }) {
  const { ceiling } = capacity.effective
  const hint = ceiling === null ? 'Apps and their spaces running at once.' : `Apps and their spaces running at once. ${ceilingRefusal(ceiling)}`
  return (
    <CapRow
      label="Your organisation's limit"
      hint={
        <>
          {hint}
          {capacity.capped_by === 'server' && ceiling !== null && (
            <span className="capacity-capped" data-testid="own-capped">
              {`${ceiling}, the limit your server's administrator set, applies.`}
            </span>
          )}
        </>
      }
      initial={capacity.own.own_max_running}
      min={1}
      max={ceiling}
      aboveMessage={ceiling === null ? undefined : ceilingRefusal(ceiling)}
      optional
      emptyLabel={ceiling === null ? 'No limit' : `The server's limit, ${ceiling}`}
      onCommit={async (v) => {
        await save(v)
      }}
    />
  )
}

type PeopleChoice = 'server' | 'yes' | 'no'

const PEOPLE_CHOICES: { value: PeopleChoice; label: string }[] = [
  { value: 'server', label: "Server's setting" },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
]

function choiceOf(v: boolean | null): PeopleChoice {
  if (v === null) return 'server'
  return v ? 'yes' : 'no'
}

/** Whether people count: the server's setting, or yes or no for this organisation. */
function CountPeople({ initial, serverCounts, apply }: { initial: boolean | null; serverCounts: boolean; apply: (v: boolean | null) => Promise<void> }) {
  const [choice, setChoice] = useState<PeopleChoice>(choiceOf(initial))
  const [saved, flash] = useSavedFlash()
  const [error, setError] = useState<string | null>(null)
  const pick = async (next: PeopleChoice) => {
    if (next === choice) return
    const before = choice
    setChoice(next)
    setError(null)
    try {
      await apply(next === 'server' ? null : next === 'yes')
      flash()
    } catch (err) {
      setChoice(before)
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <SettingRow
      label="Count people's workspaces"
      hint={`The server's setting is ${serverCounts ? 'yes' : 'no'}.`}
      saved={saved}
      error={error}
      control={
        <div className="segmented" role="group" aria-label="Count people's workspaces">
          {PEOPLE_CHOICES.map((c) => (
            <button key={c.value} type="button" aria-pressed={choice === c.value} onClick={() => void pick(c.value)}>
              {c.label}
            </button>
          ))}
        </div>
      }
    />
  )
}

/** "Apps may choose a priority from {min} to {max}": both empty, or both set. */
function AppRange({ capacity, apply }: { capacity: OrgCapacity; apply: (min: number | null, max: number | null) => Promise<void> }) {
  const start = (n: number | null) => (n === null ? '' : String(n))
  const [low, setLow] = useState(start(capacity.own.app_priority_min))
  const [high, setHigh] = useState(start(capacity.own.app_priority_max))
  const [committed, setCommitted] = useState(`${low}-${high}`)
  const [error, setError] = useState<string | null>(null)
  const [saved, flash] = useSavedFlash()
  const { priority } = capacity.effective
  const commit = async () => {
    if (`${low}-${high}` === committed) return
    const empty = low.trim() === '' && high.trim() === ''
    if (!empty && (low.trim() === '' || high.trim() === '')) return setError('Fill in both, or leave both empty.')
    const min = empty ? null : Number(low)
    const max = empty ? null : Number(high)
    if (min !== null && max !== null) {
      if ([min, max].some((n) => !Number.isInteger(n) || n < 1 || n > 9)) return setError('Between 1 and 9.')
      if (min > max) return setError('The first must not be above the second.')
    }
    setError(null)
    try {
      await apply(min, max)
      setCommitted(`${low}-${high}`)
      flash()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  const field = (label: string, value: string, set: (v: string) => void) => (
    <TextInput
      type="number"
      aria-label={label}
      min={1}
      max={9}
      value={value}
      placeholder={String(priority)}
      style={{ width: 64 }}
      onChange={(e) => set(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') void commit()
      }}
    />
  )
  return (
    <SettingRow
      label="Apps may choose a priority"
      hint={`Empty: every app runs at the organisation's priority, ${priority}. The range must include it.`}
      saved={saved}
      error={error}
      control={
        <span className="capacity-range">
          from {field('Lowest priority an app may choose', low, setLow)} to {field('Highest priority an app may choose', high, setHigh)}
        </span>
      }
    />
  )
}

/** The super admin's rows: what this organisation gets from the server. */
function CeilingRows({ capacity, save }: { capacity: OrgCapacity; save: (body: OrgCapacityBody) => Promise<unknown> }) {
  const { server, own } = capacity
  const apply = async (change: Partial<OrgCapacityBody>) => {
    // `capacity` is read again after each save, so one row never puts back another's old value.
    await save({
      max_running: own.max_running,
      count_people: own.count_people,
      priority: own.priority,
      app_priority_min: own.app_priority_min,
      app_priority_max: own.app_priority_max,
      max_wait_s: own.max_wait_s,
      ...change,
    })
  }
  return (
    <>
      <CapRow
        label="Limit set by the server's administrator"
        hint="The most this organisation may run at once. Its admins may set a lower limit of their own."
        initial={capacity.own.max_running}
        min={1}
        max={100000}
        optional
        emptyLabel={`Server's default, ${limitText(server.max_running)}`}
        onCommit={(v) => apply({ max_running: v })}
      />
      <CountPeople initial={capacity.own.count_people} serverCounts={server.count_people} apply={(v) => apply({ count_people: v })} />
      <CapRow
        label="Priority"
        hint="From 1 to 9; higher starts first when work waits."
        initial={capacity.own.priority}
        min={1}
        max={9}
        belowMessage="Between 1 and 9."
        aboveMessage="Between 1 and 9."
        optional
        emptyLabel={`Server's default, ${server.default_priority}`}
        onCommit={(v) => apply({ priority: v })}
      />
      <AppRange capacity={capacity} apply={(min, max) => apply({ app_priority_min: min, app_priority_max: max })} />
      <CapRow
        label="Longest wait for room (minutes)"
        hint="A person or app waiting longer is told to try again later. Background work keeps its place."
        initial={capacity.own.max_wait_s === null ? null : minutesOf(capacity.own.max_wait_s)}
        min={1}
        max={60}
        aboveMessage="At most 60 minutes."
        optional
        emptyLabel={`Server's default, ${minutesOf(server.max_wait_s)}`}
        onCommit={(v) => apply({ max_wait_s: v === null ? null : Math.round(v * 60) })}
      />
    </>
  )
}

/** "Running now: 7 of 10." and "Waiting: 3.", each on its own line; a dash while the snapshot is stale. */
function Counts({ capacity }: { capacity: OrgCapacity }) {
  const limit = capacity.effective.max_running
  const running = countText(capacity.running)
  return (
    <span className="capacity-counts">
      <span className="help-line">{limit === null || capacity.running === null ? `Running now: ${running}.` : `Running now: ${running} of ${limit}.`}</span>
      <span className="help-line">Waiting: {countText(capacity.waiting)}.</span>
    </span>
  )
}

/** The section, for an org admin or a super admin; left out on a server without running limits. */
export function OrgRunningAtOnce({ orgId, isSuperAdmin }: { orgId: string; isSuperAdmin: boolean }) {
  const { read, save, saveOwn } = useOrgCapacity(orgId)
  const capacity = read.data
  if (!capacity) return null
  return (
    <DetailSection title="Running at once" description={`How many of this organisation's workspaces may run at once. More wait for room, in order. ${KEEP_RUNNING}`} footer={<Counts capacity={capacity} />}>
      <ApplyNote applied={capacity} />
      <OwnLimit capacity={capacity} save={(own) => saveOwn.mutateAsync(own)} />
      {isSuperAdmin ? (
        <CeilingRows capacity={capacity} save={(body) => save.mutateAsync(body)} />
      ) : (
        <div className="capacity-read" data-testid="capacity-read">
          {readSentences(capacity).map((s) => (
            <p key={s} className="help-line">
              {s}
            </p>
          ))}
        </div>
      )}
    </DetailSection>
  )
}
