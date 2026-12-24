/** The live cloud view (`GET /portal/orgs/{org_id}/cloud-live`). */

import type { OrgWaiter } from '../../capacity/types'
import type { UsageFigure } from '../usage/types'

export type LiveState = 'working' | 'idle' | 'waking' | 'suspending' | 'asleep'
export type LiveKind = 'person' | 'app' | 'space'

/** One of a workspace's disks, as Fleet last measured it (0.1.16 on); a figure it could not measure is null. */
export interface LiveDisk {
  /** `volume` (workspace and writable layer), `memory` (its memory state on the node), or a shared `image`, `layer` or `base`. */
  disk: string
  size_bytes: number | null
  /** The volume: what its own filesystem uses; the others: what the node holds. */
  used_bytes: number | null
  /** What the node's storage holds for it (a volume keeps blocks its guest freed). */
  allocated_bytes: number | null
  /** One copy on the node serves other workspaces too: never counted as this one's. */
  shared: boolean
}

/** One of a node's filesystems: `data` (its data directory) or `volumes` (the volume storage). */
export interface LiveNodeDisk {
  disk: string
  size_bytes: number | null
  used_bytes: number | null
  available_bytes: number | null
}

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
  /** Its disks while it is on a node (awake or paused); null or absent asleep on disk or from an older Fleet. */
  disks?: LiveDisk[] | null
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

/** A scheduled wake held back because the organisation had used its month's awake time; the VM stayed as it was. */
export interface VmRefusedWake {
  event_id: string
  producer: { kind: LiveKind; id: string }
  at: string
  /** The plain sentence: which start was held back, why, and when it is made after all. */
  summary: string
}

/** `GET /portal/orgs/{org_id}/vm-events`: the last 30 days, each newest first. */
export interface VmEvents {
  events: VmKilledEvent[]
  /** Absent while an older igni server still answers during an upgrade. */
  refused_wakes?: VmRefusedWake[]
}

/** What a node's pull-through package cache holds, as the node last said; absent from a Fleet before 0.1.20. */
export interface LiveNodePackageCache {
  /** The node's configuration has a package cache. */
  configured: boolean
  /** The cache is switched on. */
  enabled: boolean
  /** It is answering. */
  listening: boolean
  objects: number
  bytes: number
  /** Its bounds: it keeps nothing above them. */
  max_objects: number
  max_bytes: number
  /** Requests it served from the cache, and requests it had to fetch. */
  hits: number
  misses: number
  last_error: string | null
}

export interface LiveNode {
  node_id: string
  vms: number
  memory_used_mib: number
  memory_capacity_mib: number | null
  /** Its whole CPU in use, in per cent of one CPU; null or absent from an older Fleet. */
  cpu_pct?: number | null
  cpus?: number | null
  /** Its filesystems; null or absent from an older Fleet. */
  disks?: LiveNodeDisk[] | null
  /** Its package cache; null or absent from a Fleet before 0.1.20. */
  package_cache?: LiveNodePackageCache | null
}

/** Suspended workspaces bound to an image their server does not keep, so they will not start. */
export interface UnstartableWorkspaces {
  /** The node; super admin only, null for an organisation's admin. */
  node_id: string | null
  image: string
  count: number
}

export interface LiveSummary {
  awake: number
  producers_total: number
  memory_used_mib: number
  memory_capacity_mib: number | null
  awake_seconds_today: number
  /** Starts waiting for room; absent from a server before 0.15.0. */
  waiting?: number
}

export interface CloudLive {
  reported_at: string | null
  stale: boolean
  interval_s: number
  summary: LiveSummary
  /** What the snapshot reports: network and disk traffic, and disk space, only from a Fleet that sends them. */
  figures?: UsageFigure[]
  producers: LiveProducer[]
  /** Super admin only. */
  nodes?: LiveNode[] | null
  /** Starts waiting for room, oldest first; absent from a server before 0.15.0. */
  waiting?: OrgWaiter[]
  /** The cloud applies this organisation's running limits as saved. */
  capacity_enforced?: boolean
  /** The suspended workspaces that will not start, by image; absent from an older server and when there are none. */
  unstartable?: UnstartableWorkspaces[]
}
