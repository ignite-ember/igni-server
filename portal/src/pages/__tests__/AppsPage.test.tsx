/**
 * Apps: the organisation's apps as cards, and the way to Register app
 * (a page of its own, tested in RegisterAppPage.test.tsx).
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { AppsPage } from '../AppsPage'
import { parsePublicJwks } from '../../lib/publicJwks'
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

  test('Register app opens its own page, not a dialog', async () => {
    server.use(http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [] })))

    renderWithProviders(<AppsPage />)

    expect(await screen.findByText('No apps yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Register app' })).toHaveAttribute('href', '/apps/new')
    expect(screen.queryByRole('button', { name: 'Register app' })).not.toBeInTheDocument()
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
