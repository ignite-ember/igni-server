/**
 * Pictures of a cloud workspace profile's page and the Profiles tab, for
 * looking at rather than asserting: the page at 1280 and 1920 wide (one
 * and two columns of settings), light and dark, with a refused build
 * waiting for a super admin, and the Profiles tab with one tall card.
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
    { id: 'g-eng', name: 'Engineering', vm_profile_id: 'p-web' },
    { id: 'g-data', name: 'Data', vm_profile_id: 'p-data' },
    { id: 'g-ml', name: 'Machine learning research', vm_profile_id: 'p-data' },
    { id: 'g-analytics', name: 'Analytics platform', vm_profile_id: 'p-data' },
    { id: 'g-finance', name: 'Finance reporting', vm_profile_id: 'p-data' },
  ],
  apps: [],
}

const OVERRIDES: Record<string, unknown> = {
  'GET /v1/portal/me': ME,
  'GET /v1/portal/orgs/demo-org-001/vm-profiles': OVERVIEW,
  'GET /v1/portal/orgs/demo-org-001/vm-profile-requests': { requests: [] },
  'GET /v1/portal/vm-credentials': { credentials: [] },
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
