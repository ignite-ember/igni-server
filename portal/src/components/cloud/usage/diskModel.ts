/** Disk used: the sizes as read, and whether the snapshot's Fleet measures disks at all. */

import { formatMib } from '../live/liveModel'
import type { CloudLive } from '../live/types'

/** Bytes in the memory figures' units (1 GB is 1024 MB). */
export function formatBytes(bytes: number): string {
  return formatMib(bytes / (1024 * 1024))
}

/** Whether the snapshot comes from a Fleet that measures disks (0.1.16 on), even with no workspace on a node. */
export function reportsDiskSpace(live: CloudLive): boolean {
  return (live.figures ?? []).includes('disk_space') || live.producers.some((p) => p.disks) || (live.nodes ?? []).some((n) => n.disks)
}
