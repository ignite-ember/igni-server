/** The cloud's usage history (`GET /portal/orgs/{org_id}/cloud-usage`). */

import type { LiveKind } from '../live/types'

/** What the history holds a series of. Fleet reports neither network nor disk throughput yet. */
export type UsageFigure = 'cpu' | 'memory' | 'network' | 'disk'

export interface VmUsagePoint {
  at: string
  /** Average CPU over the step, in per cent of one vCPU. */
  cpu_pct: number
  cpu_pct_peak: number
  /** Average memory in use over the step, MiB; asleep counts as 0. */
  memory_mib: number
  memory_mib_peak: number
  node_id: string | null
}

export interface VmUsageSeries {
  org_id: string
  kind: LiveKind
  producer_id: string
  name: string
  /** Only the steps it was sampled in. */
  points: VmUsagePoint[]
}

export interface NodeUsagePoint {
  at: string
  vms: number
  memory_used_mib: number
  memory_used_mib_peak: number
  memory_capacity_mib: number | null
}

export interface NodeUsageSeries {
  node_id: string
  points: NodeUsagePoint[]
}

export interface CloudUsageHistory {
  start: string
  end: string
  step_s: number
  resolution_s: number
  /** The start of every step, oldest first: the shared time axis. */
  times: string[]
  figures: UsageFigure[]
  vms: VmUsageSeries[]
  /** Super admin only; empty otherwise. */
  nodes: NodeUsageSeries[]
}
