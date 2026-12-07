/**
 * An app's Cloud tab: how many of the app and its spaces run at once, at
 * most the organisation's limit, and its priority only when the organisation
 * lets apps choose. An org admin's or a super admin's; a member sees neither.
 */
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, test } from 'vitest'

import { AppDetailPage } from '../../../pages/AppDetailPage'
import { appCapacity } from '../../../test/contract/capacity'
import { OVERVIEW } from '../../../test/fixtures/vmProfiles'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import type { AppCapacity } from '../types'

const BOT = {
  app_id: 'app-1',
  client_id: 'app-1',
  name: 'Review bot',
  owner_user_id: 'demo-user-001',
  owner_email: 'alex@ember.sh',
  thumbprint: 'thumb-1',
  vm_profile_id: null,
  group_id: null,
  group_name: null,
  created_at: '2026-10-26T10:00:00Z',
}
const ADMIN = {
  user_id: 'demo-user-001',
  email: 'alex@ember.sh',
  full_name: 'Alex Chen',
  created_at: '2026-01-01T00:00:00Z',
  role: 'admin',
  org_id: 'demo-org-001',
  organizations: [{ id: 'demo-org-001', slug: 'demo', display_name: 'Demo Org', role: 'admin' }],
}

function serve(capacity: AppCapacity, sent: unknown[] = [], me: object = ADMIN) {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(me)),
    http.get('/v1/portal/apps/app-1', () => HttpResponse.json(BOT)),
    http.get('/v1/portal/apps/app-1/vm-credential', () => HttpResponse.json(null)),
    http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
    http.get('/v1/portal/apps/app-1/capacity', () => HttpResponse.json(capacity)),
    http.put('/v1/portal/apps/app-1/capacity', async ({ request }) => {
      const body = await request.json()
      sent.push(body)
      return HttpResponse.json({ ...capacity, own: body })
    }),
  )
}

function page() {
  return renderWithProviders(
    <Routes>
      <Route path="/apps/:appId" element={<AppDetailPage />} />
    </Routes>,
    { route: '/apps/app-1?tab=cloud' },
  )
}

async function cloud() {
  return within(await screen.findByRole('region', { name: 'Cloud workspace' }))
}

describe("an app's running limit and priority", () => {
  test("the limit: empty is the organisation's, at most it, with the hint", async () => {
    serve(appCapacity())
    page()
    const s = await cloud()
    const limit = await s.findByRole('spinbutton', { name: 'Running at once (this app and its spaces)' })
    expect(limit).toHaveAttribute('placeholder', "Organisation's limit")
    expect(limit).toHaveAttribute('max', '10')
    expect(s.getByText("At most 10, the organisation's limit. Workspaces already running keep running.")).toBeInTheDocument()
  })

  test('saves the limit with the priority as it was; above the organisation\'s is refused first', async () => {
    const sent: unknown[] = []
    serve(appCapacity({ own: { max_running: null, priority: 6 } }), sent)
    page()
    const s = await cloud()
    const limit = await s.findByRole('spinbutton', { name: 'Running at once (this app and its spaces)' })
    await userEvent.type(limit, '11')
    await userEvent.tab()
    expect(await s.findByText("At most 10, the organisation's limit.")).toHaveAttribute('role', 'alert')
    expect(sent).toEqual([])
    await userEvent.clear(limit)
    await userEvent.type(limit, '2')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ max_running: 2, priority: 6 }])
    expect(await s.findByText('Saved')).toBeInTheDocument()
  })

  test('a stored limit above the organisation\'s is kept and said to be capped', async () => {
    serve(appCapacity({ own: { max_running: 15, priority: null }, capped_by: 'organisation' }))
    page()
    const s = await cloud()
    expect(await s.findByTestId('app-capped')).toHaveTextContent("10, the organisation's limit, applies.")
  })

  test('priority within the range, refused outside it in the server\'s words', async () => {
    const sent: unknown[] = []
    serve(appCapacity(), sent)
    page()
    const s = await cloud()
    const priority = await s.findByRole('spinbutton', { name: 'Priority' })
    expect(priority).toHaveAttribute('placeholder', "Organisation's, 5")
    await userEvent.type(priority, '9')
    await userEvent.tab()
    expect(await s.findByText('Between 3 and 8 in this organisation.')).toHaveAttribute('role', 'alert')
    await userEvent.clear(priority)
    await userEvent.type(priority, '8')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ max_running: null, priority: 8 }])
  })

  test('a range of one value: priority is read, not set', async () => {
    serve(appCapacity({ organisation: { max_running: 10, priority: 5, app_priority_min: 5, app_priority_max: 5 } }))
    page()
    const s = await cloud()
    expect(await s.findByText('Priority 5, set by your organisation')).toBeInTheDocument()
    expect(s.queryByRole('spinbutton', { name: 'Priority' })).not.toBeInTheDocument()
  })

  test('an old Fleet, and saved but applying', async () => {
    serve(appCapacity({ enforced: false, supported: false }))
    const { unmount } = page()
    expect(await (await cloud()).findByRole('status')).toHaveTextContent('These limits take effect once this server runs Fleet 0.1.17 or later.')
    unmount()
    serve(appCapacity({ enforced: false }))
    page()
    expect(await (await cloud()).findByRole('status')).toHaveTextContent('Saved. Applying…')
  })

  test('a member sees neither row, and nothing is asked of the server', async () => {
    serve(appCapacity())
    const { unmount } = page()
    expect(await (await cloud()).findByRole('spinbutton', { name: 'Running at once (this app and its spaces)' })).toBeInTheDocument()
    unmount()
    let asked = false
    serve(appCapacity(), [], { ...ADMIN, role: 'member' })
    server.use(
      http.get('/v1/portal/apps/app-1/capacity', () => {
        asked = true
        return HttpResponse.json(appCapacity())
      }),
    )
    page()
    await cloud()
    await waitFor(() => expect(screen.queryByRole('spinbutton', { name: 'Running at once (this app and its spaces)' })).not.toBeInTheDocument())
    expect(screen.queryByText(/set by your organisation/)).not.toBeInTheDocument()
    expect(asked).toBe(false)
  })
})
