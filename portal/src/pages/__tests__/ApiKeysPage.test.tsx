/**
 * API keys: the list never shows a key; revoking asks first. Making one is
 * a page of its own that hands the key here to show once (NewApiKeyPage.test.tsx).
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { ApiKeysPage } from '../ApiKeysPage'
import { SettingsPage } from '../SettingsPage'
import type { ApiKey } from '../../types'

const NIGHTLY: ApiKey = {
  key_id: 'k1',
  name: 'Nightly review',
  user_id: 'demo-user-001',
  created_at: '2026-11-01T10:00:00Z',
  expires_at: '2099-01-30T10:00:00Z',
  last_used_at: null,
  expired: false,
}

function meAs(role: 'admin' | 'member') {
  return {
    user_id: 'demo-user-001',
    email: 'alex@ember.sh',
    full_name: 'Alex',
    created_at: '2026-01-01T00:00:00Z',
    role,
    org_id: 'demo-org-001',
    organizations: [{ id: 'demo-org-001', slug: 'demo', display_name: 'Demo', role }],
  }
}

describe('ApiKeysPage', () => {
  test('Create key opens its own page', async () => {
    server.use(http.get('/v1/portal/api-keys', () => HttpResponse.json({ keys: [] })))

    renderWithProviders(<ApiKeysPage />)

    expect(await screen.findByText('No API keys')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Create key' })).toHaveAttribute('href', '/settings/keys/new')
    expect(screen.queryByRole('button', { name: 'Create key' })).not.toBeInTheDocument()
  })

  test('says what a key can do before anyone makes one', async () => {
    server.use(http.get('/v1/portal/api-keys', () => HttpResponse.json({ keys: [] })))
    renderWithProviders(<ApiKeysPage />)
    expect(await screen.findByText(/A key acts as its owner, with the same access, except it can't create more keys/)).toBeInTheDocument()
  })

  test('revoking asks first; Cancel keeps the key', async () => {
    let revoked = ''
    server.use(
      http.get('/v1/portal/api-keys', () => HttpResponse.json({ keys: [NIGHTLY] })),
      http.delete('/v1/portal/api-keys/:id', ({ params }) => {
        revoked = String(params.id)
        return new HttpResponse(null, { status: 204 })
      }),
    )

    renderWithProviders(<ApiKeysPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke the key “Nightly review”' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Revoke “Nightly review”?' })
    expect(dialog).toHaveTextContent(/stops working within minutes/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(revoked).toBe('')
  })

  test('confirming revokes that key', async () => {
    let revoked = ''
    server.use(
      http.get('/v1/portal/api-keys', () =>
        HttpResponse.json({ keys: [NIGHTLY, { ...NIGHTLY, key_id: 'k3', name: 'Old', expired: true }] }),
      ),
      http.delete('/v1/portal/api-keys/:id', ({ params }) => {
        revoked = String(params.id)
        return new HttpResponse(null, { status: 204 })
      }),
    )

    renderWithProviders(<ApiKeysPage />)

    expect(await screen.findByText('Expired')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Revoke the key “Nightly review”' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Revoke key' }))
    await expect.poll(() => revoked).toBe('k1')
    expect(await screen.findByText('Key revoked')).toBeInTheDocument()
  })

  test('a key expiring within a week is flagged', async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString()
    server.use(http.get('/v1/portal/api-keys', () => HttpResponse.json({ keys: [{ ...NIGHTLY, expires_at: soon }] })))
    renderWithProviders(<ApiKeysPage />)
    const chip = await screen.findByText('Expires in 3 days')
    expect(chip.closest('.hero-chip--attention')).not.toBeNull()
  })

  test("Your account: an admin's API keys tab shows their own, and Everyone's keys shows all with the owner", async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () =>
        HttpResponse.json({ members: [{ id: 'u2', user_id: 'u2', email: 'bo@x.io', full_name: 'Bo', role: 'member', status: 'active' }], total: 1 }),
      ),
      http.get('/v1/portal/api-keys', () => HttpResponse.json({ keys: [NIGHTLY, { ...NIGHTLY, key_id: 'k9', name: "Bo's bot", user_id: 'u2' }] })),
    )

    renderWithProviders(<SettingsPage />, { route: '/settings?tab=keys' })
    expect(await screen.findByRole('button', { name: /^API keys/ })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('button', { name: /^Everyone's keys/ })).toHaveTextContent('2')
    expect(await screen.findByText('Nightly review')).toBeInTheDocument()
    expect(screen.queryByText("Bo's bot")).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Your account')

    await userEvent.click(screen.getByRole('button', { name: /^Everyone's keys/ }))
    expect(await screen.findByText("Bo's bot")).toBeInTheDocument()
    expect(await screen.findByText('Owner: Bo')).toBeInTheDocument()
    expect(screen.getByText('Owner: You')).toBeInTheDocument()
    // Creating makes your own key, so it is offered on your tab only.
    expect(screen.queryByRole('link', { name: 'Create key' })).not.toBeInTheDocument()
  })

  test("a member gets no Everyone's keys tab", async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('member'))),
      http.get('/v1/portal/api-keys', () => HttpResponse.json({ keys: [NIGHTLY] })),
    )
    renderWithProviders(<SettingsPage />, { route: '/settings?tab=everyone' })
    expect(await screen.findByRole('button', { name: /^API keys/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Everyone's keys/ })).not.toBeInTheDocument()
  })
})
