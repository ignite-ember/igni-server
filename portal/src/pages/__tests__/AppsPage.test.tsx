/**
 * Apps: the organisation's apps as cards, and the way to Register app
 * (a page of its own, tested in RegisterAppPage.test.tsx).
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { AppsPage } from '../AppsPage'
import { parsePublicJwks } from '../../lib/publicJwks'
import type { OrgApp } from '../../types'
import { OVERVIEW } from '../../test/fixtures/vmProfiles'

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
    const tag = tagged.querySelector('.hero-chip[title="Works in the Support group\'s setup"]')
    expect(tag).toHaveTextContent('Support')
    // The Groups icon says what the tag is.
    expect(tag?.querySelector('svg')).not.toBeNull()
    expect(screen.getByRole('listitem', { name: 'Review bot' }).querySelector('.hero-chip[title^="Works in"]')).toBeNull()
  })

  describe('each card names the cloud workspace profile the app gets', () => {
    const OVERVIEW_WITH = {
      ...OVERVIEW,
      groups: [{ id: 'g-1', name: 'Support', vm_profile_id: 'p-browser', member_count: 4 }],
      apps: [],
    }

    test("its own, the org default, or its group's while it is in one", async () => {
      const own: OrgApp = { ...BOT, app_id: 'app-3', client_id: 'app-3', name: 'Browser bot', vm_profile_id: 'p-browser' }
      // In Support, it gets Support's Browser, not its own default.
      const inGroup: OrgApp = { ...BOT, app_id: 'app-2', client_id: 'app-2', name: 'Triage bot', group_id: 'g-1', group_name: 'Support' }
      server.use(
        http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [BOT, own, inGroup] })),
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW_WITH)),
      )

      renderWithProviders(<AppsPage />)

      const alone = await screen.findByRole('listitem', { name: 'Review bot' })
      expect(await within(alone).findByLabelText('Cloud workspace profile: Org default (Standard)')).toBeInTheDocument()
      expect(within(screen.getByRole('listitem', { name: 'Browser bot' })).getByLabelText('Cloud workspace profile: Browser')).toBeInTheDocument()
      const grouped = within(screen.getByRole('listitem', { name: 'Triage bot' }))
      expect(grouped.getByLabelText('Cloud workspace profile: Browser, from Support')).toBeInTheDocument()
    })

    test('the chip carries the icon profiles wear elsewhere', async () => {
      server.use(
        http.get('/v1/portal/apps', () => HttpResponse.json({ apps: [BOT] })),
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW_WITH)),
      )

      renderWithProviders(<AppsPage />)

      const chip = (await screen.findByLabelText('Cloud workspace profile: Org default (Standard)')).closest('.hero-chip')
      expect(chip?.querySelector('svg')).not.toBeNull()
      expect(chip).toHaveAttribute('title', 'Cloud workspace profile: Org default (Standard)')
    })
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
