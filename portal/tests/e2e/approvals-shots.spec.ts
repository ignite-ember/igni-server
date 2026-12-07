/**
 * Pictures of an app's approvals policy (D-FR2) on its General tab, light
 * and dark: asking (the default), approving every call with the safety
 * check's wait, by the group's rules, and an app in no group.
 *
 *   PORTAL_E2E_SHOTS=1 SHOT_DIR=… npx playwright test approvals-shots
 *
 * The shell is the Home recording (`fixtures/api/04-dashboard.json`); the
 * app and its group are written here to the shapes the server sends.
 * Output lands in `shots/approvals/`, which is gitignored.
 */

import { test, expect, type Page } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = process.env.SHOT_DIR ?? 'shots/approvals'
const HERE = dirname(fileURLToPath(import.meta.url))
const SHELL = JSON.parse(readFileSync(join(HERE, 'fixtures', 'api', '04-dashboard.json'), 'utf8')) as Record<string, { status: number; body: string }>
const ORG = 'demo-org-001'

const ADMIN = {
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
  is_super_admin: false,
}
const GROUP = {
  id: 'g-qa',
  org_id: ORG,
  name: 'QA',
  description: null,
  default_model: null,
  theme: null,
  is_default: false,
  mode: 'cloud',
  created_by_user_id: 'demo-user-001',
  created_at: '2026-11-20T10:00:00Z',
  updated_at: '2026-11-20T10:00:00Z',
  member_count: 0,
  entry_count: 3,
}
const APP = {
  app_id: 'a-qa',
  client_id: 'a-qa',
  name: 'abb-qa',
  owner_user_id: 'demo-user-001',
  owner_email: 'alex.chen@example.invalid',
  thumbprint: 'sha256:9f2c…41ab',
  vm_profile_id: null,
  group_id: 'g-qa',
  group_name: 'QA',
  approvals: 'ask',
  approvals_guard_wait_seconds: 300,
  created_at: '2026-11-20T10:00:00Z',
}

async function open(page: Page, mode: 'light' | 'dark', app: Record<string, unknown>) {
  const table: Record<string, unknown> = {
    'GET /v1/portal/me': ADMIN,
    'GET /v1/portal/apps/a-qa': app,
    'GET /v1/portal/apps/a-qa/extensions': { extensions: [] },
    'GET /v1/portal/apps/a-qa/legal-hold': null,
    'GET /v1/portal/groups': { groups: [GROUP], total: 1 },
    [`GET /v1/portal/groups/g-qa`]: GROUP,
  }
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
  await page.emulateMedia({ colorScheme: mode })
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.goto('/apps/a-qa?tab=general')
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)
}

const SHOTS: { name: string; app: Record<string, unknown> }[] = [
  { name: '01-asks', app: APP },
  { name: '02-sandbox', app: { ...APP, approvals: 'sandbox' } },
  { name: '03-rules', app: { ...APP, approvals: 'rules' } },
  { name: '04-sandbox-waits-for-ever', app: { ...APP, approvals: 'sandbox', approvals_guard_wait_seconds: null } },
  { name: '05-no-group', app: { ...APP, group_id: null, group_name: null, approvals: 'sandbox' } },
]

for (const mode of ['light', 'dark'] as const) {
  for (const shot of SHOTS) {
    test(`${shot.name}, ${mode}`, { tag: '@manual' }, async ({ page }) => {
      test.skip(process.env.PORTAL_E2E_SHOTS !== '1', 'Set PORTAL_E2E_SHOTS=1 to write screenshots.')
      mkdirSync(OUT, { recursive: true })
      await open(page, mode, shot.app)
      const section = page.getByRole('region', { name: 'Approvals' })
      await expect(section).toBeVisible()
      await section.screenshot({ path: `${OUT}/${shot.name}-${mode}.png`, animations: 'disabled', caret: 'hide' })
      if (shot.name === '02-sandbox') await page.screenshot({ path: `${OUT}/00-general-tab-${mode}.png`, fullPage: true })
    })
  }
}
