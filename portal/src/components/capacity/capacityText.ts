/** The words the running limits and the wait for room are shown in. */

import { formatDuration } from '../cloud/live/liveModel'
import type { CapacityApplied, OrgCapacity, OrgWaiter } from './types'

export const OLD_FLEET = 'These limits take effect once this server runs Fleet 0.1.17 or later.'
export const APPLYING = 'Saved. Applying…'
export const KEEP_RUNNING = 'Workspaces already running keep running.'
export const NOTHING_WAITING = 'Nothing is waiting. When more start than your limits allow, they wait here in order.'
export const PEOPLE_NOT_COUNTED = "People's workspaces are not counted in this organisation."

/** The section's one line about the cloud applying it, or null when it does. */
export function applyNote(applied: CapacityApplied | undefined): string | null {
  if (!applied) return null
  if (applied.supported === false) return OLD_FLEET
  return applied.enforced ? null : APPLYING
}

/** Whether the GET should be read again soon: saved, and the cloud has not caught up. */
export function isApplying(applied: CapacityApplied | undefined): boolean {
  return !!applied && applied.supported !== false && !applied.enforced
}

/** `1` → `1st`, `22` → `22nd`, `13` → `13th`. */
export function ordinal(n: number): string {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'
  return `${n}${suffix}`
}

/** Why a start waits, in one sentence. */
export function whyWaiting(w: Pick<OrgWaiter, 'reason' | 'limit' | 'detail_text'>): string {
  const of = w.limit === null ? '' : ` of ${w.limit}`
  switch (w.reason) {
    case 'org_limit':
      return `Your organisation's limit${of} is reached`
    case 'app_limit':
      return `This app's limit${of} is reached`
    case 'profile_limit':
      return `This profile's limit${of} is reached`
    case 'memory':
      return 'The servers are full right now'
    default:
      return w.detail_text || 'Waiting for room'
  }
}

/** The plain facts of a wait, each said on its own: how long so far, its place, and when it may start. */
export function waitFacts(w: Pick<OrgWaiter, 'since' | 'position' | 'eta_s'>, now: number): string[] {
  const facts = [`waiting ${formatDuration((now - Date.parse(w.since)) / 1000)}`]
  if (w.position >= 1) facts.push(`${ordinal(w.position)} in line`)
  if (w.eta_s !== null) facts.push(w.eta_s < 60 ? 'about a minute' : `about ${formatDuration(w.eta_s)}`)
  return facts
}

/** Minutes for a field, from seconds. */
export function minutesOf(seconds: number): number {
  return Math.round((seconds / 60) * 100) / 100
}

/** "15 minutes", "1 minute". */
export function minutesText(seconds: number): string {
  const m = minutesOf(seconds)
  return `${m} ${m === 1 ? 'minute' : 'minutes'}`
}

/** A limit as words: "10" or "no limit". */
export function limitText(n: number | null): string {
  return n === null ? 'no limit' : String(n)
}

/** A count from the last snapshot, or a dash while it is stale. */
export function countText(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : String(n)
}

/** What an org admin reads in place of the super admin's rows: one sentence for each value. */
export function readSentences(capacity: OrgCapacity): string[] {
  const e = capacity.effective
  return [
    e.ceiling === null
      ? "Your server's administrator sets no limit on how many apps your organisation runs at once."
      : `Your organisation can run ${e.ceiling} ${e.ceiling === 1 ? 'app' : 'apps'} at once. Set by your server's administrator.`,
    e.count_people ? "People's workspaces count toward the limits." : "People's workspaces do not count toward the limits.",
    `Your organisation's priority is ${e.priority}.`,
    e.app_priority_min === e.app_priority_max ? `Every app runs at priority ${e.app_priority_min}.` : `Apps may choose a priority from ${e.app_priority_min} to ${e.app_priority_max}.`,
    `The longest wait for room is ${minutesText(e.max_wait_s)}.`,
  ]
}
