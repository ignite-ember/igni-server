import { describe, expect, test } from 'vitest'

import { auditAction, auditObject, auditSentence, groupNamesFrom, namesFrom, RESULT_WORD } from '../auditSentence'

describe('audit sentences', () => {
  test('a known route reads as a phrase, whatever its version prefix', () => {
    expect(auditAction({ method: 'POST', route: '/v1/portal/groups' })).toBe('created a group')
    expect(auditAction({ method: 'DELETE', route: '/v1/portal/api-keys/{key_id}' })).toBe('revoked an API key')
    expect(auditAction({ method: 'POST', route: '/v1/sign-in' })).toBe('signed in')
  })

  test("an organisation's own extension decisions read as such", () => {
    expect(auditAction({ method: 'POST', route: '/v1/portal/orgs/{org_id}/extensions/{client_id}/approve' })).toBe('approved an extension for the organisation')
    expect(auditAction({ method: 'POST', route: '/v1/portal/orgs/{org_id}/extensions/{client_id}/revoke' })).toBe('revoked an extension for the organisation')
  })

  test('the method matters, not only the route', () => {
    expect(auditAction({ method: 'PATCH', route: '/v1/portal/groups/{group_id}' })).toBe('changed a group')
    expect(auditAction({ method: 'DELETE', route: '/v1/portal/groups/{group_id}' })).toBe('deleted a group')
  })

  test('an unknown route falls back to a verb and the last fixed word', () => {
    expect(auditAction({ method: 'PUT', route: '/v1/nodes/{node_id}' })).toBe('changed nodes')
    expect(auditAction({ method: 'DELETE', route: '/v1/portal/odd_things/{id}' })).toBe('removed odd things')
    expect(auditAction({ method: 'POST', route: '/v1/portal/rebuild-index' })).toBe('acted on rebuild index')
  })

  test('the actor leads, and no actor is said in words', () => {
    expect(auditSentence({ method: 'POST', route: '/v1/portal/api-keys', actor_email: 'alex@x.io' })).toBe('alex@x.io created an API key')
    expect(auditSentence({ method: 'POST', route: '/v1/sign-in', actor_email: null })).toBe('Someone not signed in signed in')
  })

  test('with the team known, the actor and a person acted on read as their names', () => {
    const names = namesFrom([
      { user_id: 'u1', full_name: 'Alex Chen', email: 'alex@x.io' },
      { user_id: 'u2', full_name: null, email: 'bob@x.io' },
      { user_id: 'u3', full_name: null, email: null },
    ])
    expect([...names]).toEqual([
      ['u1', 'Alex Chen'],
      ['u2', 'bob@x.io'],
    ])
    const ev = { method: 'POST', route: '/v1/portal/team/{user_id}/reset-password', actor_email: 'alex@x.io', actor_user_id: 'u1' }
    expect(auditSentence({ ...ev, target_id: 'u2' }, names)).toBe("Alex Chen reset bob@x.io's password")
    expect(auditSentence({ ...ev, actor_user_id: 'u9', target_id: 'u9' }, names)).toBe("alex@x.io reset someone's password")
    expect(auditSentence({ ...ev, route: '/v1/portal/orgs/{org_id}/legal-holds/{user_id}', method: 'PUT', target_id: 'u2' }, names)).toBe('Alex Chen put a former member on hold (bob@x.io)')
    expect(auditSentence({ ...ev, route: '/v1/portal/orgs/{org_id}/producers/person/{user_id}/exports', detail: { person: 'u2' } }, names)).toContain('bob@x.io')
    expect(auditSentence({ ...ev, actor_user_id: 'u1' })).toBe("alex@x.io reset someone's password")
  })

  test('a named thing from the detail follows the action in quotes', () => {
    const ev = { method: 'POST', route: '/v1/portal/apps', actor_email: 'a@x.io' }
    expect(auditSentence({ ...ev, detail: { app: 'Triage bot' } })).toBe('a@x.io registered an app “Triage bot”')
    expect(auditObject({ detail: { extension: 'Fleet', version: '2.0', client: 'c' } })).toEqual({ thing: 'Fleet 2.0' })
    expect(auditObject({ detail: { client: 'CodeIndex' } })).toEqual({ thing: 'CodeIndex' })
    expect(auditObject({ detail: { name: 'Data science' } })).toEqual({ thing: 'Data science' })
    expect(auditObject({ detail: { subject: 'Bot' } })).toEqual({ thing: 'Bot' })
    expect(auditObject({ detail: { app: '  ' }, target_id: 'x' })).toBeNull()
    expect(auditObject({ detail: null, target_id: null })).toBeNull()
  })

  describe('the person acted on, as the server records them', () => {
    // The team list as the portal reads it: an invited member is in it, with status invited and no name yet.
    const names = namesFrom([
      { user_id: 'u1', full_name: 'Alex Chen', email: 'alex@x.io' },
      { user_id: 'u2', full_name: 'Bob Stone', email: 'bob@x.io' },
      { user_id: 'u7', full_name: null, email: 'new.hire@x.io' },
    ])
    const groups = groupNamesFrom([
      { id: 'g1', name: 'Design' },
      { id: 'g0', name: 'Default' },
    ])
    const by = { actor_email: 'alex@x.io', actor_user_id: 'u1' }

    test('an invitation names the invitee, by their address until they have a name', () => {
      const ev = { ...by, method: 'POST', route: '/v1/portal/team/invite', target_id: 'u7', detail: { person: 'u7', role: 'member' } }
      expect(auditSentence(ev, names)).toBe('Alex Chen invited new.hire@x.io')
      // The detail's person is enough on its own.
      expect(auditSentence({ ...ev, target_id: null }, names)).toBe('Alex Chen invited new.hire@x.io')
      // Somebody the page does not know stays "someone", never an id.
      expect(auditSentence({ ...ev, target_id: 'u9', detail: { person: 'u9', role: 'member' } }, names)).toBe('Alex Chen invited someone')
    })

    test('a move into a group names the person moved and the group', () => {
      const ev = { ...by, method: 'POST', route: '/v1/portal/groups/{group_id}/members', target_id: 'u2', detail: { person: 'u2', group_id: 'g1' } }
      expect(auditSentence(ev, names, groups)).toBe('Alex Chen moved Bob Stone into “Design”')
      // Without the groups, or with a group the page does not know, the group stays unnamed.
      expect(auditSentence(ev, names)).toBe('Alex Chen moved Bob Stone into a group')
      expect(auditSentence({ ...ev, detail: { person: 'u2', group_id: 'g9' } }, names, groups)).toBe('Alex Chen moved Bob Stone into a group')
    })

    test('taking someone out of a group names them and the group', () => {
      const ev = { ...by, method: 'DELETE', route: '/v1/portal/groups/{group_id}/members/{user_id}', target_id: 'u2', detail: { person: 'u2', group_id: 'g1' } }
      expect(auditSentence(ev, names, groups)).toBe('Alex Chen took Bob Stone out of “Design”')
      expect(auditSentence({ ...ev, target_id: null, detail: { person: 'u2', group_id: 'g1' } }, names, groups)).toBe('Alex Chen took Bob Stone out of “Design”')
    })

    test('making someone a super admin names them', () => {
      const ev = { ...by, method: 'POST', route: '/v1/portal/super-admins', target_id: 'u2' }
      expect(auditSentence(ev, names)).toBe('Alex Chen made Bob Stone a super admin')
      expect(auditSentence({ ...ev, target_id: null })).toBe('alex@x.io made someone a super admin')
    })

    test('a group id elsewhere only names a group where the sentence says "a group"', () => {
      const ev = { ...by, method: 'POST', route: '/v1/portal/api-keys', detail: { group_id: 'g1' } }
      expect(auditSentence(ev, names, groups)).toBe('Alex Chen created an API key')
    })
  })

  test('results read Allowed, Refused, Failed', () => {
    expect(RESULT_WORD).toEqual({ success: 'Allowed', denied: 'Refused', error: 'Failed' })
  })
})
