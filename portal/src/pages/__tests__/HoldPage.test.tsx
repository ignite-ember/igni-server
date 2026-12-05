/**
 * Activity & compliance › Retention › Hold, a page of its own: it asks why,
 * refuses no reason, sends the hold to the person's or the app's endpoint,
 * and goes back to Retention, keeping a super admin's organisation.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { Where } from '../../test/Where'
import { HoldPage } from '../HoldPage'
import type { Erasure } from '../../types'

const ADA: Erasure = {
  producer: { kind: 'person', id: 'u-ada' },
  name: 'ada@acme.com',
  incarnation: 'm-1',
  removed_at: '2026-10-20T10:00:00Z',
  erase_at: '2026-11-19T10:00:00Z',
  state: 'scheduled',
  erased_at: null,
  legal_hold: false,
  exports: 0,
  discarded_by_user_id: null,
  discarded_at: null,
}
const BOT: Erasure = { ...ADA, producer: { kind: 'app', id: 'app-1' }, name: 'Review bot', incarnation: 'app-1' }

function renderAt(route: string, erasures: Erasure[] = [ADA, BOT], orgId = 'demo-org-001') {
  const sent: { url: string; body: unknown } = { url: '', body: null }
  server.use(
    http.get(`/v1/portal/orgs/${orgId}/erasures`, () => HttpResponse.json({ org_id: orgId, erasures })),
    http.put(`/v1/portal/orgs/${orgId}/legal-holds/*`, async ({ request }) => {
      sent.url = new URL(request.url).pathname
      sent.body = await request.json()
      return HttpResponse.json({})
    }),
  )
  renderWithProviders(
    <Routes>
      <Route path="/compliance/retention/hold/:kind/:producerId" element={<HoldPage />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route },
  )
  return sent
}

describe('Hold', () => {
  test('is a page under Activity & compliance › Retention, not a dialog', async () => {
    renderAt('/compliance/retention/hold/person/u-ada')

    expect(await screen.findByRole('heading', { level: 1, name: 'Hold ada@acme.com' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Activity & compliance' })).toHaveAttribute('href', '/compliance')
    expect(crumbs.getByRole('link', { name: 'Retention' })).toHaveAttribute('href', '/compliance?tab=retention')
    expect(screen.getByText(/due to be deleted on 19 Nov 2026/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('refuses no reason at the field, then sends it and goes back to Retention', async () => {
    const sent = renderAt('/compliance/retention/hold/person/u-ada')

    await userEvent.click(await screen.findByRole('button', { name: 'Hold' }))
    expect(screen.getByRole('textbox', { name: 'Why' })).toHaveAccessibleDescription(/Say why, for the record\./)
    expect(sent.body).toBeNull()

    await userEvent.type(screen.getByRole('textbox', { name: 'Why' }), ' Litigation 2026-17 ')
    await userEvent.click(screen.getByRole('button', { name: 'Hold' }))

    await expect.poll(() => sent.body).toEqual({ reason: 'Litigation 2026-17' })
    expect(sent.url).toBe('/v1/portal/orgs/demo-org-001/legal-holds/u-ada')
    expect(await screen.findByTestId('where')).toHaveTextContent('/compliance?tab=retention')
    expect(screen.getByText('On hold')).toBeInTheDocument()
  })

  test("an app's hold goes to the app's endpoint, and a super admin's organisation stays", async () => {
    const sent = renderAt('/compliance/retention/hold/app/app-1?org=o2', [BOT], 'o2')

    await userEvent.type(await screen.findByRole('textbox', { name: 'Why' }), 'Case 9')
    await userEvent.click(screen.getByRole('button', { name: 'Hold' }))

    await expect.poll(() => sent.url).toBe('/v1/portal/orgs/o2/legal-holds/apps/app-1')
    expect(await screen.findByTestId('where')).toHaveTextContent('/compliance?tab=retention&org=o2')
  })

  test("the server's refusal is said at the field, and the page stays", async () => {
    renderAt('/compliance/retention/hold/person/u-ada')
    server.use(http.put('/v1/portal/orgs/demo-org-001/legal-holds/*', () => HttpResponse.json({ detail: 'Holds are off on this server' }, { status: 409 })))

    await userEvent.type(await screen.findByRole('textbox', { name: 'Why' }), 'Case 9')
    await userEvent.click(screen.getByRole('button', { name: 'Hold' }))

    await expect.poll(() => screen.getByRole('textbox', { name: 'Why' }).getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('textbox', { name: 'Why' })).toHaveAccessibleDescription(/Holds are off on this server/)
    expect(screen.queryByTestId('where')).not.toBeInTheDocument()
  })

  test('one already held says so instead of a form', async () => {
    renderAt('/compliance/retention/hold/person/u-ada', [{ ...ADA, state: 'held', legal_hold: true }])

    expect(await screen.findByText('ada@acme.com is already on hold.')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  test('Cancel and Escape go back to Retention', async () => {
    renderAt('/compliance/retention/hold/person/u-ada')

    expect(await screen.findByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/compliance?tab=retention')
    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByTestId('where')).toHaveTextContent('/compliance?tab=retention')
  })
})
