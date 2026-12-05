/** Home's mapping from what the server sends to what each section says. */
import { describe, expect, test } from 'vitest'

import type {
  ApiKey,
  AuditEvent,
  Erasure,
  InferenceStatus,
  LicenceModuleStatus,
  NodeStatus,
  OrgGroupMembership,
  ProducerExport,
  RegisteredClient,
  TeamMember,
  VmProfileRequest,
  VmProfilesOverview,
} from '../../../types'
import {
  activeDays,
  busiestDay,
  busiestPeople,
  connectionChips,
  connectionNeeds,
  connectionsLine,
  expiringKeys,
  licenceGlance,
  dataRequestNeeds,
  deploymentNeeds,
  fillDays,
  groupFor,
  heldUpdateNeeds,
  keyNeeds,
  licenceNeeds,
  licenceRows,
  passwordNeeds,
  peopleSummary,
  orgExtensionNeeds,
  pendingClientNeeds,
  profileApprovalNeeds,
  profileRequestNeeds,
  profileUse,
  recentEvents,
  sortNeeds,
  spaceUse,
  staleInviteNeeds,
  usageByGroup,
} from '../homeData'
import { BROWSER, OVERVIEW, REFUSED_BUILD, STANDARD } from '../../../test/fixtures/vmProfiles'
import { homeTabsFor } from '../homeTabs'
import { niceCeiling, shortDay, trendGeometry } from '../trendGeometry'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const DAY = 86_400_000
const ago = (days: number) => new Date(NOW - days * DAY).toISOString()
const ahead = (days: number) => new Date(NOW + days * DAY).toISOString()

function member(over: Partial<TeamMember>): TeamMember {
  return {
    id: over.user_id ?? 'u',
    user_id: 'u',
    email: 'u@x.com',
    full_name: null,
    role: 'member',
    status: 'active',
    total_requests: 0,
    total_tokens: 0,
    last_active: null,
    joined_at: ago(30),
    ...over,
  }
}

function node(id: string, state: NodeStatus['health']['state'], detail: string | null = null): NodeStatus {
  return { id, models: [`${id}-model`], health: { state, detail, latency_ms: 1 } } as NodeStatus
}

const inference = (nodes: NodeStatus[]) => ({ nodes }) as InferenceStatus

describe('Needs you', () => {
  test('pending workspace requests: one names its app, several are counted, decided ones are ignored', () => {
    const req = (name: string, state: VmProfileRequest['state']) => ({ subject: { kind: 'app', id: name, name }, state }) as VmProfileRequest
    expect(profileRequestNeeds([req('Bot', 'approved'), req('X', 'rejected')])).toEqual([])
    const [one] = profileRequestNeeds([req('Bot', 'pending'), req('X', 'approved')])
    expect(one.title).toBe('Bot asks for a workspace setup')
    expect(one.action).toEqual({ label: "Review Bot's request", to: '/cloud-workspaces?tab=profiles' })
    const [many] = profileRequestNeeds([req('A', 'pending'), req('B', 'pending'), req('C', 'pending')])
    expect(many.title).toBe('3 workspace setup requests are waiting')
    expect(many.body).toBe('From “A”, “B” and 1 more.')
    expect(many.action.label).toBe('Review 3 requests')
  })

  test('a profile whose refused build waits for approval is one row to its page; approved or ready ones are not', () => {
    expect(profileApprovalNeeds(undefined)).toEqual([])
    expect(profileApprovalNeeds(OVERVIEW)).toEqual([])
    const ready = { ...STANDARD, last_build: { ...REFUSED_BUILD, state: 'ready' as const, refused: null } }
    const approved = { ...STANDARD, id: 'p-ok', last_build: { ...REFUSED_BUILD, awaiting_approval: [] } }
    const waiting = { ...BROWSER, last_build: REFUSED_BUILD }
    const items = profileApprovalNeeds({ ...OVERVIEW, profiles: [ready, approved, waiting] })
    expect(items).toEqual([
      {
        id: 'profile-approval-p-browser',
        tone: 'live',
        category: 'Cloud workspaces',
        title: 'Browser is waiting for your approval',
        body: 'Its last build was refused for 2 privileged changes from ssl-cert and the setup script. The layer is not built until you decide.',
        action: { label: 'Review Browser', to: '/cloud-workspaces/profiles/p-browser' },
      },
    ])
  })

  test('an extension the organisation never decided on is offered for approval; a revoked one is not nagged', () => {
    const entry = (name: string, approved: boolean, decided_at: string | null) => ({
      client_id: name, name, service_url: 'https://x', extension: null, service_grants: [], approved, decided_at,
    })
    expect(orgExtensionNeeds(undefined)).toEqual([])
    expect(orgExtensionNeeds('unavailable')).toEqual([])
    const [one] = orgExtensionNeeds({ org_id: 'o', awaiting: 2, extensions: [entry('CodeIndex', false, null), entry('Notes', false, ago(1)), entry('Fleet', true, ago(2))] })
    expect(one.title).toBe('CodeIndex is available to approve')
    expect(one.action).toEqual({ label: 'Review CodeIndex', to: '/extensions' })
    const [many] = orgExtensionNeeds({ org_id: 'o', awaiting: 2, extensions: [entry('A', false, null), entry('B', false, null)] })
    expect(many.title).toBe('2 extensions are available to approve')
    expect(orgExtensionNeeds({ org_id: 'o', awaiting: 0, extensions: [entry('Fleet', true, ago(2))] })).toEqual([])
  })

  test('a waiting extension goes to its own page', () => {
    const clients = [
      { client_id: 'c 1', name: 'CodeIndex', state: 'pending' },
      { client_id: 'c2', name: 'Fleet', state: 'approved' },
    ] as RegisteredClient[]
    const items = pendingClientNeeds(clients)
    expect(items).toHaveLength(1)
    expect(items[0].title).toBe('CodeIndex is waiting for approval')
    expect(items[0].action).toEqual({ label: 'Review CodeIndex', to: '/services/c%201' })
  })

  test('a waiting platform component goes to its page under Platform, an extension to its page under All extensions', () => {
    const clients = [
      { client_id: 'gw 1', name: 'Fleet gateway', state: 'pending', kind: 'platform' },
      { client_id: 'c2', name: 'CodeIndex', state: 'pending', kind: 'service' },
    ] as RegisteredClient[]
    const [gateway, codeindex] = pendingClientNeeds(clients)
    expect(gateway).toMatchObject({ category: 'Platform', action: { label: 'Review Fleet gateway', to: '/platform/gw%201' } })
    expect(gateway.body).toBe("Check its thumbprint against the component's own log before you approve it.")
    expect(codeindex).toMatchObject({ category: 'Extensions', action: { to: '/services/c2' } })
    expect(codeindex.body).toBe("Check its thumbprint against the extension's own log before you approve it.")
  })

  test('a held update names its version and what people keep meanwhile', () => {
    const base = { client_id: 'c1', name: 'Fleet', version: '2.0', service: 's', extension_id: 'e', sha256: 'x', uploaded_at: ago(1), comparison: { wider: true, added: [] } }
    const [kept] = heldUpdateNeeds([{ ...base, approved_version: '1.0' }])
    expect(kept.title).toBe('Fleet 2.0 asks for more access')
    expect(kept.body).toBe('People keep 1.0 until you decide.')
    expect(kept.action).toEqual({ label: 'Review Fleet 2.0', to: '/services/c1' })
    expect(heldUpdateNeeds([{ ...base, approved_version: null }])[0].body).toBe('Nobody gets it until you decide.')
  })

  test('connections in trouble carry the reason; a failure is red; healthy and unchecked ones wait on nobody', () => {
    const items = connectionNeeds(inference([node('a', 'healthy'), node('b', 'degraded', 'Bad key'), node('c', 'unreachable'), node('d', 'unknown')]), true)
    expect(items.map((i) => i.id)).toEqual(['connection-b', 'connection-c'])
    expect(items[0]).toMatchObject({ title: 'b is having trouble', body: 'Bad key', tone: 'live', action: { label: 'Open b', to: '/inference/nodes/b/edit' } })
    expect(items[1]).toMatchObject({ title: 'c failed', body: 'It did not answer.', tone: 'danger' })
  })

  test('an org admin who cannot manage connections is sent to Models', () => {
    expect(connectionNeeds(inference([node('b', 'degraded')]), false)[0].action).toEqual({ label: 'Open Models', to: '/models' })
  })

  test('licence warnings name the module and state; read-only is red; a clock behind comes first', () => {
    const items = licenceNeeds({
      warnings: [
        { module: 'fleet', state: 'grace', message: 'Fleet lapsed.' },
        { module: 'codeindex', state: 'read_only', message: 'Read only.' },
      ],
      clock: 'The clock is behind.',
    })
    expect(items.map((i) => i.title)).toEqual(["This server's clock is behind", 'Fleet: grace period', 'CodeIndex: read-only'])
    expect(items.map((i) => i.tone)).toEqual(['danger', 'live', 'danger'])
    expect(items[1]).toMatchObject({ body: 'Fleet lapsed.', action: { to: '/services?tab=licence' } })
    expect(licenceNeeds({ warnings: [] })).toEqual([])
  })

  test('server warnings are their own sentence, with the self-hosting guide', () => {
    const [item] = deploymentNeeds(['Sign-in codes go to the log.'])
    expect(item.title).toBe('Sign-in codes go to the log.')
    expect(item.action.href).toBe('https://igni.sh/docs/self-hosting-the-server')
    expect(item.action.to).toBeUndefined()
  })

  test('data requests count exports being prepared and workspaces waiting to be deleted', () => {
    const ex = (state: ProducerExport['state']) => ({ state }) as ProducerExport
    const er = (state: Erasure['state']) => ({ state }) as Erasure
    expect(dataRequestNeeds([ex('ready'), ex('failed')], [er('held'), er('erased')])).toEqual([])
    const [item] = dataRequestNeeds([ex('requested'), ex('handed_out'), ex('ready')], [er('scheduled'), er('erasing'), er('held')])
    expect(item.title).toBe('4 data requests in progress')
    expect(item.body).toBe('2 exports being prepared · 2 workspaces waiting to be deleted.')
    expect(item.action).toEqual({ label: 'Open Retention', to: '/compliance?tab=retention' })
    expect(dataRequestNeeds([ex('requested')], [])[0].body).toBe('1 export being prepared.')
    expect(dataRequestNeeds([], [er('scheduled')])[0].title).toBe('1 data request in progress')
  })

  test('only invites older than a week are stale', () => {
    const fresh = member({ user_id: 'a', status: 'invited', email: 'a@x.com', joined_at: ago(6.9) })
    const old = member({ user_id: 'b', status: 'invited', email: 'b@x.com', joined_at: ago(8) })
    const older = member({ user_id: 'c', status: 'invited', email: 'c@x.com', full_name: 'Cy', joined_at: ago(20) })
    expect(staleInviteNeeds([fresh, member({ joined_at: ago(40) })], NOW)).toEqual([])
    const [one] = staleInviteNeeds([fresh, old], NOW)
    expect(one.title).toBe('b@x.com has not joined after a week')
    expect(one.action).toEqual({ label: 'Open Invited', to: '/team?tab=invited' })
    const [two] = staleInviteNeeds([old, older], NOW)
    expect(two.title).toBe('2 people have not joined after a week')
    expect(two.body).toContain('“b@x.com” and “Cy”')
  })

  test('temporary passwords still held', () => {
    expect(passwordNeeds([member({ must_change_password: false })])).toEqual([])
    expect(passwordNeeds([member({ status: 'invited', must_change_password: true })])).toEqual([])
    const [one] = passwordNeeds([member({ full_name: 'Ann', must_change_password: true })])
    expect(one.title).toBe('Ann has not set a password')
    expect(one.action.to).toBe('/team?tab=password')
    expect(passwordNeeds([member({ user_id: 'a', must_change_password: true }), member({ user_id: 'b', must_change_password: true })])[0].title).toBe(
      '2 people have not set a password',
    )
  })

  test('keys expiring within 14 days: yours by name, others together, expired and later ones left out', () => {
    const key = (id: string, user: string, expires: string, expired = false) => ({ key_id: id, name: id, user_id: user, expires_at: expires, expired, created_at: ago(80), last_used_at: null }) as ApiKey
    const keys = [key('soon', 'me', ahead(5)), key('edge', 'me', ahead(14)), key('later', 'me', ahead(15)), key('gone', 'me', ago(1)), key('flag', 'me', ahead(3), true), key('theirs', 'bob', ahead(2))]
    const items = keyNeeds(keys, 'me', NOW, true)
    expect(items.map((i) => i.title)).toEqual(['Your key “soon” expires in 5 days', 'Your key “edge” expires in 14 days', '1 key of other people expires within 14 days'])
    expect(items[0].action.to).toBe('/settings?tab=keys')
    expect(items[2].action.to).toBe('/settings?tab=everyone')
    expect(keyNeeds(keys, 'me', NOW, false).map((i) => i.id)).toEqual(['key-soon', 'key-edge'])
    expect(keyNeeds([key('h', 'me', new Date(NOW + 3_600_000).toISOString())], 'me', NOW, false)[0].title).toBe('Your key “h” expires in 1 day')
  })

  test('failures go first, the rest keep their order', () => {
    const n = (id: string, tone: 'live' | 'danger') => ({ id, tone, category: '', title: id, action: { label: '' } })
    expect(sortNeeds([n('a', 'live'), n('b', 'danger'), n('c', 'live'), n('d', 'danger')]).map((i) => i.id)).toEqual(['b', 'd', 'a', 'c'])
  })
})

describe('Usage', () => {
  const p = (date: string, total: number, requests = 1) => ({ date, input_tokens: total, output_tokens: 0, total_tokens: total, request_count: requests })

  test('every day of the window, oldest first, zeros where nothing happened', () => {
    const days = fillDays([p('2026-11-30', 50), p('2026-12-01T00:00:00', 70)], 3, NOW)
    expect(days.map((d) => [d.date, d.total_tokens])).toEqual([
      ['2026-11-29', 0],
      ['2026-11-30', 50],
      ['2026-12-01T00:00:00', 70],
    ])
    expect(fillDays([], 30, NOW)).toHaveLength(30)
  })

  test('busiest day and days used', () => {
    expect(busiestDay([p('a', 0, 0), p('b', 0, 0)])).toBeNull()
    expect(busiestDay([p('a', 5), p('b', 9), p('c', 9)])?.date).toBe('b')
    expect(activeDays([p('a', 0, 0), p('b', 0, 2), p('c', 4, 0)])).toBe(2)
  })

  test('busiest people: only those who used it, busiest first, share of the top, rank pips', () => {
    const people = busiestPeople(
      [
        member({ user_id: 'a', full_name: 'Ann', total_tokens: 100, role: 'admin' }),
        member({ user_id: 'b', email: 'b@x.com', total_tokens: 400, total_requests: 3 }),
        member({ user_id: 'c', total_tokens: 0 }),
        member({ user_id: 'd', total_tokens: 400, total_requests: 9 }),
      ],
      2,
      'a',
    )
    expect(people.map((x) => [x.userId, x.share])).toEqual([
      ['d', 1],
      ['b', 1],
    ])
    expect(people[1].name).toBe('b@x.com')
    const all = busiestPeople([member({ user_id: 'a', full_name: 'Ann', total_tokens: 100, role: 'admin' }), member({ user_id: 'b', total_tokens: 400 })], 5, 'a')
    expect(all[1]).toMatchObject({ name: 'Ann', rank: 'super_admin', share: 0.25 })
    expect(busiestPeople([member({ total_tokens: 0 })])).toEqual([])
  })

  test('usage by group sums its members and shares the whole', () => {
    const ms: OrgGroupMembership[] = [
      { user_id: 'a', group_id: 'g1', group_name: 'Platform', is_default: false },
      { user_id: 'b', group_id: 'g1', group_name: 'Platform', is_default: false },
      { user_id: 'c', group_id: 'g2', group_name: 'Default', is_default: true },
    ]
    const rows = usageByGroup([member({ user_id: 'a', total_tokens: 30 }), member({ user_id: 'b', total_tokens: 30 }), member({ user_id: 'c', total_tokens: 40 }), member({ user_id: 'z', total_tokens: 99 })], ms)
    expect(rows).toEqual([
      { groupId: 'g1', name: 'Platform', people: 2, tokens: 60, share: 60 / 100, cached: null },
      { groupId: 'g2', name: 'Default', people: 1, tokens: 40, share: 40 / 100, cached: null },
    ])
    expect(usageByGroup([member({ user_id: 'a', total_tokens: 0 })], ms)).toEqual([])
  })

  test("each person's share of their input the prompt cache served, only where a provider reported it", () => {
    const people = busiestPeople([
      member({ user_id: 'a', total_tokens: 900, cache_read_tokens: 880, cache_reported_input_tokens: 1000 }),
      member({ user_id: 'b', total_tokens: 800, cache_read_tokens: null, cache_reported_input_tokens: null }),
      member({ user_id: 'c', total_tokens: 700 }),
      member({ user_id: 'd', total_tokens: 600, cache_read_tokens: 0, cache_reported_input_tokens: 500 }),
    ])
    expect(people.map((x) => [x.userId, x.cached])).toEqual([
      ['a', 0.88],
      ['b', null],
      ['c', null],
      ['d', 0],
    ])
  })

  test("a group's cache share is its reporting members' reads over their reported input, never diluted by the others", () => {
    const ms: OrgGroupMembership[] = [
      { user_id: 'a', group_id: 'g1', group_name: 'Platform', is_default: false },
      { user_id: 'b', group_id: 'g1', group_name: 'Platform', is_default: false },
      { user_id: 'c', group_id: 'g1', group_name: 'Platform', is_default: false },
      { user_id: 'd', group_id: 'g2', group_name: 'Default', is_default: true },
    ]
    const rows = usageByGroup(
      [
        member({ user_id: 'a', total_tokens: 50, cache_read_tokens: 900, cache_reported_input_tokens: 1000 }),
        member({ user_id: 'b', total_tokens: 40, cache_read_tokens: 100, cache_reported_input_tokens: 1000 }),
        member({ user_id: 'c', total_tokens: 30_000, cache_read_tokens: null, cache_reported_input_tokens: null }),
        member({ user_id: 'd', total_tokens: 10 }),
      ],
      ms,
    )
    expect(rows.map((r) => [r.name, r.cached])).toEqual([
      ['Platform', 0.5],
      ['Default', null],
    ])
  })

  test('the trend: a round axis top, points across the width, bars only on days with requests', () => {
    expect(niceCeiling(0)).toBe(1)
    expect(niceCeiling(7)).toBe(10)
    expect(niceCeiling(130)).toBe(200)
    expect(niceCeiling(400)).toBe(500)
    expect(niceCeiling(500)).toBe(500)
    expect(niceCeiling(1000)).toBe(1000)
    const g = trendGeometry([p('2026-11-30', 0, 0), p('2026-12-01', 10, 4)], 258)
    expect(g.top).toBe(10)
    expect(g.xs).toEqual([44, 244])
    expect(g.ys[0]).toBeGreaterThan(g.ys[1])
    expect(g.ys[1]).toBe(12)
    expect(g.bars[0].h).toBe(0)
    expect(g.bars[1].h).toBe(34)
    expect(g.line.startsWith('M44.0,')).toBe(true)
    expect(g.area.endsWith('Z')).toBe(true)
    expect(shortDay('2026-12-01')).toBe('1 Dec')
  })
})

describe('People', () => {
  test('active this week out of those who joined, the invited, passwords, and the rank mix with its tab', () => {
    const s = peopleSummary(
      [
        member({ user_id: 'me', role: 'admin', last_active: ago(1) }),
        member({ user_id: 'a', role: 'admin', last_active: ago(7.5) }),
        member({ user_id: 'b', last_active: ago(6) }),
        member({ user_id: 'c', must_change_password: true }),
        member({ user_id: 'd', status: 'invited' }),
        member({ user_id: 'e', status: 'deactivated', last_active: ago(1) }),
      ],
      NOW,
      'me',
    )
    expect(s).toMatchObject({ inTeam: 4, activeWeek: 2, invited: 1, passwordNotSet: 1, deactivated: 1 })
    expect(s.ranks).toEqual([
      { rank: 'super_admin', label: 'Super admin', count: 1, tab: 'admins' },
      { rank: 'admin', label: 'Admin', count: 1, tab: 'admins' },
      { rank: 'member', label: 'Member', count: 1, tab: 'members' },
      { rank: 'password', label: 'Password not set', count: 1, tab: 'password' },
      { rank: 'invited', label: 'Invited', count: 1, tab: 'invited' },
    ])
    expect(peopleSummary([member({ user_id: 'a' }), member({ user_id: 'b' })], NOW).ranks).toEqual([{ rank: 'member', label: 'Members', count: 2, tab: 'members' }])
  })
})

describe('Cloud workspaces', () => {
  const overview = {
    default_profile_id: 'p1',
    profiles: [
      { id: 'p1', name: 'Standard', within_caps: true },
      { id: 'p2', name: 'Big', within_caps: false },
    ],
    groups: [
      { id: 'g1', name: 'Default', vm_profile_id: null },
      { id: 'g2', name: 'Data', vm_profile_id: 'p2' },
    ],
    apps: [
      { id: 'a1', name: 'Bot', vm_profile_id: 'p2', group_id: null },
      // In Data, it gets Data's Big, not its own Standard.
      { id: 'a2', name: 'Grouped', vm_profile_id: 'p1', group_id: 'g2' },
    ],
  } as unknown as VmProfilesOverview
  const ms = [
    { user_id: 'u1', group_id: 'g1' },
    { user_id: 'u2', group_id: 'g2' },
    { user_id: 'u3', group_id: 'g2' },
  ] as OrgGroupMembership[]

  test("each profile with the groups, people and apps on it; no profile means the default, an app in a group its group's", () => {
    expect(profileUse(overview, ms)).toEqual([
      { id: 'p1', name: 'Standard', isDefault: true, withinCaps: true, groups: 1, people: 1, apps: 0 },
      { id: 'p2', name: 'Big', isDefault: false, withinCaps: false, groups: 1, people: 2, apps: 2 },
    ])
    expect(profileUse(overview, null)[0].people).toBeNull()
  })

  test('app spaces against the smaller limit, or none', () => {
    const q = (max: number | null, cap: number | null) => ({ spaces: 3, max_spaces: max, caps: { max_spaces_per_org: cap } }) as never
    expect(spaceUse(q(null, null))).toEqual({ used: 3, allowed: null })
    expect(spaceUse(q(10, null))).toEqual({ used: 3, allowed: 10 })
    expect(spaceUse(q(null, 8))).toEqual({ used: 3, allowed: 8 })
    expect(spaceUse(q(10, 8))).toEqual({ used: 3, allowed: 8 })
    expect(spaceUse(q(0, 8))).toEqual({ used: 3, allowed: 0 })
  })
})

describe('Models', () => {
  test('chips in id order with the card words and the reason', () => {
    expect(connectionChips([node('b', 'unreachable'), node('a', 'healthy')])).toEqual([
      { id: 'a', name: 'a', models: ['a-model'], status: 'ok', word: 'Connected', problem: null },
      { id: 'b', name: 'b', models: ['b-model'], status: 'broken', word: 'Failed', problem: 'It did not answer.' },
    ])
  })

  test('a connection added under a name is shown and ordered by it, never by its generated id', () => {
    const named = (id: string, name: string) => ({ ...node(id, 'unreachable'), name })
    const chips = connectionChips([named('a-9f00aa11', 'zeta'), named('z-0b11cc22', 'alpha')])
    expect(chips.map((c) => [c.name, c.id])).toEqual([
      ['alpha', 'z-0b11cc22'],
      ['zeta', 'a-9f00aa11'],
    ])
    const [need] = connectionNeeds(inference([named('gpu-3f9a1c2e', 'gpu')]), true)
    expect(need.title).toBe('gpu failed')
    expect(need.action).toEqual({ label: 'Open gpu', to: '/inference/nodes/gpu-3f9a1c2e/edit' })
  })

  test('a line for the server strip', () => {
    expect(connectionsLine([])).toBe('None connected')
    expect(connectionsLine([node('a', 'healthy')])).toBe('1 connection, all connected')
    expect(connectionsLine([node('a', 'healthy'), node('b', 'degraded')])).toBe('1 of 2 connected')
  })
})

describe('Licence', () => {
  const m = (over: Partial<LicenceModuleStatus>) => ({ module: 'fleet', state: 'valid', users: null, days_left: null, ...over }) as LicenceModuleStatus

  test('days left while valid or in grace, and the band when one is named', () => {
    expect(licenceRows([m({ days_left: 40, users: 50 })])[0]).toMatchObject({ name: 'Fleet', countdown: 'Expires in 40 days', band: 'Up to 50 people' })
    expect(licenceRows([m({ days_left: 0 })])[0].countdown).toBe('Expires today')
    expect(licenceRows([m({ state: 'grace', days_left: 12, users: 1 })])[0]).toMatchObject({ countdown: 'Read-only in 12 days', band: 'Up to 1 person' })
    expect(licenceRows([m({ state: 'grace', days_left: 0 })])[0].countdown).toBe('Read-only from today')
    expect(licenceRows([m({ state: 'read_only', days_left: 3 })])[0].countdown).toBeNull()
    expect(licenceRows([m({ state: 'unlicensed', users: 50 })])[0]).toMatchObject({ countdown: null, band: null })
  })
})

describe('Activity', () => {
  const ev = (id: string, at: string, route = '/v1/portal/groups', actor = 'a@x.com', outcome: AuditEvent['outcome'] = 'success') =>
    ({ id, occurred_at: at, actor_email: actor, method: 'POST', route, outcome }) as AuditEvent

  test('newest first, a run of the same act folded, at most the limit', () => {
    const rows = recentEvents([ev('1', ago(3)), ev('2', ago(1)), ev('3', ago(2)), ev('4', ago(0.5), '/v1/portal/api-keys'), ev('5', ago(4), '/v1/portal/groups', 'b@x.com'), ev('6', ago(5), '/v1/portal/groups', 'b@x.com', 'denied')], 3)
    expect(rows.map((r) => [r.event.id, r.times])).toEqual([
      ['4', 1],
      ['2', 3],
      ['5', 1],
    ])
  })
})

describe("A member's group", () => {
  test('found in the list by id, or nothing', () => {
    const groups = [{ id: 'g1' }, { id: 'g2' }] as never[]
    expect(groupFor(groups, 'g2')).toEqual({ id: 'g2' })
    expect(groupFor(groups, undefined)).toBeNull()
  })
})

describe('At a glance', () => {
  const m = (over: Partial<LicenceModuleStatus>) => ({ module: 'fleet', state: 'valid', users: null, days_left: null, ...over }) as LicenceModuleStatus

  test('the licence: none, nothing licensed, no end date, or the soonest end', () => {
    expect(licenceGlance(false, [])).toEqual({ value: 'None installed', hint: 'Paid extensions stay off without one' })
    expect(licenceGlance(true, [m({ state: 'unlicensed' }), m({ state: 'read_only' })])).toEqual({ value: 'Nothing licensed', hint: '2 extensions not licensed' })
    expect(licenceGlance(true, [m({})])).toEqual({ value: '1 extension licensed', hint: 'No end date' })
    expect(licenceGlance(true, [m({ module: 'codeindex', days_left: 90 }), m({ days_left: 12, state: 'grace' }), m({ module: 'artifacts', state: 'unlicensed', days_left: 1 })])).toEqual({
      value: '12 days left',
      hint: 'Fleet, in its grace period · 2 extensions licensed',
    })
    expect(licenceGlance(true, [m({ days_left: 0 })]).value).toBe('Ends today')
  })

  test('keys that expire within 14 days, soonest first', () => {
    const key = (id: string, expires: string, expired = false) => ({ key_id: id, expires_at: expires, expired }) as ApiKey
    expect(expiringKeys([key('a', ahead(10)), key('b', ahead(2)), key('c', ahead(14)), key('d', ahead(15)), key('e', ago(1)), key('f', ahead(1), true)], NOW).map((k) => k.key_id)).toEqual(['b', 'a', 'c'])
  })

  test('which tabs each role gets', () => {
    expect(homeTabsFor(false, false)).toEqual(['overview', 'usage'])
    expect(homeTabsFor(false, true)).toEqual(['overview', 'usage'])
    expect(homeTabsFor(true, false)).toEqual(['overview', 'usage', 'people', 'cloud'])
    expect(homeTabsFor(true, true)).toEqual(['overview', 'usage', 'people', 'cloud', 'licence', 'server'])
  })
})
