/**
 * Apps › Register app, a page of its own: a name, an owner and the app's
 * public key — never a private one. Registering opens the new app's page
 * on its Extensions tab; Cancel and Escape go back to Apps.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { chooseOption } from '../../test/chooseOption'
import { Where } from '../../test/Where'
import { RegisterAppPage } from '../RegisterAppPage'
import type { OrgApp } from '../../types'

const BOT: OrgApp = {
  app_id: 'app-1',
  client_id: 'app-1',
  name: 'Review bot',
  owner_user_id: 'demo-user-001',
  owner_email: 'alex@ember.sh',
  thumbprint: 'thumb-1',
  vm_profile_id: null,
  created_at: '2026-10-26T10:00:00Z',
}

const PUBLIC_KEY = '{"kty": "RSA", "n": "abc", "e": "AQAB", "kid": "k1"}'

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/apps/new" element={<RegisterAppPage />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route: '/apps/new' },
  )
}

async function fill({ name = 'Review bot', owner = true, key = PUBLIC_KEY }: { name?: string; owner?: boolean; key?: string } = {}) {
  if (name) await userEvent.type(await screen.findByRole('textbox', { name: /Name/ }), name)
  if (owner) await chooseOption(screen.getByRole('combobox', { name: /Owner/ }), 'Alex Chen')
  if (key) {
    await userEvent.click(screen.getByRole('textbox', { name: /public key/ }))
    await userEvent.paste(key)
  }
}

describe('Register app', () => {
  test('is a page under Apps', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Register app' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Apps' })).toHaveAttribute('href', '/apps')
    expect(crumbs.getByText('Register app')).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('registers the app with its public key and lands on its Extensions tab', async () => {
    let sent: unknown = null
    server.use(
      http.post('/v1/portal/apps', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(BOT, { status: 201 })
      }),
    )
    renderPage()

    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Register app' }))

    await expect.poll(() => sent).toEqual({
      name: 'Review bot',
      owner_user_id: 'demo-user-001',
      jwks: { keys: [{ kty: 'RSA', n: 'abc', e: 'AQAB', kid: 'k1' }] },
    })
    expect(await screen.findByTestId('where')).toHaveTextContent('/apps/app-1?tab=extensions')
    expect(screen.getByText('Review bot is registered')).toBeInTheDocument()
    expect(screen.getByText(/Compare the key thumbprint thumb-1 .* Next, choose which extensions this app may use/)).toBeInTheDocument()
  })

  test('says at each field what is missing, and sends nothing', async () => {
    let sent = false
    server.use(http.post('/v1/portal/apps', () => ((sent = true), HttpResponse.json(BOT))))
    renderPage()

    await fill({ name: '', owner: false })
    await userEvent.click(screen.getByRole('button', { name: 'Register app' }))

    expect(screen.getByRole('textbox', { name: /Name/ })).toHaveAccessibleDescription('Give it a name people will recognise.')
    expect(screen.getByRole('combobox', { name: /Owner/ })).toHaveAccessibleDescription(/Choose who is responsible for it\./)
    expect(sent).toBe(false)
  })

  test('refuses a private key at the key field, before anything is sent', async () => {
    let sent = false
    server.use(http.post('/v1/portal/apps', () => ((sent = true), HttpResponse.json(BOT))))
    renderPage()

    await fill({ key: '{"kty": "RSA", "d": "secret"}' })
    await userEvent.click(screen.getByRole('button', { name: 'Register app' }))

    expect(screen.getByRole('textbox', { name: /public key/ })).toHaveAccessibleDescription(/private key/)
    expect(sent).toBe(false)
  })

  test("the server's refusal of the key is said at the key field, and the page stays", async () => {
    server.use(http.post('/v1/portal/apps', () => HttpResponse.json({ detail: 'Another app already uses this key' }, { status: 409 })))
    renderPage()

    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Register app' }))

    await expect.poll(() => screen.getByRole('textbox', { name: /public key/ }).getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('textbox', { name: /public key/ })).toHaveAccessibleDescription(/Another app already uses this key/)
    expect(screen.queryByTestId('where')).not.toBeInTheDocument()
  })

  test('Cancel goes back to Apps', async () => {
    renderPage()

    expect(await screen.findByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/apps')
  })

  test('Escape goes back to Apps', async () => {
    renderPage()
    await screen.findByRole('heading', { level: 1, name: 'Register app' })
    // Escape inside a field belongs to the field; from the page it goes back.
    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')

    expect(await screen.findByTestId('where')).toHaveTextContent('/apps')
  })

  test('is for org admins only', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json({ user_id: 'm', email: 'm@x.io', full_name: null, created_at: null, role: 'member' })),
    )
    renderPage()

    expect(await screen.findByText('Organisation admins only')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Register app' })).not.toBeInTheDocument()
  })
})
