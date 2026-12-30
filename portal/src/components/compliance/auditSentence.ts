/**
 * An audit event as a sentence ("Alex Chen created an API key").
 *
 * The server records the method and the route template; until it sends a
 * sentence of its own, the portal builds one here. Known routes get a
 * phrase; anything else falls back to a verb from the method and a noun
 * from the route, and the raw route stays in the row's details.
 */

import type { AuditEvent, AuditOutcome } from '../../types'

/** "METHOD template-without-/v1/portal" → what the actor did. */
const PHRASES: Record<string, string> = {
  'POST /api-keys': 'created an API key',
  'DELETE /api-keys/{key_id}': 'revoked an API key',
  'POST /apps': 'registered an app',
  'PATCH /apps/{app_id}': 'changed an app',
  'DELETE /apps/{app_id}': 'deleted an app',
  'POST /apps/{app_id}/discard': 'discarded an app',
  'PUT /apps/{app_id}/keys': "replaced an app's keys",
  'PUT /apps/{app_id}/extensions/{extension_id}': "changed an app's extensions",
  'POST /apps/{app_id}/vm-credential': 'turned on background access for an app',
  'POST /clients/{client_id}/approve': 'approved an extension',
  'POST /clients/{client_id}/revoke': 'revoked an extension',
  'DELETE /clients/{client_id}': 'removed an extension',
  'POST /clients/{client_id}/held-update/approve': "approved an extension's update",
  'POST /clients/{client_id}/held-update/reject': "rejected an extension's update",
  'PUT /clients/{client_id}/availability': 'changed which organisations an extension is available to',
  'POST /groups': 'created a group',
  'PATCH /groups/{group_id}': 'changed a group',
  'DELETE /groups/{group_id}': 'deleted a group',
  'POST /groups/{group_id}/copy': 'copied a group',
  'POST /groups/{group_id}/members': 'moved someone into a group',
  'DELETE /groups/{group_id}/members/{user_id}': 'took someone out of a group',
  'POST /organizations': 'created an organisation',
  'POST /organizations/{org_id}/domains': 'added a domain to an organisation',
  'DELETE /organizations/{org_id}/domains/{domain}': 'removed a domain from an organisation',
  'POST /super-admins': 'made someone a super admin',
  'DELETE /super-admins/{user_id}': 'removed a super admin',
  'PUT /licence': 'installed a licence',
  'PUT /orgs/{org_id}/retention': 'changed how long former members are kept',
  'PUT /orgs/{org_id}/legal-holds/{user_id}': 'put a former member on hold',
  'DELETE /orgs/{org_id}/legal-holds/{user_id}': 'released a hold on a former member',
  'PUT /orgs/{org_id}/legal-holds/apps/{app_id}': 'put an app on hold',
  'DELETE /orgs/{org_id}/legal-holds/apps/{app_id}': 'released a hold on an app',
  'POST /orgs/{org_id}/members/{user_id}/discard': "deleted a former member's workspace",
  'POST /orgs/{org_id}/extensions/{client_id}/approve': 'approved an extension for the organisation',
  'POST /orgs/{org_id}/extensions/{client_id}/revoke': 'revoked an extension for the organisation',
  'POST /orgs/{org_id}/vm-profiles': 'created a cloud workspace profile',
  'PUT /orgs/{org_id}/vm-profiles/{profile_id}': 'changed a cloud workspace profile',
  'DELETE /orgs/{org_id}/vm-profiles/{profile_id}': 'deleted a cloud workspace profile',
  'POST /orgs/{org_id}/vm-profile-requests/{request_id}/approve': 'approved a workspace setup request',
  'POST /orgs/{org_id}/vm-profile-requests/{request_id}/reject': 'rejected a workspace setup request',
  'PUT /orgs/{org_id}/groups/{group_id}/vm-profile': "changed a group's workspace profile",
  'PUT /orgs/{org_id}/groups/{group_id}/space-profiles': "changed how many workspaces a group's people may keep",
  'POST /me/spaces': 'made a cloud workspace of their own',
  'PATCH /me/spaces/{space_id}': 'changed one of their cloud workspaces',
  'DELETE /me/spaces/{space_id}': 'deleted one of their cloud workspaces',
  'DELETE /orgs/{org_id}/spaces/{space_id}': "deleted someone's cloud space",
  'PUT /orgs/{org_id}/apps/{app_id}/vm-profile': "changed an app's workspace profile",
  'PUT /orgs/{org_id}/run-quota': "changed the organisation's agent limits",
  'PUT /run-caps': "changed the server's default agent limits",
  'PUT /vm-caps': "changed the server's workspace size limits",
  'PUT /retention-caps': "changed the server's retention limit",
  'DELETE /vm-credentials/{credential_id}': 'revoked background access',
  'POST /team/invite': 'invited someone',
  'POST /team/accounts': 'created an account with a temporary password',
  'DELETE /team/{user_id}': 'removed someone from the team',
  'PATCH /team/{user_id}/role': "changed someone's role",
  'PATCH /team/{user_id}/status': 'deactivated or reactivated someone',
  'POST /team/{user_id}/revoke-sessions': 'signed someone out everywhere',
  'POST /team/{user_id}/reset-password': "reset someone's password",
  'GET /access-review': 'opened the access review',
  'GET /orgs/{org_id}/exports/{export_id}/download': "downloaded a former member's data",
  'POST /sign-in': 'signed in',
  'POST /oauth/authorize': 'signed in to an extension',
}

const VERBS: Record<string, string> = { POST: 'did', PUT: 'changed', PATCH: 'changed', DELETE: 'removed' }

/** The route without its version prefix, so `/v1/portal/groups` and `/v1/groups` key alike. */
function shortRoute(route: string): string {
  return route.replace(/^\/v1(\/portal)?/, '') || '/'
}

/** The last fixed word of a route, as plain words: `/orgs/{id}/vm-profiles` → "vm profiles". */
function nounOf(route: string): string {
  const parts = shortRoute(route).split('/').filter((p) => p && !p.startsWith('{'))
  return (parts[parts.length - 1] ?? 'something').replace(/[-_]/g, ' ')
}

/** What happened, without who did it. */
export function auditAction(event: Pick<AuditEvent, 'method' | 'route'>): string {
  const phrase = PHRASES[`${event.method} ${shortRoute(event.route)}`]
  if (phrase) return phrase
  const verb = VERBS[event.method] ?? event.method.toLowerCase()
  return verb === 'did' ? `acted on ${nounOf(event.route)}` : `${verb} ${nounOf(event.route)}`
}

/** Who people are, by user id, for the actor and a person acted on: their name, or their address when they have none. */
export type PeopleNames = ReadonlyMap<string, string>

/** Groups' names by id, for an event whose detail names a group (`group_id`). */
export type GroupNames = ReadonlyMap<string, string>

type SentenceEvent = Pick<AuditEvent, 'method' | 'route' | 'actor_email'> & Partial<Pick<AuditEvent, 'actor_user_id' | 'target_id' | 'detail'>>

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)

/**
 * What was acted on, when the event says: a person (by id, resolved to
 * their name) or a named thing from the event's detail (an app, an
 * extension and its version, a profile, a request's subject).
 */
export function auditObject(event: Pick<SentenceEvent, 'target_id' | 'detail'>, names?: PeopleNames): { person: string } | { thing: string } | null {
  const d = event.detail ?? {}
  const personId = text(d.person) ?? event.target_id ?? null
  const person = personId ? names?.get(personId) : undefined
  if (person) return { person }
  const extension = text(d.extension)
  const thing = text(d.app) ?? (extension ? [extension, text(d.version)].filter(Boolean).join(' ') : null) ?? text(d.client) ?? text(d.name) ?? text(d.subject)
  return thing ? { thing } : null
}

/**
 * "Alex Chen created a group"; "Alex Chen reset Bob's password"; "Alex
 * Chen registered an app “Triage bot”"; "Alex Chen moved Bob into
 * “Design”". The actor is their name when it is known, else their
 * address; someone signed out is "Someone not signed in". A group named
 * in the detail (`group_id`) replaces "a group" when its name is known.
 */
export function auditSentence(event: SentenceEvent, names?: PeopleNames, groups?: GroupNames): string {
  const actor = (event.actor_user_id ? names?.get(event.actor_user_id) : undefined) ?? event.actor_email ?? 'Someone not signed in'
  let action = auditAction(event)
  const object = auditObject(event, names)
  if (object && 'person' in object) {
    action = /\bsomeone\b/.test(action) ? action.replace(/\bsomeone\b/, object.person) : `${action} (${object.person})`
  } else if (object) {
    action = `${action} “${object.thing}”`
  }
  const groupId = text(event.detail?.group_id)
  const group = groupId ? groups?.get(groupId) : undefined
  if (group) action = action.replace(/\ba group\b/, `“${group}”`)
  return `${actor} ${action}`
}

/** Each person's name by user id, from the team list; the address stands in for a missing name. */
export function namesFrom(members: { user_id: string; full_name: string | null; email: string | null }[] | undefined): PeopleNames {
  return new Map((members ?? []).flatMap((m) => {
    const name = m.full_name || m.email
    return name ? [[m.user_id, name] as const] : []
  }))
}

/** Each group's name by id. */
export function groupNamesFrom(groups: { id: string; name: string }[] | undefined): GroupNames {
  return new Map((groups ?? []).map((g) => [g.id, g.name] as const))
}

/** The result as a word, the same in the filter and the table. */
export const RESULT_WORD: Record<AuditOutcome, string> = {
  success: 'Allowed',
  denied: 'Refused',
  error: 'Failed',
}
