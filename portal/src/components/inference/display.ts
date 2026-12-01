import type { HealthState, NodeStatus } from '../../types'
import type { Status } from '../../ui/StatusDot'

/** A connection's state as the card's chip says it: a dot and a plain word. */
export const CONNECTION_STATE: Record<HealthState, { status: Status; word: string }> = {
  healthy: { status: 'ok', word: 'Connected' },
  degraded: { status: 'attention', word: 'Having trouble' },
  unknown: { status: 'attention', word: 'Not checked yet' },
  unreachable: { status: 'broken', word: 'Failed' },
}

/** Where a connection came from, in a word for the card's meta. */
export const SOURCE_WORD: Record<NodeStatus['source'], string> = {
  static: 'From server config',
  registered: 'Connected itself',
  pinned: 'Added here',
}

/** Where a connection came from, and therefore where to go to change it. */
export const SOURCE_DETAIL: Record<NodeStatus['source'], string> = {
  static: "It is set in this server's configuration. Change it there and restart the server.",
  registered: 'It connected itself when its GPU cluster started. Change it in whatever starts the cluster.',
  pinned: 'Someone added it here, in the portal.',
}

/** The reason a connection is not working, said on its card; null while it works. */
export function problemOf(node: NodeStatus): string | null {
  if (node.health.state === 'healthy') return null
  if (node.health.detail) return node.health.detail
  return node.health.state === 'unknown' ? 'igni has not reached it yet.' : 'It did not answer.'
}

export function percent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`
}

/** `count` as a share of a node's slots, 0 for a node with none. */
export function occupancy(count: number, maxConcurrent: number): number {
  return maxConcurrent > 0 ? count / maxConcurrent : 0
}

/**
 * An age as the server measured it, not rebuilt into a timestamp: that
 * would fold the browser's clock skew into a liveness decision.
 */
export function formatAge(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  return `${Math.round(seconds / 3600)} h ago`
}
