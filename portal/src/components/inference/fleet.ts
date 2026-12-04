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

/** Where a connection is added. */
export const NEW_CONNECTION_PATH = '/inference/nodes/new'

/** One served model's page under its connection; a model id may hold ':' and '/', so it is one encoded segment. */
export function modelPath(id: string, model: string): string {
  return `/inference/nodes/${encodeURIComponent(id)}/models/${encodeURIComponent(model)}`
}

/** Where a connection's pages lead back to: the organisation's Models & limits, where its connections are. */
export const CONNECTIONS_BACK = { to: '/models', label: 'Models & limits' }

/** Where a super admin viewing another organisation's connection goes back to: every organisation's. */
export const SERVER_BACK = { to: '/inference', label: 'All models & limits' }
