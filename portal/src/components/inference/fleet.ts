import type { InferenceStatus, NodeStatus, PinnedNode } from '../../types'

export const INFERENCE_STATUS_KEY = ['inference-status']

/** What a connection is called: the name it was added under, or its id when it has none. */
export function connectionName(node: NodeStatus | PinnedNode): string {
  return node.name ?? ('node_id' in node ? node.node_id : node.id)
}

/** Every node, in a stable order: by name, then by id for two with one name. */
export function nodesOf(status: InferenceStatus): NodeStatus[] {
  return [...status.nodes].sort((a, b) => connectionName(a).localeCompare(connectionName(b)) || a.id.localeCompare(b.id))
}

/** A connection's own page. */
export function connectionPath(id: string): string {
  return `/inference/nodes/${encodeURIComponent(id)}/edit`
}

/** One served model's page under its connection; a model id may hold ':' and '/', so it is one encoded segment. */
export function modelPath(id: string, model: string): string {
  return `/inference/nodes/${encodeURIComponent(id)}/models/${encodeURIComponent(model)}`
}

/** Where a connection's pages lead back to: the server's list, or an organisation admin's own Models page. */
export function connectionsBack(own: boolean, superAdmin: boolean): { to: string; label: string } {
  return own && !superAdmin ? { to: '/models', label: 'Models' } : { to: '/inference', label: 'Model connections' }
}
