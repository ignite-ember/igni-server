import type { BackendKindInfo, ConnectionScope, InferenceStatus, NodeStatus, PinnedNode, UserMe } from '../../types'

/** A connection's scope; a server before per-organisation connections reports none, and all of its are shared. */
export function scopeOf(node: Pick<NodeStatus, 'scope'>): ConnectionScope {
  return node.scope ?? 'shared'
}

/** The chip a connection carries on an organisation's own page. */
export const SCOPE_WORD: Record<ConnectionScope, string> = {
  shared: 'Shared',
  organization: 'This organisation',
}

/**
 * Whether this server knows connections an organisation owns. An older one
 * reports no scope on its connections and no `server_identity` on its
 * sign-in methods; there, an organisation admin's page stays read-only.
 */
export function serverHasOrgConnections(status: InferenceStatus | undefined, table: BackendKindInfo[] | undefined): boolean {
  if (status?.nodes.some((n) => n.scope !== undefined)) return true
  return Boolean(table?.some((row) => row.methods.some((m) => m.server_identity !== undefined)))
}

/** Whether *me* may test, edit and remove *node*: a super admin any, an organisation admin its own organisation's. */
export function managesConnection(node: Pick<NodeStatus, 'scope' | 'owner_org_id'>, me: UserMe | undefined): boolean {
  if (!me) return false
  if (me.is_super_admin) return true
  return me.role === 'admin' && scopeOf(node) === 'organization' && (node.owner_org_id ?? me.org_id) === me.org_id
}

/** Whether *me* is an admin of the organisation they are acting in. */
export function isOrgAdmin(me: UserMe | undefined): boolean {
  return me?.role === 'admin'
}

/** Why an organisation admin sees a shared connection without changing it. */
export function sharedReadOnlyNote(node: Pick<PinnedNode, 'available_to'>): string {
  return node.available_to === 'chosen'
    ? 'Shared with your organisation and others the super admin chose, so only a super admin can change it.'
    : 'Shared with every organisation on this server, so only a super admin can change it.'
}
