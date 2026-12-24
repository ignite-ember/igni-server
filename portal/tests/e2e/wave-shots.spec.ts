/**
 * Pictures of the 0.19 portal additions, for looking at rather than asserting, light and dark: the audit trail's
 * verify row (intact and broken), the awake allowance on an organisation's Limits tab (org admin, super admin, used
 * up), the server's default on Server limits, a secret a job names, a profile's egress hosts, and the modes an app's
 * users may pick.
 *
 *   PORTAL_E2E_SHOTS=1 SHOT_DIR=… npx playwright test wave-shots
 *
 * The shell is the Home recording; everything new is written here to the shapes the server sends.
 */

import { test, expect, type Locator, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = process.env.SHOT_DIR ?? 'shots/wave'
const HERE = dirname(fileURLToPath(import.meta.url))
const SHELL = JSON.parse(readFileSync(join(HERE, 'fixtures', 'api', '04-dashboard.json'), 'utf8')) as Record<string, { status: number; body: string }>
const NOW = new Date('2026-12-22T10:00:05Z')
const ORG = 'demo-org-001'
const H = 3600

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

const QUOTA = {
  org_id: ORG,
  awake_vm_seconds_per_month: 500 * H,
  own_awake_vm_seconds_per_month: 300 * H,
  server_default_vm_seconds_per_month: 200 * H,
  effective_vm_seconds_per_month: 300 * H,
  exhausted: false,
  enforced: true,
  updated_at: null,
}
const PROFILE = {
  id: 'p-isora', name: 'Isora', is_default: false, memory_mib: 4096, normal_memory_mib: 1024, vcpus: 1, idle_before_pause_s: 600,
  expected_memory_mib: null, packages: { apt: [], pip: [], npm: [] }, setup_script: null, erase_after_idle_days: null, internet: true,
  pause_max_s: 120, privileged_paths: [], version: 'v1', packages_version: 'pv', within_caps: true,
  created_at: '2026-11-20T10:00:00Z', updated_at: '2026-12-02T09:00:00Z', last_build: null,
  egress_hosts: [
    { host: 'api.isora.example', ports: [443] },
    { host: '*.saltycloud.example', ports: [443, 8443] },
    { host: 'files.partner.example', ports: [] },
  ],
}
const STANDARD = { ...PROFILE, id: 'p-standard', name: 'Standard', is_default: true, internet: false, egress_hosts: [] }
const OVERVIEW = {
  org_id: ORG,
  caps: { max_memory_mib: 16384, max_vcpus: 8, max_idle_before_pause_s: 3600, max_erase_after_idle_days: null, max_pause_s: 600 },
  quota: QUOTA,
  default_profile_id: 'p-standard',
  profiles: [STANDARD, PROFILE],
  groups: [{ id: 'g-default', name: 'Default', vm_profile_id: null, member_count: 12 }],
  apps: [{ id: 'a-review', name: 'Review bot', vm_profile_id: 'p-isora', group_id: null }],
}
const EVENTS = {
  events: [
    { id: 'e3', occurred_at: '2026-12-22T09:41:00Z', actor_email: 'alex.chen@example.invalid', actor_user_id: 'demo-user-001', method: 'PUT', route: '/v1/portal/orgs/{org_id}/vm-profiles/{profile_id}', target_type: 'vm_profile', target_id: 'p-isora', status_code: 200, outcome: 'success', client_host: '10.0.0.4', detail: null, seq: 1203, prev_hash: 'a1'.repeat(32), hash: '7c'.repeat(32) },
    { id: 'e2', occurred_at: '2026-12-22T09:12:00Z', actor_email: 'maria.lopez@example.invalid', actor_user_id: 'u-9', method: 'POST', route: '/v1/portal/groups', target_type: null, target_id: null, status_code: 201, outcome: 'success', client_host: '10.0.0.7', detail: null, seq: 1202, prev_hash: 'b2'.repeat(32), hash: 'a1'.repeat(32) },
  ],
  next_before: null,
}
const INTACT = { intact: true, verified: 1203, first_seq: 1, head_seq: 1203, head_hash: '7c41e0a9d2b85f36c1e7a04d9b2f6e81c3a5d7f90b1e2c4a6d8f0b2e4c6a8d0f', checkpoint_seq: null, broken: null }
const BROKEN = { intact: false, verified: 856, first_seq: 1, head_seq: 856, head_hash: 'e0'.repeat(32), checkpoint_seq: null, broken: { seq: 857, event_id: '3f7d2c1a-9b8e-4c6d-a5f4-e3d2c1b0a9f8', reason: 'altered' } }
const SECRETS = {
  secrets: [
    {
      name: 'ISORA_API_TOKEN', updated_at: '2026-12-20T14:00:00Z', updated_by: 'alex.chen@example.invalid',
      used_by: [
        { use_kind: 'scheduled_task', use_name: 'Nightly vendor sync', producer_kind: 'app', producer_name: 'Review bot' },
        { use_kind: 'workflow', use_name: 'onboard-tenant', producer_kind: 'space', producer_name: 'tenant-0042' },
        { use_kind: 'workflow', use_name: 'weekly-report', producer_kind: 'person', producer_name: 'maria.lopez@example.invalid' },
        { use_kind: 'workflow', use_name: 'evidence-refresh', producer_kind: 'app', producer_name: 'Review bot' },
      ],
    },
    { name: 'PARTNER_FILES_KEY', updated_at: '2026-12-18T08:30:00Z', updated_by: 'alex.chen@example.invalid' },
  ],
}

const ISORA_APP = {
  app_id: 'a-isora', client_id: 'a-isora', name: 'Isora', owner_user_id: 'demo-user-001', owner_email: 'alex.chen@example.invalid',
  thumbprint: 'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs', vm_profile_id: 'p-isora', group_id: 'g-isora', group_name: 'Isora tenants',
  approvals: 'ask', user_modes: ['dontAsk', 'plan'], created_at: '2026-11-20T10:00:00Z',
}

function routes(over: Record<string, unknown>): Record<string, unknown> {
  return {
    'GET /v1/portal/me': SUPER,
    'GET /v1/portal/audit-events': EVENTS,
    'GET /v1/portal/audit-events/verify': INTACT,
    [`GET /v1/portal/orgs/${ORG}/vm-quota`]: QUOTA,
    'GET /v1/portal/awake-allowance': { awake_vm_seconds_per_month: 200 * H, updated_at: null },
    'GET /v1/portal/vm-caps': { max_memory_mib: 16384, max_vcpus: 8, max_idle_before_pause_s: 3600, max_volume_gib: 80, max_erase_after_idle_days: null, max_pause_s: 600, updated_at: null },
    'GET /v1/portal/space-caps': { max_spaces_per_app: 5, max_spaces_per_org: null, updated_at: null },
    'GET /v1/portal/run-caps': { max_tool_calls: null, max_turn_seconds: null, max_turn_tokens: null, detect_loops: null, effective: { max_tool_calls: 40, max_turn_seconds: 300, max_turn_tokens: 0, detect_loops: true }, updated_by: null, updated_at: null },
    'GET /v1/portal/capacity-caps': { max_running: 20, count_people: false, default_priority: 5, max_wait_s: 900, aging_step_s: 60, updated_at: null, enforced: true, supported: true },
    [`GET /v1/portal/orgs/${ORG}/space-quota`]: { org_id: ORG, max_spaces_per_app: null, max_spaces: null, caps: { max_spaces_per_app: 5, max_spaces_per_org: null }, spaces: 4 },
    [`GET /v1/portal/orgs/${ORG}/capacity`]: {
      org_id: ORG, own: { max_running: 10, own_max_running: null, count_people: null, priority: 7, app_priority_min: 3, app_priority_max: 8, max_wait_s: null },
      effective: { ceiling: 10, max_running: 10, count_people: false, priority: 7, app_priority_min: 3, app_priority_max: 8, max_wait_s: 900 },
      server: { max_running: 20, count_people: false, default_priority: 5, max_wait_s: 900, aging_step_s: 60 }, capped_by: null, running: 4, waiting: 0, enforced: true, supported: true,
    },
    [`GET /v1/portal/orgs/${ORG}/vm-profiles`]: OVERVIEW,
    [`GET /v1/portal/orgs/${ORG}/vm-profiles/p-isora`]: PROFILE,
    [`GET /v1/portal/orgs/${ORG}/vm-profiles/p-isora/secrets`]: SECRETS,
    [`GET /v1/portal/orgs/${ORG}/vm-profiles/p-isora/capacity`]: { profile_id: 'p-isora', own: { max_running: null }, effective: { max_running: null }, organisation: { max_running: 10, count_people: false }, capped_by: null, enforced: true, supported: true },
    'GET /v1/portal/apps/a-isora': ISORA_APP,
    'GET /v1/portal/groups': { groups: [{ id: 'g-isora', name: 'Isora tenants', member_count: 0 }] },
    ...over,
  }
}

async function open(page: Page, mode: 'light' | 'dark', path: string, over: Record<string, unknown> = {}) {
  const table = routes(over)
  await page.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const key = `${route.request().method()} ${url.pathname}`
    if (key in table) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(table[key]) })
    const hit = SHELL[`${key}${url.search}`] ?? SHELL[key]
    if (hit) return route.fulfill({ status: hit.status, contentType: 'application/json', body: hit.body })
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"Not Found"}' })
  })
  await page.addInitScript(() => localStorage.setItem('igni_token', 'tok-e2e-shots'))
  await page.emulateMedia({ colorScheme: mode })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.clock.install({ time: NOW })
  await page.goto(path)
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(400)
}

async function shoot(target: Locator, name: string, mode: string) {
  await expect(target).toBeVisible()
  await target.screenshot({ path: `${OUT}/${name}-${mode}.png`, animations: 'disabled', caret: 'hide' })
}

const region = (page: Page, name: string) => page.getByRole('region', { name })

test.beforeAll(() => mkdirSync(OUT, { recursive: true }))

const SHOTS: { name: string; run: (page: Page, mode: 'light' | 'dark') => Promise<void> }[] = [
  {
    name: '01-audit-verify-intact',
    run: async (page, mode) => {
      await open(page, mode, '/compliance')
      await page.getByRole('button', { name: 'Verify' }).click()
      await page.getByText('Intact').waitFor()
      await shoot(page.locator('main'), '01-audit-verify-intact', mode)
    },
  },
  {
    name: '02-audit-verify-broken',
    run: async (page, mode) => {
      await open(page, mode, '/compliance', { 'GET /v1/portal/audit-events/verify': BROKEN })
      await page.getByRole('button', { name: 'Verify' }).click()
      await page.getByText('The trail breaks at event #857').waitFor()
      await shoot(page.locator('main'), '02-audit-verify-broken', mode)
    },
  },
  {
    name: '03-awake-org-admin',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=limits', { 'GET /v1/portal/me': ADMIN })
      await shoot(region(page, 'Awake time'), '03-awake-org-admin', mode)
    },
  },
  {
    name: '04-awake-super-admin-used-up',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=limits', { [`GET /v1/portal/orgs/${ORG}/vm-quota`]: { ...QUOTA, exhausted: true } })
      await shoot(region(page, 'Awake time'), '04-awake-super-admin-used-up', mode)
    },
  },
  {
    name: '05-awake-own-too-high',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=limits', { 'GET /v1/portal/me': ADMIN })
      const own = page.getByRole('spinbutton', { name: "This organisation's awake hours per month" })
      await own.fill('900')
      await own.press('Tab')
      await shoot(region(page, 'Awake time'), '05-awake-own-too-high', mode)
    },
  },
  {
    name: '06-server-default',
    run: async (page, mode) => {
      await open(page, mode, '/inference?tab=limits')
      await shoot(region(page, 'Awake time (server default)'), '06-server-default', mode)
    },
  },
  {
    name: '07-secret-used-by',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces/profiles/p-isora?tab=secrets')
      await shoot(region(page, 'Secrets'), '07-secret-used-by', mode)
    },
  },
  {
    name: '08-egress-hosts',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces/profiles/p-isora?tab=behaviour')
      await shoot(page.getByRole('tabpanel', { name: 'Behaviour' }), '08-egress-hosts', mode)
    },
  },
  {
    name: '09-egress-hosts-errors',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces/profiles/p-isora?tab=behaviour')
      await page.getByRole('button', { name: 'Add host' }).click()
      await page.getByRole('textbox', { name: 'Host 4', exact: true }).fill('https://portal.isora.example/api')
      const port = page.getByRole('textbox', { name: 'Add a port to host 4' })
      await port.fill('70000')
      await port.press('Enter')
      await shoot(page.getByRole('tabpanel', { name: 'Behaviour' }), '09-egress-hosts-errors', mode)
    },
  },
  {
    name: '10-app-modes-ask',
    run: async (page, mode) => {
      await open(page, mode, '/apps/a-isora')
      await shoot(region(page, 'Approvals'), '10-app-modes-ask', mode)
    },
  },
  {
    name: '10-app-modes-auto',
    run: async (page, mode) => {
      await open(page, mode, '/apps/a-isora', { 'GET /v1/portal/apps/a-isora': { ...ISORA_APP, user_modes: ['dontAsk', 'plan', 'acceptEdits', 'bypassPermissions'] } })
      await shoot(region(page, 'Approvals'), '10-app-modes-auto', mode)
    },
  },
  {
    name: '11-docker-off',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces/profiles/p-isora?tab=behaviour')
      await shoot(page.getByRole('tabpanel', { name: 'Behaviour' }), '11-docker-off', mode)
    },
  },
  {
    name: '12-terminal-files',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces/profiles/p-isora?tab=behaviour', {
        [`GET /v1/portal/orgs/${ORG}/vm-profiles`]: { ...OVERVIEW, profiles: [STANDARD, { ...PROFILE, terminal: true, files: true }] },
        [`GET /v1/portal/orgs/${ORG}/vm-profiles/p-isora`]: { ...PROFILE, terminal: true, files: true },
      })
      await shoot(page.getByRole('tabpanel', { name: 'Behaviour' }), '12-terminal-files', mode)
    },
  },
  {
    name: '12-app-terminal',
    run: async (page, mode) => {
      const app = { ...ISORA_APP, group_id: null, group_name: null }
      await open(page, mode, '/apps/a-isora?tab=cloud', {
        'GET /v1/portal/apps/a-isora': app,
        [`GET /v1/portal/orgs/${ORG}/vm-profiles`]: {
          ...OVERVIEW,
          profiles: [STANDARD, { ...PROFILE, terminal: true, files: true }],
          apps: [{ id: 'a-isora', name: 'Isora', vm_profile_id: 'p-isora', group_id: null }],
        },
      })
      await page.getByText(/terminal on, files on/).waitFor()
      await shoot(page.locator('main'), '12-app-terminal', mode)
    },
  },
  {
    name: '12-group-terminal',
    run: async (page, mode) => {
      const group = {
        id: 'g-eng', org_id: ORG, name: 'Engineering', description: null, default_model: null, theme: null, is_default: false, mode: 'local_and_cloud',
        created_by_user_id: 'demo-user-001', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-15T00:00:00Z', member_count: 8, entry_count: 1,
      }
      await open(page, mode, '/groups/g-eng', {
        'GET /v1/portal/groups/g-eng': group,
        'GET /v1/portal/inference/models': { models: [] },
        [`GET /v1/portal/orgs/${ORG}/vm-profiles`]: {
          ...OVERVIEW,
          profiles: [STANDARD, { ...PROFILE, name: 'Engineers', terminal: true, files: true }],
          groups: [{ id: 'g-eng', name: 'Engineering', vm_profile_id: 'p-isora', member_count: 8 }],
          apps: [],
        },
      })
      await page.getByText(/terminal on, files on/i).scrollIntoViewIfNeeded()
      await shoot(page.locator('main'), '12-group-terminal', mode)
    },
  },
  {
    name: '12-request-terminal',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces?tab=profiles', {
        [`GET /v1/portal/orgs/${ORG}/vm-profile-requests`]: {
          requests: [
            {
              id: 'r-term', org_id: ORG, subject: { kind: 'app', id: 'a-isora', name: 'Isora' }, state: 'pending',
              requested: { ...PROFILE, egress_hosts: [], terminal: true, files: true }, version: 'v1', packages_version: 'pv', within_caps: true,
              requested_by: { kind: 'app', id: 'a-isora' }, requested_at: '2026-12-22T10:00:00Z', decided_by: null, decided_at: null, reason: null, profile_id: null,
            },
          ],
        },
      })
      const request = page.getByRole('region', { name: 'Request of App Isora' })
      await shoot(request, '12-request-terminal', mode)
    },
  },
  {
    name: '11-docker-on',
    run: async (page, mode) => {
      await open(page, mode, '/cloud-workspaces/profiles/p-isora?tab=behaviour', {
        [`GET /v1/portal/orgs/${ORG}/vm-profiles`]: { ...OVERVIEW, profiles: [STANDARD, { ...PROFILE, docker: true }] },
        [`GET /v1/portal/orgs/${ORG}/vm-profiles/p-isora`]: { ...PROFILE, docker: true },
      })
      await shoot(page.getByRole('tabpanel', { name: 'Behaviour' }), '11-docker-on', mode)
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
