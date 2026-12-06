/** The live cloud view (`GET /portal/orgs/{org_id}/cloud-live`). */

import type { UsageFigure } from '../usage/types'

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
  /** Bytes a second, in and out as the VM sees them; null while asleep or from an older Fleet. */
  network_in_bytes_per_s?: number | null
  network_out_bytes_per_s?: number | null
  disk_read_bytes_per_s?: number | null
  disk_write_bytes_per_s?: number | null
}

/** A VM the cloud lost without saving it (`GET /portal/orgs/{org_id}/vm-events`). */
export interface VmKilledEvent {
  event_id: string
  producer: { kind: LiveKind; id: string }
  at: string
  reason: 'oom' | 'agent_restart' | 'agent_stop' | 'node_restart' | 'firecracker_exit'
  next_start: 'snapshot' | 'clean_boot'
  processes_lost: boolean
  /** The plain sentence: when and why it stopped, and what its next start keeps. */
  summary: string
}

export interface LiveNode {
  node_id: string
  vms: number
  memory_used_mib: number
  memory_capacity_mib: number | null
  /** Its whole CPU in use, in per cent of one CPU; null or absent from an older Fleet. */
  cpu_pct?: number | null
  cpus?: number | null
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
  /** What the snapshot reports: network and disk only from a Fleet that sends them. */
  figures?: UsageFigure[]
  producers: LiveProducer[]
  /** Super admin only. */
  nodes?: LiveNode[] | null
}
