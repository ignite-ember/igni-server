/** Whose a connection is, and who may manage it — including a server that predates the question. */
import { describe, expect, test } from 'vitest'

import type { BackendKindInfo, InferenceStatus, NodeStatus, UserMe } from '../../../types'
import { managesConnection, scopeOf, serverHasOrgConnections } from '../scope'

const ME: UserMe = { user_id: 'u', email: null, full_name: null, created_at: null, role: 'admin', org_id: 'org-a' }

function status(nodes: Partial<NodeStatus>[]): InferenceStatus {
  return { nodes, total_in_flight: 0, total_capacity: 0, utilization: 0, registration_enabled: false, heartbeat_interval_seconds: 60 } as InferenceStatus
}

describe('scope', () => {
  test('a connection with no scope is shared, as every one on an older server is', () => {
    expect(scopeOf({})).toBe('shared')
    expect(scopeOf({ scope: 'organization' })).toBe('organization')
  })

  test('an organisation admin manages its own organisation’s, not a shared one or another organisation’s', () => {
    expect(managesConnection({ scope: 'organization', owner_org_id: 'org-a' }, ME)).toBe(true)
    expect(managesConnection({ scope: 'shared', owner_org_id: null }, ME)).toBe(false)
    expect(managesConnection({}, ME)).toBe(false)
    expect(managesConnection({ scope: 'organization', owner_org_id: 'org-b' }, ME)).toBe(false)
  })

  test('a member manages none, a super admin every one, and nobody signed in none', () => {
    expect(managesConnection({ scope: 'organization', owner_org_id: 'org-a' }, { ...ME, role: 'member' })).toBe(false)
    expect(managesConnection({}, { ...ME, role: 'member', is_super_admin: true })).toBe(true)
    expect(managesConnection({ scope: 'organization', owner_org_id: 'org-a' }, undefined)).toBe(false)
  })

  test('the server knows organisations’ own connections by a scope on one, or by its sign-in table', () => {
    const old: BackendKindInfo[] = [{ kind: 'openai', wire: 'openai', methods: [{ method: 'none', settings: [], optional: [], secret: null }] }]
    const current: BackendKindInfo[] = [
      { kind: 'openai', wire: 'openai', methods: [{ method: 'none', settings: [], optional: [], secret: null, server_identity: false }] },
    ]
    expect(serverHasOrgConnections(status([{ id: 'n' }]), old)).toBe(false)
    expect(serverHasOrgConnections(undefined, undefined)).toBe(false)
    expect(serverHasOrgConnections(status([{ id: 'n', scope: 'shared' }]), old)).toBe(true)
    expect(serverHasOrgConnections(status([]), current)).toBe(true)
  })
})
