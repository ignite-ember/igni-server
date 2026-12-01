/**
 * The numbers Home gets from the newer insight reads: tokens per model,
 * each paid module's count against its band, and cloud time this month.
 * Pure, so each mapping is tested apart from the page. A count a module
 * has not reported is said to be not reported, never estimated.
 */

import type { LicensedModule, LicenceModuleStatus, LicenceSeatReport, ModelUsage, OrgAwakeTime } from '../../types'
import { countOf } from '../../utils/plural'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export interface ModelRow {
  model: string
  tokens: number
  requests: number
  /** Against the busiest model, for its bar. */
  share: number
}

/** The busiest models first, at most `limit`; a model with nothing to show is left out. */
export function modelRows(models: ModelUsage[], limit = 5): ModelRow[] {
  const used = models
    .filter((m) => m.total_tokens > 0 || m.request_count > 0)
    .sort((a, b) => b.total_tokens - a.total_tokens || b.request_count - a.request_count)
    .slice(0, limit)
  const top = used[0]?.total_tokens ?? 0
  return used.map((m) => ({ model: m.model, tokens: m.total_tokens, requests: m.request_count, share: top > 0 ? m.total_tokens / top : 0 }))
}

/** How long ago a report came in, in words. */
export function reportedAgo(at: string, now: number): string {
  const ms = now - Date.parse(at)
  if (Number.isNaN(ms)) return 'reported at an unknown time'
  if (ms < MINUTE) return 'reported just now'
  if (ms < HOUR) return `reported ${countOf(Math.floor(ms / MINUTE), 'minute')} ago`
  if (ms < 24 * HOUR) return `reported ${countOf(Math.floor(ms / HOUR), 'hour')} ago`
  return `reported on ${new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
}

export interface SeatLine {
  /** "12 of 50 people", or the band and "count not reported". */
  text: string
  over: boolean
  /** When the module reported it; null when it has not. */
  reported: string | null
}

/**
 * A module's count against its band. The band is the licence's own (the
 * report's when the licence names none); a module that has not reported
 * says so. Null when there is nothing to count: no licence, or a module
 * that keeps no count of its own (only these three report one).
 */
export const COUNTING_MODULES: readonly LicensedModule[] = ['codeindex', 'artifacts', 'fleet']

export function seatLine(status: LicenceModuleStatus, reports: LicenceSeatReport[], now: number): SeatLine | null {
  if (status.state === 'unlicensed' || !COUNTING_MODULES.includes(status.module)) return null
  const report = reports.find((r) => r.module === status.module)
  if (!report) {
    const text = status.users === null ? 'Count not reported' : `Up to ${countOf(status.users, 'person', 'people')} · count not reported`
    return { text, over: false, reported: null }
  }
  const band = status.users ?? report.band
  const over = report.over_band || (band !== null && report.people > band)
  const text = band === null ? `${countOf(report.people, 'person', 'people')} counted` : `${report.people.toLocaleString()} of ${countOf(band, 'person', 'people')}`
  return { text, over, reported: reportedAgo(report.reported_at, now) }
}

/** Hours, to one decimal below ten. */
export function hours(seconds: number): string {
  const h = seconds / 3600
  return `${h < 10 ? (Math.round(h * 10) / 10).toLocaleString() : Math.round(h).toLocaleString()} h`
}

export interface CloudTime {
  /** "December 2026". */
  month: string
  used: string
  /** Null: no allowance, unlimited. */
  allowance: string | null
  /** Used against the allowance, for the meter; null when unlimited. */
  ratio: number | null
  readout: string
}

/** Cloud time this month against the allowance. */
export function cloudTime(a: OrgAwakeTime): CloudTime {
  const [y, m] = a.month.split('-').map(Number)
  const month = y && m ? new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }) : a.month
  const used = hours(a.used_vm_seconds)
  const cap = a.allowance_vm_seconds
  if (cap === null) return { month, used, allowance: null, ratio: null, readout: `${used} · no allowance set` }
  const allowance = hours(cap)
  return { month, used, allowance, ratio: cap > 0 ? a.used_vm_seconds / cap : 1, readout: `${used} of ${allowance}` }
}
