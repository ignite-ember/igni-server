/** The live cloud view (`GET /portal/orgs/{org_id}/cloud-live`). */

export type LiveState = 'working' | 'idle' | 'waking' | 'suspending' | 'asleep'
export type LiveKind = 'person' | 'app' | 'space'

export interface LiveProducer {
  producer_id: string
  kind: LiveKind
  name: string
  user_id: string | null
  state: LiveState
  /** Asleep but still held in its node's memory: paused, not yet on disk. Paused counts as asleep. */
  paused?: boolean
  awake_since: string | null
  profile: string | null
  node_id: string | null
  cpu_pct: number | null
  memory_used_mib: number | null
  memory_ceiling_mib: number | null
}

export interface LiveNode {
  node_id: string
  vms: number
  memory_used_mib: number
  memory_capacity_mib: number | null
}

export interface LiveSummary {
  awake: number
  producers_total: number
  memory_used_mib: number
  memory_capacity_mib: number | null
  awake_seconds_today: number
}

export interface CloudLive {
  reported_at: string | null
  stale: boolean
  interval_s: number
  summary: LiveSummary
  producers: LiveProducer[]
  /** Super admin only. */
  nodes?: LiveNode[] | null
}
