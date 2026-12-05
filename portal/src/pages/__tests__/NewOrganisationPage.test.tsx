/**
 * Server › Organisations › Create organisation, a page of its own: a name
 * and its email domains, one row each — never a comma-separated list.
 * Creating one makes it the organisation the portal works in and opens
 * its own page.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { Where } from '../../test/Where'
import { ACTIVE_ORG_KEY } from '../../auth/storageKeys'
import { NewOrganisationPage } from '../NewOrganisationPage'

const SUPER = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  is_super_admin: true,
}

function renderPage({ answer, me = SUPER }: { answer?: () => Response; me?: Record<string, unknown> } = {}) {
  const sent: { body: unknown } = { body: null }
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(me)),
    http.post('/v1/portal/organizations', async ({ request }) => {
      sent.body = await request.json()
      return answer?.() ?? HttpResponse.json({ id: 'o9', slug: 'acme', display_name: 'Acme' }, { status: 201 })
    }),
  )
  renderWithProviders(
    <Routes>
      <Route path="/organisations/new" element={<NewOrganisationPage />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route: '/organisations/new' },
  )
  return sent
}

const domain = (n?: number) => screen.getByRole('textbox', { name: n ? `Email domain ${n}` : 'Email domain' })

describe('Create organisation', () => {
  test('is a page under Organisations, not a dialog', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Create organisation' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Organisations' })).toHaveAttribute('href', '/organisations')
    expect(crumbs.getByText('Create organisation')).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Organisation name' })).toHaveFocus()
  })

  test('a name and a domain are required, said at their fields, and nothing is sent', async () => {
    const sent = renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Create organisation' }))

    expect(screen.getByRole('textbox', { name: 'Organisation name' })).toHaveAccessibleDescription('Give it a name')
    expect(domain()).toHaveAccessibleDescription('Add at least one domain, like acme.com')
    expect(sent.body).toBeNull()
  })

  test('sends the name and each domain written, one row each; works in it and opens its page', async () => {
    localStorage.removeItem(ACTIVE_ORG_KEY)
    const sent = renderPage()

    await userEvent.type(await screen.findByRole('textbox', { name: 'Organisation name' }), ' Acme ')
    await userEvent.type(domain(), ' Acme.com ')
    await userEvent.click(screen.getByRole('button', { name: 'Add another domain' }))
    expect(domain(2)).toHaveFocus()
    await userEvent.type(domain(2), 'acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add another domain' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }))

    // The empty third row is left out.
    await expect.poll(() => sent.body).toEqual({ display_name: 'Acme', domains: ['acme.com', 'acme.io'] })
    expect(await screen.findByTestId('where')).toHaveTextContent('/organisations/o9')
    expect(screen.getByText('Acme created')).toBeInTheDocument()
    expect(localStorage.getItem(ACTIVE_ORG_KEY)).toBe('o9')
  })

  test('the same domain twice is said at the second, and a row can be removed', async () => {
    const sent = renderPage()

    await userEvent.type(await screen.findByRole('textbox', { name: 'Organisation name' }), 'Acme')
    await userEvent.type(domain(), 'acme.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add another domain' }))
    await userEvent.type(domain(2), 'ACME.com')
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }))

    expect(domain(2)).toHaveAccessibleDescription('This domain is already in the list above')
    expect(sent.body).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Remove ACME.com' }))
    expect(domain()).toHaveValue('acme.com')
  })

  test("a domain the server refuses is said at that domain's row", async () => {
    renderPage({ answer: () => HttpResponse.json({ detail: 'acme.io belongs to another organisation' }, { status: 409 }) })

    await userEvent.type(await screen.findByRole('textbox', { name: 'Organisation name' }), 'Acme')
    await userEvent.type(domain(), 'acme.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add another domain' }))
    await userEvent.type(domain(2), 'acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }))

    await expect.poll(() => domain(2).getAttribute('aria-invalid')).toBe('true')
    expect(domain(2)).toHaveAccessibleDescription('acme.io belongs to another organisation')
    expect(domain(1)).not.toHaveAccessibleDescription()
    expect(screen.queryByTestId('where')).not.toBeInTheDocument()
  })

  test('Cancel and Escape go back to Organisations', async () => {
    renderPage()

    expect(await screen.findByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/organisations')
    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByTestId('where')).toHaveTextContent('/organisations')
  })

  test('is for super admins only', async () => {
    renderPage({ me: { ...SUPER, is_super_admin: false } })

    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
  })
})
