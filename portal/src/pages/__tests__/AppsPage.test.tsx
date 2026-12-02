/**
 * Apps: an org admin registers one with a name, an owner and the app's
 * public key — never a private one — and sees it listed.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { AppsPage } from '../AppsPage'
import { parsePublicJwks } from '../../lib/publicJwks'
import type { OrgApp } from '../../types'
import { chooseOption } from '../../test/chooseOption'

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

describe('AppsPage', () => {
  test('lists the apps', async () => {
    server.use(http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [BOT] })))

    renderWithProviders(<AppsPage />)

    expect(await screen.findByRole('link', { name: 'Review bot' })).toHaveAttribute('href', '/apps/app-1')
    // A card each: its owner, its key's thumbprint.
    const card = screen.getByRole('listitem', { name: 'Review bot' })
    expect(card).toHaveTextContent('Owner: alex@ember.sh')
    expect(card).toHaveTextContent('thumb-1')
  })

  test('tags an app with the group it works in, and nothing when it has none', async () => {
    const inGroup: OrgApp = { ...BOT, app_id: 'app-2', client_id: 'app-2', name: 'Triage bot', group_id: 'g-1', group_name: 'Support' }
    server.use(http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [BOT, inGroup] })))

    renderWithProviders(<AppsPage />)

    const tagged = await screen.findByRole('listitem', { name: 'Triage bot' })
    const tag = tagged.querySelector('.hero-chip')
    expect(tag).toHaveTextContent('Support')
    // The Groups icon says what the tag is.
    expect(tag?.querySelector('svg')).not.toBeNull()
    expect(tag).toHaveAttribute('title', "Works in the Support group's setup")
    expect(screen.getByRole('listitem', { name: 'Review bot' }).querySelector('.hero-chip')).toBeNull()
  })

  test('registers one with its public key', async () => {
    let sent: unknown = null
    server.use(
      http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [] })),
      http.post('/v1/portal/apps', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(BOT, { status: 201 })
      }),
    )

    renderWithProviders(
      <Routes>
        <Route path="/apps" element={<AppsPage />} />
        <Route path="/apps/:appId" element={<p>The app page</p>} />
      </Routes>,
      { route: '/apps' },
    )
    expect(await screen.findByText('No apps yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Register app' }))
    await userEvent.type(await screen.findByRole('textbox', { name: /Name/ }), 'Review bot')
    await chooseOption(screen.getByRole('combobox', { name: /Owner/ }), 'Alex Chen')
    await userEvent.click(screen.getByRole('textbox', { name: /public key/ }))
    await userEvent.paste(PUBLIC_KEY)
    await userEvent.click(screen.getByRole('button', { name: 'Register' }))

    await expect.poll(() => sent).toEqual({
      name: 'Review bot',
      owner_user_id: 'demo-user-001',
      jwks: { keys: [{ kty: 'RSA', n: 'abc', e: 'AQAB', kid: 'k1' }] },
    })
    expect(await screen.findByText('Review bot is registered')).toBeInTheDocument()
    // It opens on its own page, to choose its extensions next.
    expect(await screen.findByText('The app page')).toBeInTheDocument()
    expect(screen.getByText(/Next, choose which extensions this app may use/)).toBeInTheDocument()
  })

  test('Register says what is missing instead of sending a half-filled form', async () => {
    let sent = false
    server.use(
      http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [] })),
      http.post('/v1/portal/apps', () => { sent = true; return HttpResponse.json(BOT) }),
    )
    renderWithProviders(<AppsPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Register app' }))
    // A good key alone is not enough: the name and owner are said to be missing.
    await userEvent.click(screen.getByRole('textbox', { name: /public key/ }))
    await userEvent.paste(PUBLIC_KEY)
    await userEvent.click(screen.getByRole('button', { name: 'Register' }))

    expect(screen.getByText('Give it a name people will recognise.')).toBeInTheDocument()
    expect(screen.getByText('Choose who is responsible for it.')).toBeInTheDocument()
    expect(sent).toBe(false)
  })

  test('is for org admins only', async () => {
    server.use(
      http.get('/v1/portal/me', () =>
        HttpResponse.json({ user_id: 'm', email: 'm@x.io', full_name: null, created_at: null, role: 'member' }),
      ),
    )

    renderWithProviders(<AppsPage />)

    expect(await screen.findByText('Organisation admins only')).toBeInTheDocument()
  })
})

describe('parsePublicJwks', () => {
  test('takes one JWK or a set', () => {
    expect(parsePublicJwks(PUBLIC_KEY)).toEqual({ keys: [{ kty: 'RSA', n: 'abc', e: 'AQAB', kid: 'k1' }] })
    expect(parsePublicJwks(`{"keys": [${PUBLIC_KEY}]}`)).toEqual({
      keys: [{ kty: 'RSA', n: 'abc', e: 'AQAB', kid: 'k1' }],
    })
  })

  test('refuses a private key and anything that is not JSON', () => {
    expect(parsePublicJwks('{"kty": "RSA", "d": "secret"}')).toMatch(/private key/)
    expect(parsePublicJwks('not json')).toMatch(/JSON/)
  })
})
