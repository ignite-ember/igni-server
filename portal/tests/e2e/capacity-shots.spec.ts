/**
 * Pictures of the running limits and the wait for room (capacity plan §C6),
 * for looking at rather than asserting, light and dark: Server limits'
 * "Running at once", an organisation's Limits tab as a super admin and as an
 * org admin (capped, applying, an old Fleet, a refusal), an app's Cloud tab
 * (a priority to choose, and one set by the organisation), a profile's page,
 * Usage's "Waiting for room" (a super admin's Details, an org admin's, and
 * nothing waiting) and the Organisations list's count.
 *
 *   PORTAL_E2E_SHOTS=1 SHOT_DIR=… npx playwright test capacity-shots
 *
 * The API is the Home recording (`fixtures/api/04-dashboard.json`) for the
 * shell, with the running limits written here to the shapes the server
 * sends; `waiting` is the shared contract example
 * (`src/test/contract/cloud-live-capacity.example.json`), named as the
 * server names it. Output lands in `shots/capacity/`, which is gitignored.
 */

import { test, expect, type Locator, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { showWholePane } from './pane'

const OUT = process.env.SHOT_DIR ?? 'shots/capacity'
const HERE = dirname(fileURLToPath(import.meta.url))
const SHELL = JSON.parse(readFileSync(join(HERE, 'fixtures', 'api', '04-dashboard.json'), 'utf8')) as Record<string, { status: number; body: string }>
const CONTRACT = JSON.parse(readFileSync(join(HERE, '..', '..', 'src', 'test', 'contract', 'cloud-live-capacity.example.json'), 'utf8')) as {
  waiting: Record<string, unknown>[]
}
const NOW = new Date('2026-12-07T10:00:05Z')
const ORG = 'demo-org-001'

const SUPER = {
  user_id: 'demo-user-001',
  email: 'alex.chen@example.invalid',
  full_name: 'Alex Chen',
  role: 'admin',
  created_at: '2026-07-27T13:19:13Z',
  pending_email: null,
  auth_provider: 'email',
  org_id: ORG,
  org_slug: 'demo',
  org_display_name: 'Demo Org',
  organizations: [{ id: ORG, slug: 'demo', display_name: 'Demo Org', role: 'admin' }],
  is_super_admin: true,
}
const ADMIN = { ...SUPER, is_super_admin: false }

const CAPS = { max_running: 20, count_people: false, default_priority: 5, max_wait_s: 900, aging_step_s: 60, updated_at: null, enforced: true, supported: true }
const ORG_CAPACITY = {
  org_id: ORG,
  own: { max_running: 10, own_max_running: null, count_people: null, priority: 7, app_priority_min: 3, app_priority_max: 8, max_wait_s: null },
  effective: { ceiling: 10, max_running: 10, count_people: false, priority: 7, app_priority_min: 3, app_priority_max: 8, max_wait_s: 900 },
  server: { max_running: 20, count_people: false, default_priority: 5, max_wait_s: 900, aging_step_s: 60 },
  capped_by: null,
  running: 7,
  waiting: 3,
  enforced: true,
  supported: true,
}
const APP_CAPACITY = {
  app_id: 'a-review',
  own: { max_running: 2, priority: 6 },
  effective: { max_running: 2, priority: 6 },
  organisation: { max_running: 10, priority: 7, app_priority_min: 3, app_priority_max: 8 },
  capped_by: null,
  enforced: true,
  supported: true,
}
const PROFILE_CAPACITY = { profile_id: 'p-standard', own: { max_running: 4 }, effective: { max_running: 4 }, organisation: { max_running: 10, count_people: false }, capped_by: null, enforced: true, supported: true }

const NAMES: Record<string, string> = { app_7: 'Nightly reports', sp_2: 'Review bot · PR 41', u_9: 'Maria Lopez' }
/** The contract's waiters in one organisation, as the server passes them on. */
function waiters(superAdmin: boolean) {
  return CONTRACT.waiting.map((w) => ({
    ...w,
    org_id: ORG,
    name: NAMES[String(w.producer_id)] ?? w.producer_id,
    detail: superAdmin ? w.detail : null,
    detail_text: w.detail && !superAdmin ? 'The servers are full right now.' : null,
  }))
}
function live(waiting: unknown[]) {
  return {
    reported_at: NOW.toISOString(),
    stale: false,
    interval_s: 5,
    summary: { awake: 7, producers_total: 12, memory_used_mib: 9800, memory_capacity_mib: 32768, awake_seconds_today: 14 * 3600, waiting: waiting.length },
    producers: ['Docs indexer', 'Nightly reports', 'Review bot', 'Support inbox', 'Test runner', 'Release notes', 'Billing digest'].map((name, i) => ({
      producer_id: `app-${i}`,
      kind: 'app',
      name,
      user_id: null,
      state: i < 5 ? 'working' : 'idle',
      awake_since: new Date(NOW.getTime() - (10 + i * 7) * 60_000).toISOString(),
      profile: 'Standard',
      node_id: 'n-1',
      cpu_pct: 20 + i * 5,
      memory_used_mib: 1400,
      memory_ceiling_mib: 4096,
    })),
    waiting,
    capacity_enforced: true,
  }
}

const PROFILE_BASE = {
  is_default: false, memory_mib: 4096, normal_memory_mib: 1024, vcpus: 1, idle_before_pause_s: 600, expected_memory_mib: null,
  packages: { apt: [], pip: [], npm: [] }, setup_script: null, erase_after_idle_days: null, internet: false, pause_max_s: 120,
  privileged_paths: [], version: 'v1', packages_version: 'pv', within_caps: true, created_at: '2026-11-20T10:00:00Z', updated_at: '2026-12-02T09:00:00Z', last_build: null,
}
const OVERVIEW = {
  org_id: ORG,
  caps: { max_memory_mib: 16384, max_vcpus: 8, max_idle_before_pause_s: 3600, max_erase_after_idle_days: null, max_pause_s: 600 },
  quota: { org_id: ORG, awake_vm_seconds_per_month: null, enforced: false, updated_at: null },
  default_profile_id: 'p-standard',
  profiles: [{ ...PROFILE_BASE, id: 'p-standard', name: 'Standard', is_default: true }],
  groups: [{ id: 'g-default', name: 'Default', vm_profile_id: null, member_count: 12 }],
  apps: [{ id: 'a-review', name: 'Review bot', vm_profile_id: null, group_id: null }],
}
const APP = { app_id: 'a-review', client_id: 'c', name: 'Review bot', owner_user_id: 'demo-user-001', owner_email: 'alex.chen@example.invalid', thumbprint: 'sha256:9f2c…41ab', vm_profile_id: null, group_id: null, group_name: null, created_at: '2026-11-20T10:00:00Z' }
const ORGS = [
  { id: ORG, slug: 'demo', display_name: 'Demo Org', domains: ['demo.example'], members: 24, waiting: 3 },
  { id: 'org-2', slug: 'research', display_name: 'Research', domains: ['research.example'], members: 9, waiting: 0 },
  { id: 'org-3', slug: 'support', display_name: 'Support desk', domains: [], members: 5, waiting: 12 },
]
const NO_UNSET = { max_tool_calls: null, max_turn_seconds: null, max_turn_tokens: null, detect_loops: null }

function routes(over: Record<string, unknown>): Record<string, unknown> {
  return {
    'GET /v1/portal/me': SUPER,
    'GET /v1/portal/vm-caps': { max_memory_mib: 16384, max_vcpus: 8, max_idle_before_pause_s: 3600, max_volume_gib: 80, max_erase_after_idle_days: null, max_pause_s: 600, updated_at: null },
    'GET /v1/portal/space-caps': { max_spaces_per_app: 5, max_spaces_per_org: null, updated_at: null },
    'GET /v1/portal/run-caps': { ...NO_UNSET, effective: { max_tool_calls: 40, max_turn_seconds: 300, max_turn_tokens: 0, detect_loops: true }, updated_by: null, updated_at: null },
    'GET /v1/portal/capacity-caps': CAPS,
    [`GET /v1/portal/orgs/${ORG}/capacity`]: ORG_CAPACITY,
    [`GET /v1/portal/orgs/${ORG}/space-quota`]: { org_id: ORG, max_spaces_per_app: null, max_spaces: null, caps: { max_spaces_per_app: 5, max_spaces_per_org: null }, spaces: 4 },
    [`GET /v1/portal/orgs/${ORG}/vm-quota`]: { org_id: ORG, awake_vm_seconds_per_month: null, enforced: false, updated_at: null },
    [`GET /v1/portal/orgs/${ORG}/vm-profiles`]: OVERVIEW,
    [`GET /v1/portal/orgs/${ORG}/vm-profiles/p-standard/capacity`]: PROFILE_CAPACITY,
    [`GET /v1/portal/orgs/${ORG}/cloud-live`]: live(waiters(true)),
    [`GET /v1/portal/orgs/${ORG}/vm-events`]: { events: [] },
    'GET /v1/portal/vm-credentials': { credentials: [] },
    'GET /v1/portal/apps/a-review': APP,
    'GET /v1/portal/apps/a-review/vm-credential': null,
    'GET /v1/portal/apps/a-review/capacity': APP_CAPACITY,
    'GET /v1/portal/deployment/organizations': ORGS,
    ...over,
  }
}

async function serve(page: Page, over: Record<string, unknown> = {}) {
  const table = routes(over)
  await page.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const key = `${route.request().method()} ${url.pathname}`
    if (key in table) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(table[key]) })
    const hit = SHELL[`${key}${url.search}`] ?? SHELL[key]
    if (hit) return route.fulfill({ status: hit.status, contentType: 'application/json', body: hit.body })
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"Not Found"}' })
  })
  await page.addInitScript(() => {
    localStorage.setItem('igni_token', 'tok-e2e-shots')
  })
}

async function open(page: Page, mode: 'light' | 'dark', path: string, over: Record<string, unknown> = {}) {
  await page.emulateMedia({ colorScheme: mode })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.clock.install({ time: NOW })
  await serve(page, over)
  await page.goto(path)
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)
}

async function shoot(target: Locator, name: string, mode: string) {
  await expect(target).toBeVisible()
  await target.screenshot({ path: `${OUT}/${name}-${mode}.png`, animations: 'disabled', caret: 'hide' })
}

const runningAtOnce = (page: Page) => page.getByRole('region', { name: 'Running at once' })

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true })
})

const SHOTS: { name: string; run: (page: Page, mode: 'light' | 'dark') => Promise<void> }[] = [
  {
    name: '01-server-limits',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-limits')
      await shoot(runningAtOnce(page), '01-server-limits', mode)
    },
  },
  {
    name: '02-server-limits-old-fleet',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-limits', { 'GET /v1/portal/capacity-caps': { ...CAPS, enforced: false, supported: false } })
      await shoot(runningAtOnce(page), '02-server-limits-old-fleet', mode)
    },
  },
  {
    name: '03-org-limits-super-admin',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=limits')
      await shoot(runningAtOnce(page), '03-org-limits-super-admin', mode)
    },
  },
  {
    name: '04-org-limits-org-admin',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=limits', { 'GET /v1/portal/me': ADMIN })
      await shoot(runningAtOnce(page), '04-org-limits-org-admin', mode)
    },
  },
  {
    name: '05-org-limits-org-admin-capped-applying',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=limits', {
        'GET /v1/portal/me': ADMIN,
        [`GET /v1/portal/orgs/${ORG}/capacity`]: { ...ORG_CAPACITY, own: { ...ORG_CAPACITY.own, own_max_running: 14 }, capped_by: 'server', enforced: false },
      })
      await shoot(runningAtOnce(page), '05-org-limits-org-admin-capped-applying', mode)
    },
  },
  {
    name: '06-org-limits-refused',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=limits', { 'GET /v1/portal/me': ADMIN })
      const own = runningAtOnce(page).getByRole('spinbutton', { name: "Your organisation's limit" })
      await own.fill('11')
      await own.press('Enter')
      await shoot(runningAtOnce(page), '06-org-limits-refused', mode)
    },
  },
  {
    name: '07-org-limits-old-fleet-stale',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=limits', {
        [`GET /v1/portal/orgs/${ORG}/capacity`]: { ...ORG_CAPACITY, enforced: false, supported: false, running: null, waiting: null },
      })
      await shoot(runningAtOnce(page), '07-org-limits-old-fleet-stale', mode)
    },
  },
  {
    name: '08-org-limits-page',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=limits')
      await showWholePane(page)
      await page.screenshot({ path: `${OUT}/08-org-limits-page-${mode}.png`, fullPage: true })
    },
  },
  {
    name: '09-app-cloud',
    run: async (page, mode) => {
      await open(page, mode, '/apps/a-review?tab=cloud', { 'GET /v1/portal/me': ADMIN })
      await shoot(page.getByRole('region', { name: 'Cloud workspace' }), '09-app-cloud', mode)
    },
  },
  {
    name: '10-app-cloud-priority-set-capped',
    run: async (page, mode) => {
      await open(page, mode, '/apps/a-review?tab=cloud', {
        'GET /v1/portal/me': ADMIN,
        'GET /v1/portal/apps/a-review/capacity': {
          ...APP_CAPACITY,
          own: { max_running: 14, priority: null },
          effective: { max_running: 10, priority: 7 },
          organisation: { max_running: 10, priority: 7, app_priority_min: 7, app_priority_max: 7 },
          capped_by: 'organisation',
        },
      })
      await shoot(page.getByRole('region', { name: 'Cloud workspace' }), '10-app-cloud-priority-set-capped', mode)
    },
  },
  {
    name: '11-profile-page',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces/profiles/p-standard')
      await showWholePane(page)
      await page.screenshot({ path: `${OUT}/11-profile-page-${mode}.png`, fullPage: true })
    },
  },
  {
    name: '12-usage-waiting-super-admin',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces')
      const now = page.getByRole('region', { name: 'Now', exact: true })
      await now.getByRole('region', { name: 'Waiting for room' }).getByText('Details').click()
      await shoot(now, '12-usage-waiting-super-admin', mode)
    },
  },
  {
    name: '13-usage-waiting-org-admin',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces', { 'GET /v1/portal/me': ADMIN, [`GET /v1/portal/orgs/${ORG}/cloud-live`]: live(waiters(false)) })
      await shoot(page.getByRole('region', { name: 'Waiting for room' }), '13-usage-waiting-org-admin', mode)
    },
  },
  {
    name: '14-usage-nothing-waiting',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces', { [`GET /v1/portal/orgs/${ORG}/cloud-live`]: live([]) })
      await shoot(page.getByRole('region', { name: 'Now', exact: true }), '14-usage-nothing-waiting', mode)
    },
  },
  {
    name: '16-usage-starts-held-back',
    run: async (page, mode) => {
      const allowance = (at: string) => `A scheduled start due at 07:00 UTC on ${at} was held back because the organisation had used its month's awake time. The workspace starts for it once there is awake time again: at the start of the next month, or when the allowance is raised.`
      await open(page, mode, '/cloud-workspaces', {
        'GET /v1/portal/me': ADMIN,
        [`GET /v1/portal/orgs/${ORG}/cloud-live`]: live([]),
        [`GET /v1/portal/orgs/${ORG}/vm-events`]: {
          events: [{ event_id: 'vmk-1', producer: { kind: 'app', id: 'app-2' }, at: '2026-12-06T21:14:05Z', reason: 'oom', next_start: 'clean_boot', processes_lost: true, summary: "This workspace's VM was stopped at 21:14 UTC on 6 Dec 2026 because the server it runs on ran out of memory." }],
          refused_wakes: [
            { event_id: 'vmw-2', producer: { kind: 'app', id: 'app-1' }, at: '2026-12-07T07:00:00Z', reason: 'awake_quota', summary: allowance('7 Dec 2026') },
            { event_id: 'vmw-1', producer: { kind: 'app', id: 'app-6' }, at: '2026-12-06T07:00:00Z', reason: 'awake_quota', summary: allowance('6 Dec 2026') },
          ],
        },
      })
      await shoot(page.getByRole('region', { name: 'Now', exact: true }), '16-usage-starts-held-back', mode)
    },
  },
  {
    name: '15-organisations',
    run: async (page, mode) => {
      await open(page, mode, '/organisations')
      await shoot(page.getByRole('list', { name: 'Organisations', exact: true }), '15-organisations', mode)
    },
  },
]

for (const mode of ['light', 'dark'] as const) {
  for (const shot of SHOTS) {
    test(`${shot.name}, ${mode}`, { tag: '@manual' }, async ({ page }) => {
      test.skip(process.env.PORTAL_E2E_SHOTS !== '1', 'Set PORTAL_E2E_SHOTS=1 to write screenshots.')
      await shot.run(page, mode)
    })
  }
}
