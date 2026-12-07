/** The cloud's usage history (`GET /portal/orgs/{org_id}/cloud-usage`). */

import type { LiveKind } from '../live/types'

/** What the history holds a series of: network and disk only once Fleet reports a VM's traffic; disk space (the live view only) once Fleet measures it. */
export type UsageFigure = 'cpu' | 'memory' | 'network' | 'disk' | 'disk_space'

export interface VmUsagePoint {
  at: string
  /** Average CPU over the step, in per cent of one vCPU. */
  cpu_pct: number
  cpu_pct_peak: number
  /** Average memory in use over the step, MiB; asleep counts as 0. */
  memory_mib: number
  memory_mib_peak: number
  node_id: string | null
  /** Average and peak bytes a second over the step, in and out as the VM sees them; null or absent when not reported. */
  network_in_bytes_per_s?: number | null
  network_in_bytes_per_s_peak?: number | null
  network_out_bytes_per_s?: number | null
  network_out_bytes_per_s_peak?: number | null
  disk_read_bytes_per_s?: number | null
  disk_read_bytes_per_s_peak?: number | null
  disk_write_bytes_per_s?: number | null
  disk_write_bytes_per_s_peak?: number | null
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
  /** The node's whole CPU in use, in per cent of one CPU (16 CPUs busy is 1600); null or absent when not reported. */
  cpu_pct?: number | null
  cpu_pct_peak?: number | null
  cpus?: number | null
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
