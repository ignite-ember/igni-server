/**
 * Your account › API keys › Create key, a page of its own. The key exists
 * in one response only, so the API keys tab it lands on shows it once —
 * and never again after leaving it.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { chooseOption } from '../../test/chooseOption'
import { NewApiKeyPage } from '../NewApiKeyPage'
import { SettingsPage } from '../SettingsPage'
import type { ApiKey, CreatedApiKey } from '../../types'

const CI: ApiKey = {
  key_id: 'k2',
  name: 'CI',
  user_id: 'demo-user-001',
  created_at: '2026-11-01T10:00:00Z',
  expires_at: '2099-01-30T10:00:00Z',
  last_used_at: null,
  expired: false,
}
const SECRET = 'igpak1.org.k2.s3cr3t'

function renderPage() {
  const sent: { body: unknown } = { body: null }
  let listed: ApiKey[] = []
  server.use(
    http.get('/v1/portal/api-keys', () => HttpResponse.json({ keys: listed })),
    http.post('/v1/portal/api-keys', async ({ request }) => {
      sent.body = await request.json()
      listed = [CI]
      return HttpResponse.json({ ...CI, api_key: SECRET } satisfies CreatedApiKey, { status: 201 })
    }),
  )
  renderWithProviders(
    <Routes>
      <Route path="/settings/keys/new" element={<NewApiKeyPage />} />
      <Route path="/settings" element={<SettingsPage />} />
    </Routes>,
    { route: '/settings/keys/new' },
  )
  return sent
}

describe('Create key', () => {
  test('is a page under Your account › API keys, not a dialog', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Create key' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Your account' })).toHaveAttribute('href', '/settings')
    expect(crumbs.getByRole('link', { name: 'API keys' })).toHaveAttribute('href', '/settings?tab=keys')
    expect(crumbs.getByText('Create key')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText(/You see the key once/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('makes the key, lands on API keys and shows it once, with the list never holding it', async () => {
    const sent = renderPage()

    await userEvent.type(await screen.findByRole('textbox', { name: /What it is for/ }), 'CI')
    await chooseOption(screen.getByRole('combobox', { name: 'Expires after' }), '30')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))

    expect(await screen.findByDisplayValue(SECRET)).toBeInTheDocument()
    expect(sent.body).toEqual({ name: 'CI', expires_in_days: 30 })
    expect(screen.getByRole('button', { name: /^API keys/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/only time the key is shown/)).toBeInTheDocument()
    expect(await screen.findByRole('listitem', { name: 'CI' })).not.toHaveTextContent(SECRET)
  })

  test('the key is not shown again after leaving the tab and coming back', async () => {
    renderPage()

    await userEvent.type(await screen.findByRole('textbox', { name: /What it is for/ }), 'CI')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    expect(await screen.findByDisplayValue(SECRET)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: 'Create key' }))
    await userEvent.click(await screen.findByRole('link', { name: 'Cancel' }))

    expect(await screen.findByRole('listitem', { name: 'CI' })).toBeInTheDocument()
    expect(screen.queryByDisplayValue(SECRET)).not.toBeInTheDocument()
  })

  test('asks what a key is for, at the field, and sends nothing', async () => {
    const sent = renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Create key' }))

    expect(screen.getByRole('textbox', { name: /What it is for/ })).toHaveAccessibleDescription(/Say which program it is for/)
    expect(sent.body).toBeNull()
  })

  test("the server's refusal is said at the field, and the page stays", async () => {
    renderPage()
    server.use(http.post('/v1/portal/api-keys', () => HttpResponse.json({ detail: 'An app key cannot make keys' }, { status: 403 })))

    await userEvent.type(await screen.findByRole('textbox', { name: /What it is for/ }), 'CI')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))

    await expect.poll(() => screen.getByRole('textbox', { name: /What it is for/ }).getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('textbox', { name: /What it is for/ })).toHaveAccessibleDescription(/An app key cannot make keys/)
    expect(screen.getByRole('heading', { level: 1, name: 'Create key' })).toBeInTheDocument()
  })

  test('Cancel and Escape go back to API keys', async () => {
    renderPage()

    expect(await screen.findByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/settings?tab=keys')
    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: /^API keys/ })).toHaveAttribute('aria-pressed', 'true')
  })
})
