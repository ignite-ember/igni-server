/**
 * Pictures of a cloud workspace profile's page and the Profiles tab, for
 * looking at rather than asserting: the page at 1280 and 1920 wide, its
 * General tab, light and dark, with a refused build
 * waiting for a super admin, and the Profiles tab with one tall card; and
 * every place that names the profile a group or app gets: the Assignments
 * tab, the Groups and Apps cards, a group's General tab where its profile
 * is changed (the Default group, one in the cloud with an app in it, and
 * one on people's computers only), and an app's Cloud tab, in and out of
 * a group, light and dark.
 *
 *   PORTAL_E2E_SHOTS=1 npx playwright test profile-page-shots
 *
 * The API is the Home recording (`fixtures/api/04-dashboard.json`) for
 * the shell, with the profiles written here. Output lands in
 * `shots/profile-page/`, which is gitignored.
 */

import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { showWholePane } from './pane'

const OUT = process.env.SHOT_DIR ?? 'shots/profile-page'
const HERE = dirname(fileURLToPath(import.meta.url))
const SHELL = JSON.parse(readFileSync(join(HERE, 'fixtures', 'api', '04-dashboard.json'), 'utf8')) as Record<string, { status: number; body: string }>

const ME = {
  user_id: 'demo-user-001',
  email: 'alex.chen@example.invalid',
  full_name: 'Alex Chen',
  role: 'admin',
  created_at: '2026-07-27T13:19:13Z',
  pending_email: null,
  auth_provider: 'email',
  org_id: 'demo-org-001',
  org_slug: 'demo',
  org_display_name: 'Demo Org',
  organizations: [{ id: 'demo-org-001', slug: 'demo', display_name: 'Demo Org', role: 'admin' }],
  is_super_admin: true,
}

const BASE = {
  is_default: false,
  memory_mib: 8192,
  normal_memory_mib: 2048,
  vcpus: 2,
  idle_before_pause_s: 600,
  expected_memory_mib: null,
  packages: { apt: ['nginx', 'ssl-cert', 'postgresql-client'], pip: ['psycopg[binary]'], npm: [] },
  setup_script: 'install -m 0644 /opt/corp/corp.sh /etc/profile.d/corp.sh\nsystemctl disable nginx',
  volume_gib: 20,
  volume_max_gib: 80,
  erase_after_idle_days: 30,
  internet: false,
  pause_max_s: 120,
  privileged_paths: [] as string[],
  version: 'v1',
  packages_version: 'pv-web',
  within_caps: true,
  created_at: '2026-11-20T10:00:00Z',
  updated_at: '2026-12-02T09:00:00Z',
}

const REFUSED = {
  layer_id: 'pkg-pv-web-3fa2c1d9e0b7',
  packages_version: 'pv-web',
  state: 'failed',
  at: '2026-12-02T21:14:03.123Z',
  node: 'node-eu-1',
  dropped: ['/etc/init.d/nginx', '/etc/rc2.d/S01nginx'],
  privileged_paths: [],
  refused: 'R5',
  needs_privileged: [
    { path: '/etc/ssl/private/ssl-cert-snakeoil.key', package: 'ssl-cert' },
    { path: '/etc/ssl/certs/ssl-cert-snakeoil.pem', package: 'ssl-cert' },
    { path: '/etc/profile.d/corp.sh', package: null },
  ],
  reason:
    'R5: the layer changes privileged paths the profile does not list.\n' +
    '  /etc/ssl/private/ssl-cert-snakeoil.key (ssl-cert)\n' +
    '  /etc/ssl/certs/ssl-cert-snakeoil.pem (ssl-cert)\n' +
    '  /etc/profile.d/corp.sh (setup script)\n' +
    'A super admin lists them on the profile, or the packages change.',
  received_at: '2026-12-02T21:14:04Z',
  awaiting_approval: [
    { path: '/etc/ssl/private/ssl-cert-snakeoil.key', package: 'ssl-cert' },
    { path: '/etc/ssl/certs/ssl-cert-snakeoil.pem', package: 'ssl-cert' },
    { path: '/etc/profile.d/corp.sh', package: null },
  ],
}

const OVERVIEW = {
  org_id: 'demo-org-001',
  caps: { max_memory_mib: 16384, max_vcpus: 8, max_idle_before_pause_s: 3600, max_erase_after_idle_days: null, max_pause_s: 600 },
  quota: { org_id: 'demo-org-001', awake_vm_seconds_per_month: null, enforced: false, updated_at: null },
  default_profile_id: 'p-standard',
  profiles: [
    { ...BASE, id: 'p-standard', name: 'Standard', is_default: true, packages: { apt: [], pip: [], npm: [] }, setup_script: null, last_build: null },
    { ...BASE, id: 'p-web', name: 'Web services', last_build: REFUSED },
    { ...BASE, id: 'p-data', name: 'Data science', within_caps: false, memory_mib: 32768, packages: { apt: [], pip: ['pandas', 'numpy'], npm: [] }, setup_script: null, last_build: { ...REFUSED, state: 'ready', refused: null, reason: null, needs_privileged: [], awaiting_approval: [], dropped: [] } },
    { ...BASE, id: 'p-browser', name: 'Browser', packages: { apt: ['chromium'], pip: [], npm: [] }, setup_script: null, last_build: null },
  ],
  groups: [
    { id: 'g-default', name: 'Default', vm_profile_id: null, member_count: 12 },
    { id: 'g-eng', name: 'Engineering', vm_profile_id: 'p-web', member_count: 8 },
    { id: 'g-data', name: 'Data', vm_profile_id: 'p-data', member_count: 5 },
    { id: 'g-ml', name: 'Machine learning research', vm_profile_id: 'p-data', member_count: 3 },
    { id: 'g-analytics', name: 'Analytics platform', vm_profile_id: 'p-data', member_count: 1 },
    { id: 'g-finance', name: 'Finance reporting', vm_profile_id: 'p-data', member_count: 0 },
  ],
  apps: [
    { id: 'a-review', name: 'Review bot', vm_profile_id: 'p-browser', group_id: null },
    { id: 'a-triage', name: 'Triage bot', vm_profile_id: null, group_id: 'g-eng' },
    { id: 'a-digest', name: 'Daily digest', vm_profile_id: null, group_id: null },
  ],
}

const APP = { client_id: 'c', owner_user_id: 'demo-user-001', owner_email: 'alex.chen@example.invalid', thumbprint: 'sha256:9f2c…41ab', created_at: '2026-11-20T10:00:00Z' }
const APPS = {
  apps: [
    { ...APP, app_id: 'a-review', name: 'Review bot', vm_profile_id: 'p-browser', group_id: null, group_name: null },
    { ...APP, app_id: 'a-triage', name: 'Triage bot', vm_profile_id: null, group_id: 'g-eng', group_name: 'Engineering' },
    { ...APP, app_id: 'a-digest', name: 'Daily digest', vm_profile_id: null, group_id: null, group_name: null },
  ],
}
const GROUP = { org_id: 'demo-org-001', theme: null, created_by_user_id: 'demo-user-001', created_at: '2026-11-20T10:00:00Z', updated_at: '2026-11-20T10:00:00Z' }
const GROUPS = {
  groups: [
    { ...GROUP, id: 'g-default', name: 'Default', description: null, default_model: null, is_default: true, mode: 'local_and_cloud', member_count: 12, entry_count: 20 },
    { ...GROUP, id: 'g-eng', name: 'Engineering', description: 'Everyone who ships code.', default_model: 'igni-1.0-27b', is_default: false, mode: 'cloud', member_count: 8, entry_count: 6 },
    { ...GROUP, id: 'g-data', name: 'Data', description: 'Analysts and data scientists.', default_model: null, is_default: false, mode: 'local_and_cloud', member_count: 5, entry_count: 3 },
    { ...GROUP, id: 'g-finance', name: 'Finance reporting', description: 'Month-end close.', default_model: null, is_default: false, mode: 'local', member_count: 0, entry_count: 0 },
  ],
  total: 4,
}

const OVERRIDES: Record<string, unknown> = {
  'GET /v1/portal/me': ME,
  'GET /v1/portal/orgs/demo-org-001/vm-profiles': OVERVIEW,
  'GET /v1/portal/orgs/demo-org-001/vm-profile-requests': { requests: [] },
  'GET /v1/portal/vm-credentials': { credentials: [] },
  'GET /v1/portal/apps': APPS,
  'GET /v1/portal/apps/a-triage': APPS.apps[1],
  'GET /v1/portal/apps/a-review': APPS.apps[0],
  'GET /v1/portal/apps/a-triage/vm-credential': null,
  'GET /v1/portal/apps/a-review/vm-credential': null,
  'GET /v1/portal/groups': GROUPS,
  'GET /v1/portal/groups/g-default': GROUPS.groups[0],
  'GET /v1/portal/groups/g-eng': { ...GROUPS.groups[1], cloud_member_count: 6 },
  'GET /v1/portal/groups/g-finance': GROUPS.groups[3],
  'GET /v1/portal/groups/g-default/entries': { entries: [], total: 0 },
  'GET /v1/portal/groups/g-eng/entries': { entries: [], total: 0 },
  'GET /v1/portal/groups/g-finance/entries': { entries: [], total: 0 },
  'GET /v1/portal/inference/models': { models: ['igni-1.0-27b'] },
}

async function serve(page: Page) {
  await page.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const key = `${route.request().method()} ${url.pathname}`
    if (key in OVERRIDES) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(OVERRIDES[key]) })
    const hit = SHELL[`${key}${url.search}`] ?? SHELL[key]
    if (hit) return route.fulfill({ status: hit.status, contentType: 'application/json', body: hit.body })
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"Not Found"}' })
  })
  await page.addInitScript(() => {
    localStorage.setItem('igni_token', 'tok-e2e-shots')
  })
}

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true })
})

for (const mode of ['light', 'dark'] as const) {
  for (const width of [1280, 1920]) {
    test(`a profile's page at ${width}, ${mode}`, { tag: '@manual' }, async ({ page }) => {
      test.skip(process.env.PORTAL_E2E_SHOTS !== '1', 'Set PORTAL_E2E_SHOTS=1 to write screenshots.')
      await page.emulateMedia({ colorScheme: mode })
      await page.setViewportSize({ width, height: 1000 })
      await page.clock.install({ time: new Date('2026-12-02T21:40:00Z') })
      await serve(page)
      await page.goto('/cloud-workspaces/profiles/p-web')
      await expect(page.getByRole('heading', { level: 1, name: 'Web services' })).toBeVisible()
      await page.waitForLoadState('networkidle')
      await page.waitForTimeout(500)
      await showWholePane(page)
      await page.screenshot({ path: `${OUT}/profile-page-${width}-${mode}.png`, fullPage: true })
    })
  }
}

test('the Profiles tab with one tall card', { tag: '@manual' }, async ({ page }) => {
  test.skip(process.env.PORTAL_E2E_SHOTS !== '1', 'Set PORTAL_E2E_SHOTS=1 to write screenshots.')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.clock.install({ time: new Date('2026-12-02T21:40:00Z') })
  await serve(page)
  await page.goto('/cloud-workspaces?tab=profiles')
  await expect(page.getByRole('list', { name: 'Cloud workspace profiles' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)
  await showWholePane(page)
  await page.screenshot({ path: `${OUT}/${process.env.SHOT_NAME ?? 'profiles-tab'}.png`, fullPage: true })
})

const NAMING = [
  ['assignments', '/cloud-workspaces?tab=assignments'],
  ['groups', '/groups'],
  ['apps', '/apps'],
  ['group-default', '/groups/g-default'],
  ['group-cloud', '/groups/g-eng'],
  ['group-computers', '/groups/g-finance'],
  ['app-in-group', '/apps/a-triage?tab=cloud'],
  ['app-alone', '/apps/a-review?tab=cloud'],
] as const

for (const mode of ['light', 'dark'] as const) {
  for (const [name, path] of NAMING) {
    test(`where the profile is named: ${name}, ${mode}`, { tag: '@manual' }, async ({ page }) => {
      test.skip(process.env.PORTAL_E2E_SHOTS !== '1', 'Set PORTAL_E2E_SHOTS=1 to write screenshots.')
      await page.emulateMedia({ colorScheme: mode })
      await page.setViewportSize({ width: 1440, height: 1000 })
      await page.clock.install({ time: new Date('2026-12-02T21:40:00Z') })
      await serve(page)
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await page.waitForLoadState('networkidle')
      await page.waitForTimeout(500)
      await showWholePane(page)
      await page.screenshot({ path: `${OUT}/${name}-${mode}.png`, fullPage: true })
    })
  }
}
