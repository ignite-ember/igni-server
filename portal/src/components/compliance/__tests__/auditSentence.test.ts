import { describe, expect, test } from 'vitest'

import { auditAction, auditObject, auditSentence, namesFrom, RESULT_WORD } from '../auditSentence'

describe('audit sentences', () => {
  test('a known route reads as a phrase, whatever its version prefix', () => {
    expect(auditAction({ method: 'POST', route: '/v1/portal/groups' })).toBe('created a group')
    expect(auditAction({ method: 'DELETE', route: '/v1/portal/api-keys/{key_id}' })).toBe('revoked an API key')
    expect(auditAction({ method: 'POST', route: '/v1/sign-in' })).toBe('signed in')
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

  test('results read Allowed, Refused, Failed', () => {
    expect(RESULT_WORD).toEqual({ success: 'Allowed', denied: 'Refused', error: 'Failed' })
  })
})
