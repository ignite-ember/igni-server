/**
 * Every organisation on the install, for super admins: what each owns,
 * adding a domain, and the server's refusal to remove one in use shown
 * as it is.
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

  test('adds a domain from a dialog that says what it does', async () => {
    let sent: unknown = null
    serve()
    server.use(
      http.post('/v1/portal/organizations/o1/domains', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({}, { status: 201 })
      }),
    )
    renderWithProviders(<OrganisationsPage />)
    await userEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Add domain…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add a domain to Acme' })
    expect(dialog).toHaveTextContent(/joins Acme/)
    await userEvent.type(within(dialog).getByLabelText('Domain'), 'Acme-UK.io')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add domain' }))
    await expect.poll(() => sent).toEqual({ domain: 'acme-uk.io' })
  })

  test('removing a domain asks first and says members stay; Cancel removes nothing', async () => {
    let removed = ''
    serve()
    server.use(
      http.delete('/v1/portal/organizations/o1/domains/:d', ({ params }) => {
        removed = String(params.d)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(<OrganisationsPage />)
    await userEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Remove acmecorp.io from Acme' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Stop new @acmecorp.io sign-ins from joining Acme?' })
    expect(dialog).toHaveTextContent('Existing members stay.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(removed).toBe('')
    await userEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Remove acmecorp.io from Acme' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove domain' }))
    await expect.poll(() => removed).toBe('acmecorp.io')
  })

  test("shows why a domain in use cannot be removed", async () => {
    serve()
    server.use(
      http.delete('/v1/portal/organizations/o1/domains/:d', () =>
        HttpResponse.json({ detail: 'Members of this organisation use acmecorp.io. Remove them first.' }, { status: 409 }),
      ),
    )
    renderWithProviders(<OrganisationsPage />)
    await userEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Remove acmecorp.io from Acme' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove domain' }))
    expect(await screen.findByText('Members of this organisation use acmecorp.io. Remove them first.')).toBeInTheDocument()
  })

  test('an organisation you belong to can be opened from its menu', async () => {
    serve()
    renderWithProviders(<OrganisationsPage />)
    expect(within(await openMenu()).getByRole('menuitem', { name: /Open/ })).toBeInTheDocument()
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
    expect(within(menu).getByRole('menuitem', { name: /Add domain/ })).toBeInTheDocument()
  })
})
