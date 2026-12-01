import { describe, expect, test } from 'vitest'

import { auditAction, auditSentence, RESULT_WORD } from '../auditSentence'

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

  test('results read Allowed, Refused, Failed', () => {
    expect(RESULT_WORD).toEqual({ success: 'Allowed', denied: 'Refused', error: 'Failed' })
  })
})
