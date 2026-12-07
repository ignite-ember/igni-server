/**
 * Every organisation on the install, for super admins: what each owns,
 * and the way to its own page, where its name and domains change
 * (OrganisationPage.test.tsx).
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { OrganisationsPage } from '../OrganisationsPage'

const ME = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [{ id: 'o1', slug: 'acme', display_name: 'Acme', role: 'admin' }],
  is_super_admin: true,
}

const ACME = { id: 'o1', slug: 'acme', display_name: 'Acme', domains: ['acmecorp.io'], members: 3 }

function serve() {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(ME)),
    http.get('/v1/portal/deployment/organizations', () => HttpResponse.json([ACME])),
  )
}

async function openMenu() {
  await userEvent.click(await screen.findByRole('button', { name: 'Actions for Acme' }))
  return screen.findByRole('menu')
}

describe('OrganisationsPage', () => {
  test('lists each organisation with its domains and members, and says how domains work', async () => {
    serve()
    renderWithProviders(<OrganisationsPage />)
    expect(await screen.findByText('Acme')).toBeInTheDocument()
    expect(screen.getByText('acmecorp.io')).toBeInTheDocument()
    expect(screen.getByText('3 members')).toBeInTheDocument()
    expect(screen.getByText(/joins it automatically/)).toBeInTheDocument()
  })

  test('an organisation with starts waiting for room says how many; none waiting, or an older server, says nothing', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(ME)),
      http.get('/v1/portal/deployment/organizations', () =>
        HttpResponse.json([
          { ...ACME, waiting: 3 },
          { ...ACME, id: 'o2', slug: 'beta', display_name: 'Beta', waiting: 0 },
          { ...ACME, id: 'o3', slug: 'gamma', display_name: 'Gamma' },
        ]),
      ),
    )
    renderWithProviders(<OrganisationsPage />)
    expect(await screen.findByText('3 waiting')).toBeInTheDocument()
    expect(screen.getAllByText(/waiting/)).toHaveLength(1)
  })

  test('each organisation opens on its own page, and Create organisation is a page too', async () => {
    serve()
    renderWithProviders(<OrganisationsPage />)

    expect(await screen.findByRole('link', { name: 'Acme' })).toHaveAttribute('href', '/organisations/o1')
    expect(screen.getByRole('link', { name: 'Create organisation' })).toHaveAttribute('href', '/organisations/new')
    expect(screen.queryByRole('button', { name: 'Create organisation' })).not.toBeInTheDocument()
  })

  test('the portal can be switched to an organisation you belong to, from its menu', async () => {
    serve()
    renderWithProviders(<OrganisationsPage />)
    expect(within(await openMenu()).getByRole('menuitem', { name: /Work in it/ })).toBeInTheDocument()
  })

  test('one you do not belong to has no menu', async () => {
    serve()
    server.use(http.get('/v1/portal/deployment/organizations', () => HttpResponse.json([ACME, { ...ACME, id: 'o2', slug: 'globex', display_name: 'Globex' }])))
    renderWithProviders(<OrganisationsPage />)
    await screen.findByRole('link', { name: 'Globex' })
    expect(screen.queryByRole('button', { name: 'Actions for Globex' })).not.toBeInTheDocument()
  })

  test('is not for anybody else', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...ME, is_super_admin: false })))
    renderWithProviders(<OrganisationsPage />)
    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
  })

  test("sets no model budgets: they are on each model's page in its organisation", async () => {
    serve()
    renderWithProviders(<OrganisationsPage />)
    const menu = await openMenu()
    expect(within(menu).queryByRole('menuitem', { name: /budget/i })).toBeNull()
  })
})
