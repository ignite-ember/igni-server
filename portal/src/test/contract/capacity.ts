/**
 * Mocks of the running-limit routes (capacity plan §C1.4) and of
 * `OrgCloudLive.waiting` (§C3.10), the latter built from the shared contract
 * example `cloud-live-capacity.example.json` as the server would pass it on:
 * one organisation's waiters, each with its name, `detail` for a super admin
 * only.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { AppCapacity, OrgCapacity, OrgWaiter, PlatformCapacityCaps, ProfileCapacity } from '../../components/capacity/types'
import type { CloudLive } from '../../components/cloud/live/types'

export const CONTRACT_DIR = join(process.cwd(), 'src', 'test', 'contract')

interface ContractSnapshot {
  capabilities: string[]
  waiting: (Omit<OrgWaiter, 'name' | 'org_id'> & { org_id: string })[]
}

export function contractSnapshot(): ContractSnapshot {
  return JSON.parse(readFileSync(join(CONTRACT_DIR, 'cloud-live-capacity.example.json'), 'utf8')) as ContractSnapshot
}

/** The names the server resolves for the example's producers. */
export const NAMES: Record<string, string> = { app_7: 'Nightly reports', sp_2: 'Review bot · PR 41', u_9: 'Maria Lopez' }

/** One organisation's waiters as `OrgCloudLive` carries them: named, `detail` for a super admin only. */
export function orgWaiters(orgId: string | null, superAdmin: boolean): OrgWaiter[] {
  return contractSnapshot()
    .waiting.filter((w) => orgId === null || w.org_id === orgId)
    .map((w) => ({
      ...w,
      name: NAMES[w.producer_id] ?? w.producer_id,
      detail: superAdmin ? w.detail : null,
      detail_text: w.detail && !superAdmin ? 'The servers are full right now.' : null,
    }))
}

/** An organisation's live view with the given waiters and nobody awake. */
export function liveWith(waiting: OrgWaiter[] | undefined, over: Partial<CloudLive> = {}): CloudLive {
  return {
    reported_at: new Date().toISOString(),
    stale: false,
    interval_s: 5,
    summary: { awake: 0, producers_total: 0, memory_used_mib: 0, memory_capacity_mib: null, awake_seconds_today: 0, ...(waiting && { waiting: waiting.length }) },
    producers: [],
    ...(waiting && { waiting, capacity_enforced: true }),
    ...over,
  }
}

export const CAPS: PlatformCapacityCaps = {
  max_running: null,
  count_people: false,
  default_priority: 5,
  max_wait_s: 900,
  aging_step_s: 60,
  updated_at: null,
  enforced: true,
  supported: true,
}

export function orgCapacity(over: Partial<OrgCapacity> = {}): OrgCapacity {
  return {
    org_id: 'org-1',
    own: { max_running: 10, own_max_running: null, count_people: null, priority: null, app_priority_min: 3, app_priority_max: 8, max_wait_s: null },
    effective: { ceiling: 10, max_running: 10, count_people: false, priority: 5, app_priority_min: 3, app_priority_max: 8, max_wait_s: 900 },
    server: { max_running: 20, count_people: false, default_priority: 5, max_wait_s: 900, aging_step_s: 60 },
    capped_by: null,
    running: 7,
    waiting: 3,
    enforced: true,
    supported: true,
    ...over,
  }
}

export function appCapacity(over: Partial<AppCapacity> = {}): AppCapacity {
  return {
    app_id: 'app-1',
    own: { max_running: null, priority: null },
    effective: { max_running: 10, priority: 5 },
    organisation: { max_running: 10, priority: 5, app_priority_min: 3, app_priority_max: 8 },
    capped_by: null,
    enforced: true,
    supported: true,
    ...over,
  }
}

export function profileCapacity(over: Partial<ProfileCapacity> = {}): ProfileCapacity {
  return {
    profile_id: 'p-standard',
    own: { max_running: null },
    effective: { max_running: 10 },
    organisation: { max_running: 10, count_people: false },
    capped_by: null,
    enforced: true,
    supported: true,
    ...over,
  }
}
