import type { InferenceStatus, NodeStatus } from '../../types'

export const INFERENCE_STATUS_KEY = ['inference-status']

/** Every node, in a stable order. */
export function nodesOf(status: InferenceStatus): NodeStatus[] {
  return [...status.nodes].sort((a, b) => a.id.localeCompare(b.id))
}

/** A connection's own page. */
export function connectionPath(id: string): string {
  return `/inference/nodes/${encodeURIComponent(id)}/edit`
}
