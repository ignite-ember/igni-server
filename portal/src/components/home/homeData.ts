/**
 * Home's numbers, worked out from what the portal already reads. Pure
 * functions, so each section's mapping is tested apart from the page; a
 * number the server does not send is left out, never estimated.
 */

import type {
  ApiKey,
  AuditEvent,
  Erasure,
  HeldExtensionUpdate,
  InferenceStatus,
  LicenceModuleStatus,
  LicenceNotice,
  NodeStatus,
  OrgGroupDetail,
  OrgGroupMembership,
  OrgSpaceQuota,
  OrganisationExtensionList,
  ProducerExport,
  RegisteredClient,
  TeamMember,
  UsageDataPoint,
  VmProfileRequest,
  VmProfilesOverview,
} from '../../types'
import { MODULE_NAMES, LICENCE_STATE } from '../extensions/modules'
import { CONNECTION_STATE, problemOf } from '../inference/display'
import { connectionName, connectionPath } from '../inference/fleet'
import { DOCS_URL } from '../layout/sidebarResources'
import { clientPath } from '../../lib/registeredClients'
import { profilePath } from '../profiles/paths'
import { cloudProfileOf } from '../profiles/assignments'
import { awaitingOf, packagesOf } from '../profiles/privilegedAreas'
import { rankOf, type Rank } from '../people/ranks'
import type { TeamTab } from '../team/teamKinds'
import type { Status } from '../../ui/StatusDot'
import { countOf } from '../../utils/plural'
import { cacheShare } from './homeInsights'

const DAY = 86_400_000


/** A person's name, or their address when they have not given one. */
export function nameOf(m: Pick<TeamMember, 'full_name' | 'email'>): string {
  return m.full_name || m.email
}

// ─── Needs you ──────────────────────────────────────────────────────

export type NeedTone = 'danger' | 'live'

/** One thing waiting on an admin, with the one action that goes to it. */
export interface NeedItem {
  id: string
  tone: NeedTone
  /** What kind of thing it is, the row's category word. */
  category: string
  title: string
  body?: string
  /** The button names its target; `to` is a portal page, `href` opens a new tab. */
  action: { label: string; to?: string; href?: string }
}

/** "“A” and “B”", "“A”, “B” and 1 more". */
function listNames(names: string[], max = 2): string {
  const quoted = names.map((n) => `“${n}”`)
  if (quoted.length <= max) return quoted.join(' and ')
  return `${quoted.slice(0, max).join(', ')} and ${quoted.length - max} more`
}

/** Setup requests from apps and extensions, waiting for an org admin. */
export function profileRequestNeeds(requests: VmProfileRequest[]): NeedItem[] {
  const pending = requests.filter((r) => r.state === 'pending')
  if (pending.length === 0) return []
  const one = pending.length === 1 ? pending[0] : null
  return [
    {
      id: 'profile-requests',
      tone: 'live',
      category: 'Cloud workspaces',
      title: one ? `${one.subject.name} asks for a workspace setup` : `${pending.length} workspace setup requests are waiting`,
      body: one ? 'It names the packages and the size it wants. Nothing runs until you approve it.' : `From ${listNames(pending.map((r) => r.subject.name))}.`,
      action: { label: one ? `Review ${one.subject.name}'s request` : `Review ${pending.length} requests`, to: '/cloud-workspaces?tab=profiles' },
    },
  ]
}

/** Profiles whose last build was refused for privileged changes not yet approved: a super admin's to review. */
export function profileApprovalNeeds(overview: VmProfilesOverview | undefined, org: string | null = null): NeedItem[] {
  if (!overview) return []
  return overview.profiles
    .filter((p) => awaitingOf(p).length > 0)
    .map((p) => {
      const waiting = awaitingOf(p)
      const owners = packagesOf(waiting)
      const from = owners.length > 1 ? `${owners.slice(0, -1).join(', ')} and ${owners[owners.length - 1]}` : owners[0]
      return {
        id: `profile-approval-${p.id}`,
        tone: 'live' as const,
        category: 'Cloud workspaces',
        title: `${p.name} is waiting for your approval`,
        body: `Its last build was refused for ${countOf(waiting.length, 'privileged change')} from ${from}. The layer is not built until you decide.`,
        action: { label: `Review ${p.name}`, to: profilePath(p.id, org) },
      }
    })
}

/** Extensions the server offers that this organisation has not approved: nothing reaches it until an admin does. */
export function orgExtensionNeeds(list: OrganisationExtensionList | 'unavailable' | undefined): NeedItem[] {
  if (!list || list === 'unavailable') return []
  const waiting = list.extensions.filter((e) => !e.approved && e.decided_at === null)
  if (waiting.length === 0) return []
  const one = waiting.length === 1 ? waiting[0] : null
  return [
    {
      id: 'org-extensions',
      tone: 'live',
      category: 'Extensions',
      title: one ? `${one.extension?.name ?? one.name} is available to approve` : `${waiting.length} extensions are available to approve`,
      body: one ? 'It acts in your organisation only once you approve it.' : `${listNames(waiting.map((e) => e.extension?.name ?? e.name))}. None acts here until you approve it.`,
      action: { label: one ? `Review ${one.extension?.name ?? one.name}` : `Review ${waiting.length} extensions`, to: '/extensions' },
    },
  ]
}

/** Extensions and platform components that registered and wait for a super admin, each pointing to its own page on the Server menu. */
export function pendingClientNeeds(clients: RegisteredClient[]): NeedItem[] {
  return clients
    .filter((c) => c.state === 'pending')
    .map((c) => {
      const platform = c.kind === 'platform'
      return {
        id: `client-${c.client_id}`,
        tone: 'live' as const,
        category: platform ? 'Platform' : 'Extensions',
        title: `${c.name} is waiting for approval`,
        body: platform
          ? "Check its thumbprint against the component's own log before you approve it."
          : "Check its thumbprint against the extension's own log before you approve it.",
        action: { label: `Review ${c.name}`, to: clientPath(c) },
      }
    })
}

/** New extension versions that ask for more than the approved one, held until a super admin decides. */
export function heldUpdateNeeds(held: HeldExtensionUpdate[]): NeedItem[] {
  return held.map((h) => ({
    id: `held-${h.client_id}`,
    tone: 'live' as const,
    category: 'Extensions',
    title: `${h.name} ${h.version} asks for more access`,
    body: h.approved_version ? `People keep ${h.approved_version} until you decide.` : 'Nobody gets it until you decide.',
    action: { label: `Review ${h.name} ${h.version}`, to: clientPath({ kind: 'service', client_id: h.client_id }) },
  }))
}

/** Connections that are not answering, with the reason the server gives. */
export function connectionNeeds(inference: InferenceStatus, canManage: boolean): NeedItem[] {
  return inference.nodes
    .filter((n) => n.health.state === 'degraded' || n.health.state === 'unreachable')
    .map((n) => {
      const failed = n.health.state === 'unreachable'
      return {
        id: `connection-${n.id}`,
        tone: failed ? ('danger' as const) : ('live' as const),
        category: 'Models',
        title: `${connectionName(n)} ${failed ? 'failed' : 'is having trouble'}`,
        body: problemOf(n) ?? undefined,
        action: canManage ? { label: `Open ${connectionName(n)}`, to: connectionPath(n.id) } : { label: 'Open Models', to: '/models' },
      }
    })
}

/** The licence banner's warnings, for the super admin who can install a new licence. */
export function licenceNeeds(notice: LicenceNotice): NeedItem[] {
  const items: NeedItem[] = notice.warnings.map((w) => ({
    id: `licence-${w.module}`,
    tone: w.state === 'read_only' || w.state === 'unlicensed' ? ('danger' as const) : ('live' as const),
    category: 'Licence',
    title: `${MODULE_NAMES[w.module]}: ${LICENCE_STATE[w.state].word.toLowerCase()}`,
    body: w.message,
    action: { label: 'Open the licence', to: '/services?tab=licence' },
  }))
  if (notice.clock) {
    items.unshift({
      id: 'licence-clock',
      tone: 'danger',
      category: 'Licence',
      title: "This server's clock is behind",
      body: notice.clock,
      action: { label: 'Open the licence', to: '/services?tab=licence' },
    })
  }
  return items
}

/** The server's startup warnings; the fix is in its configuration, so the action is the guide. */
export function deploymentNeeds(notices: string[]): NeedItem[] {
  return notices.map((message, i) => ({
    id: `deployment-${i}`,
    tone: 'live' as const,
    category: 'This server',
    title: message,
    action: { label: 'Open the self-hosting guide', href: `${DOCS_URL}/self-hosting-the-server` },
  }))
}

/** An export is in progress until it is ready or failed. */
export function exportInProgress(e: ProducerExport): boolean {
  return e.state === 'requested' || e.state === 'handed_out'
}

/** A former member's or app's workspace on its way to deletion (a hold is not in progress). */
export function erasureInProgress(e: Erasure): boolean {
  return e.state === 'scheduled' || e.state === 'erasing'
}

/** Exports being prepared and workspaces waiting to be deleted. */
export function dataRequestNeeds(exports: ProducerExport[], erasures: Erasure[]): NeedItem[] {
  const exporting = exports.filter(exportInProgress).length
  const erasing = erasures.filter(erasureInProgress).length
  const total = exporting + erasing
  if (total === 0) return []
  const parts = [
    exporting > 0 && `${countOf(exporting, 'export')} being prepared`,
    erasing > 0 && `${countOf(erasing, 'workspace')} waiting to be deleted`,
  ].filter(Boolean)
  return [
    {
      id: 'data-requests',
      tone: 'live',
      category: 'Activity & compliance',
      title: `${countOf(total, 'data request')} in progress`,
      body: `${parts.join(' · ')}.`,
      action: { label: 'Open Retention', to: '/compliance?tab=retention' },
    },
  ]
}

/** Invitations a week old that nobody accepted. */
export function staleInviteNeeds(members: TeamMember[], now: number): NeedItem[] {
  const stale = members.filter((m) => m.status === 'invited' && now - new Date(m.joined_at).getTime() > 7 * DAY)
  if (stale.length === 0) return []
  return [
    {
      id: 'stale-invites',
      tone: 'live',
      category: 'Team',
      title: stale.length === 1 ? `${nameOf(stale[0])} has not joined after a week` : `${stale.length} people have not joined after a week`,
      body: stale.length === 1 ? 'Resend the invite, or withdraw it.' : `${listNames(stale.map(nameOf))}. Resend each invite, or withdraw it.`,
      action: { label: 'Open Invited', to: '/team?tab=invited' },
    },
  ]
}

/** Accounts an admin made that still hold their temporary password. */
export function passwordNeeds(members: TeamMember[]): NeedItem[] {
  const waiting = members.filter((m) => m.status === 'active' && m.must_change_password)
  if (waiting.length === 0) return []
  return [
    {
      id: 'passwords',
      tone: 'live',
      category: 'Team',
      title: waiting.length === 1 ? `${nameOf(waiting[0])} has not set a password` : `${waiting.length} people have not set a password`,
      body: 'They still hold the temporary password an admin gave them.',
      action: { label: 'Open Password not set', to: '/team?tab=password' },
    },
  ]
}

/** Keys that stop working within 14 days: your own by name, everyone else's together. */
export function keyNeeds(keys: ApiKey[], meId: string | undefined, now: number, includeOthers: boolean): NeedItem[] {
  const soon = keys.filter((k) => {
    if (k.expired) return false
    const left = new Date(k.expires_at).getTime() - now
    return left > 0 && left <= 14 * DAY
  })
  const mine = soon.filter((k) => k.user_id === meId)
  const others = soon.filter((k) => k.user_id !== meId)
  const items: NeedItem[] = mine.map((k) => {
    const days = Math.max(1, Math.round((new Date(k.expires_at).getTime() - now) / DAY))
    return {
      id: `key-${k.key_id}`,
      tone: 'live' as const,
      category: 'API keys',
      title: `Your key “${k.name}” expires in ${countOf(days, 'day')}`,
      body: 'Anything using it stops working then. Create a new key and swap it in.',
      action: { label: 'Open your API keys', to: '/settings?tab=keys' },
    }
  })
  if (includeOthers && others.length > 0) {
    items.push({
      id: 'keys-others',
      tone: 'live',
      category: 'API keys',
      title: `${countOf(others.length, 'key')} of other people ${others.length === 1 ? 'expires' : 'expire'} within 14 days`,
      body: `${listNames(others.map((k) => k.name))}.`,
      action: { label: "Open everyone's keys", to: '/settings?tab=everyone' },
    })
  }
  return items
}

/** Failures first, then everything else in the order it was found. */
export function sortNeeds(items: NeedItem[]): NeedItem[] {
  return [...items.filter((i) => i.tone === 'danger'), ...items.filter((i) => i.tone !== 'danger')]
}

// ─── Usage ──────────────────────────────────────────────────────────

/** The UTC day of a time, as the usage endpoint writes it. */
function isoDay(t: number): string {
  return new Date(t).toISOString().slice(0, 10)
}

/** Every day of the window, oldest first, with zeros for days nobody used igni. */
export function fillDays(points: UsageDataPoint[], days: number, now: number): UsageDataPoint[] {
  const byDay = new Map(points.map((p) => [p.date.slice(0, 10), p]))
  const out: UsageDataPoint[] = []
  for (let i = days - 1; i >= 0; i--) {
    const date = isoDay(now - i * DAY)
    out.push(byDay.get(date) ?? { date, input_tokens: 0, output_tokens: 0, total_tokens: 0, request_count: 0 })
  }
  return out
}

/** The busiest day of a series, or null when nobody used igni. */
export function busiestDay(points: UsageDataPoint[]): UsageDataPoint | null {
  let best: UsageDataPoint | null = null
  for (const p of points) if (p.total_tokens > 0 && (!best || p.total_tokens > best.total_tokens)) best = p
  return best
}

/** Days in the window on which igni was used at all. */
export function activeDays(points: UsageDataPoint[]): number {
  return points.filter((p) => p.request_count > 0 || p.total_tokens > 0).length
}

export interface PersonUsage {
  userId: string
  name: string
  rank: Rank
  tokens: number
  requests: number
  /** Their share of the busiest person's tokens, 0–1, for the bar. */
  share: number
  /** The share of their input the prompt cache served; null when no provider reported its cache. */
  cached: number | null
}

/** The people who used igni most in the last 30 days (the team list's own window), busiest first. */
export function busiestPeople(members: TeamMember[], limit = 5, superAdminId?: string): PersonUsage[] {
  const used = members.filter((m) => m.total_tokens > 0).sort((a, b) => b.total_tokens - a.total_tokens || b.total_requests - a.total_requests)
  const top = used[0]?.total_tokens ?? 0
  return used.slice(0, limit).map((m) => ({
    userId: m.user_id,
    name: nameOf(m),
    rank: rankOf(m, m.user_id === superAdminId),
    tokens: m.total_tokens,
    requests: m.total_requests,
    share: top > 0 ? m.total_tokens / top : 0,
    cached: cacheShare(m.cache_read_tokens, m.cache_reported_input_tokens),
  }))
}

export interface GroupUsage {
  groupId: string
  name: string
  people: number
  tokens: number
  share: number
  /** The share of its members' input the prompt cache served; null when no provider reported its cache. */
  cached: number | null
}

interface GroupTally {
  groupId: string
  name: string
  people: number
  tokens: number
  /** Summed over the members whose provider reported its cache; null while none has. */
  cacheRead: number | null
  cacheOf: number | null
}

const plus = (sum: number | null, n: number | null | undefined) => (n == null ? sum : (sum ?? 0) + n)

/** Tokens per group, summed over its members; only groups whose people used igni. */
export function usageByGroup(members: TeamMember[], memberships: OrgGroupMembership[]): GroupUsage[] {
  const groupOf = new Map(memberships.map((m) => [m.user_id, m]))
  const totals = new Map<string, GroupTally>()
  for (const m of members) {
    const g = groupOf.get(m.user_id)
    if (!g || m.total_tokens <= 0) continue
    const row = totals.get(g.group_id) ?? { groupId: g.group_id, name: g.group_name, people: 0, tokens: 0, cacheRead: null, cacheOf: null }
    row.people += 1
    row.tokens += m.total_tokens
    row.cacheRead = plus(row.cacheRead, m.cache_read_tokens)
    row.cacheOf = plus(row.cacheOf, m.cache_reported_input_tokens)
    totals.set(g.group_id, row)
  }
  const rows = [...totals.values()].sort((a, b) => b.tokens - a.tokens)
  const all = rows.reduce((s, r) => s + r.tokens, 0)
  return rows.map(({ cacheRead, cacheOf, ...r }) => ({ ...r, share: all > 0 ? r.tokens / all : 0, cached: cacheShare(cacheRead, cacheOf) }))
}

// ─── People ─────────────────────────────────────────────────────────

export interface RankCount {
  rank: Rank
  /** The plural, as the chip reads after its count ("3 Members"). */
  label: string
  count: number
  /** The Team tab that lists them. */
  tab: TeamTab
}

export interface PeopleSummary {
  /** Joined and not deactivated. */
  inTeam: number
  /** Of those, used igni in the last 7 days. */
  activeWeek: number
  invited: number
  passwordNotSet: number
  deactivated: number
  ranks: RankCount[]
}

const RANK_TAB: Record<Rank, TeamTab> = { super_admin: 'admins', admin: 'admins', member: 'members', invited: 'invited', password: 'password' }
const RANK_PLURAL: Record<Rank, [string, string]> = {
  super_admin: ['Super admin', 'Super admins'],
  admin: ['Admin', 'Admins'],
  member: ['Member', 'Members'],
  invited: ['Invited', 'Invited'],
  password: ['Password not set', 'Password not set'],
}
const RANK_ORDER: Rank[] = ['super_admin', 'admin', 'member', 'password', 'invited']

export function peopleSummary(members: TeamMember[], now: number, superAdminId?: string): PeopleSummary {
  const live = members.filter((m) => m.status !== 'deactivated')
  const joined = live.filter((m) => m.status === 'active')
  const activeWeek = joined.filter((m) => m.last_active && now - new Date(m.last_active).getTime() <= 7 * DAY).length
  const tally = new Map<Rank, number>()
  for (const m of live) {
    const r = rankOf(m, m.user_id === superAdminId)
    tally.set(r, (tally.get(r) ?? 0) + 1)
  }
  return {
    inTeam: joined.length,
    activeWeek,
    invited: live.filter((m) => m.status === 'invited').length,
    passwordNotSet: joined.filter((m) => m.must_change_password).length,
    deactivated: members.length - live.length,
    ranks: RANK_ORDER.filter((r) => (tally.get(r) ?? 0) > 0).map((r) => {
      const n = tally.get(r)!
      return { rank: r, label: RANK_PLURAL[r][n === 1 ? 0 : 1], count: n, tab: RANK_TAB[r] }
    }),
  }
}

// ─── Cloud workspaces ───────────────────────────────────────────────

export interface ProfileUse {
  id: string
  name: string
  isDefault: boolean
  withinCaps: boolean
  groups: number
  /** People in the groups that use it; null when the memberships could not be read. */
  people: number | null
  apps: number
}

/** Each profile with the groups, people and apps that use it; an app in a group uses its group's, and one without uses the default. */
export function profileUse(overview: VmProfilesOverview, memberships: OrgGroupMembership[] | null): ProfileUse[] {
  const profileOf = (id: string | null) => id ?? overview.default_profile_id
  const peopleIn = new Map<string, number>()
  for (const m of memberships ?? []) peopleIn.set(m.group_id, (peopleIn.get(m.group_id) ?? 0) + 1)
  return overview.profiles.map((p) => {
    const groups = (overview.groups ?? []).filter((g) => profileOf(g.vm_profile_id) === p.id)
    return {
      id: p.id,
      name: p.name,
      isDefault: p.id === overview.default_profile_id,
      withinCaps: p.within_caps,
      groups: groups.length,
      people: memberships ? groups.reduce((s, g) => s + (peopleIn.get(g.id) ?? 0), 0) : null,
      apps: (overview.apps ?? []).filter((a) => profileOf(cloudProfileOf(a, overview)) === p.id).length,
    }
  })
}

/** App spaces used against the smaller of the organisation's limit and the server's; null allowed is no limit. */
export function spaceUse(quota: OrgSpaceQuota): { used: number; allowed: number | null } {
  const limits = [quota.max_spaces, quota.caps?.max_spaces_per_org].filter((v): v is number => typeof v === 'number')
  return { used: quota.spaces, allowed: limits.length > 0 ? Math.min(...limits) : null }
}

// ─── Models ─────────────────────────────────────────────────────────

export interface ConnectionChip {
  id: string
  /** What the connection is called, shown in place of its id. */
  name: string
  models: string[]
  status: Status
  word: string
  problem: string | null
}

export function connectionChips(nodes: NodeStatus[]): ConnectionChip[] {
  return [...nodes]
    .sort((a, b) => connectionName(a).localeCompare(connectionName(b)) || a.id.localeCompare(b.id))
    .map((n) => ({ id: n.id, name: connectionName(n), models: n.models, ...CONNECTION_STATE[n.health.state], problem: problemOf(n) }))
}

/** "2 of 3 connected", or what is wrong when none is. */
export function connectionsLine(nodes: NodeStatus[]): string {
  if (nodes.length === 0) return 'None connected'
  const ok = nodes.filter((n) => n.health.state === 'healthy').length
  return ok === nodes.length ? `${countOf(ok, 'connection')}, all connected` : `${ok} of ${nodes.length} connected`
}

// ─── Licence ────────────────────────────────────────────────────────

export interface LicenceRow {
  module: LicenceModuleStatus['module']
  name: string
  status: LicenceModuleStatus
  /** "Expires in 40 days", "Read-only in 12 days"; null with nothing to count down. */
  countdown: string | null
  /** "Up to 50 people"; null when the licence names no band or the module is not licensed. */
  band: string | null
}

export function licenceRows(modules: LicenceModuleStatus[]): LicenceRow[] {
  return modules.map((m) => {
    let countdown: string | null = null
    if (m.days_left !== null && m.state === 'valid') countdown = m.days_left <= 0 ? 'Expires today' : `Expires in ${countOf(m.days_left, 'day')}`
    if (m.days_left !== null && m.state === 'grace') countdown = m.days_left <= 0 ? 'Read-only from today' : `Read-only in ${countOf(m.days_left, 'day')}`
    return {
      module: m.module,
      name: MODULE_NAMES[m.module],
      status: m,
      countdown,
      band: m.state !== 'unlicensed' && m.users !== null ? `Up to ${countOf(m.users, 'person', 'people')}` : null,
    }
  })
}

// ─── Activity ───────────────────────────────────────────────────────

export interface RecentEvent {
  event: AuditEvent
  /** How many times in a row the same person did the same thing with the same result. */
  times: number
}

/** The newest events, a run of the same act folded into one row, at most `limit` rows. */
export function recentEvents(events: AuditEvent[], limit = 8): RecentEvent[] {
  const rows: RecentEvent[] = []
  for (const e of [...events].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))) {
    const last = rows[rows.length - 1]
    const same = last && last.event.actor_email === e.actor_email && last.event.method === e.method && last.event.route === e.route && last.event.outcome === e.outcome
    if (same) last.times += 1
    else rows.push({ event: e, times: 1 })
  }
  return rows.slice(0, limit)
}

// ─── A member's group ───────────────────────────────────────────────

/** A member's own group from the list everybody may read. */
export function groupFor(groups: OrgGroupDetail[], groupId: string | undefined): OrgGroupDetail | null {
  return groups.find((g) => g.id === groupId) ?? null
}

// ─── At a glance ────────────────────────────────────────────────────

/** The licence in one line: the paid module that runs out soonest, or why there is nothing to count down. */
export function licenceGlance(installed: boolean, modules: LicenceModuleStatus[]): { value: string; hint: string } {
  if (!installed) return { value: 'None installed', hint: 'Paid extensions stay off without one' }
  const live = modules.filter((m) => m.state === 'valid' || m.state === 'grace')
  if (live.length === 0) return { value: 'Nothing licensed', hint: `${countOf(modules.length, 'extension')} not licensed` }
  const dated = live.filter((m) => m.days_left !== null).sort((a, b) => a.days_left! - b.days_left!)
  const soonest = dated[0]
  if (!soonest) return { value: `${countOf(live.length, 'extension')} licensed`, hint: 'No end date' }
  const left = soonest.days_left!
  return {
    value: left <= 0 ? 'Ends today' : `${countOf(left, 'day')} left`,
    hint: `${MODULE_NAMES[soonest.module]}${soonest.state === 'grace' ? ', in its grace period' : ''} · ${countOf(live.length, 'extension')} licensed`,
  }
}

/** Keys that stop working within 14 days, soonest first. */
export function expiringKeys(keys: ApiKey[], now: number): ApiKey[] {
  return keys
    .filter((k) => !k.expired && new Date(k.expires_at).getTime() > now && new Date(k.expires_at).getTime() - now <= 14 * DAY)
    .sort((a, b) => a.expires_at.localeCompare(b.expires_at))
}
