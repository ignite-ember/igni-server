/**
 * One organisation's own page: its name changed in place (the switcher's
 * Rename opens it), and for a super admin its email domains, added and
 * removed here — removing one asks first, and a domain in use is refused
 * in the server's words.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { Where } from '../../test/Where'
import { OrganisationPage } from '../OrganisationPage'

const ACME = { id: 'o1', slug: 'acme', display_name: 'Acme', domains: ['acmecorp.io'], members: 3 }

function meAs({ superAdmin = true, role = 'admin' }: { superAdmin?: boolean; role?: 'admin' | 'member' } = {}) {
  return {
    user_id: 'boss',
    email: 'boss@acmecorp.io',
    full_name: 'The Boss',
    created_at: '2026-01-01T00:00:00Z',
    role,
    org_id: 'o1',
    organizations: [{ id: 'o1', slug: 'acme', display_name: 'Acme', role }],
    is_super_admin: superAdmin,
  }
}

function renderAt(me = meAs(), entry: string | { pathname: string; state: unknown } = '/organisations/o1') {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(me)),
    http.get('/v1/portal/deployment/organizations', () => HttpResponse.json([ACME])),
  )
  renderWithProviders(
    <Routes>
      <Route path="/organisations/:orgId" element={<OrganisationPage />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route: entry as string },
  )
}

const nameField = () => screen.getByRole('textbox', { name: 'Organisation name' })

describe('the name', () => {
  test('is changed in place on the organisation page, under Organisations for a super admin', async () => {
    let sent: unknown = null
    server.use(
      http.patch('/v1/portal/organizations/o1', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ id: 'o1', slug: 'acme', display_name: 'Acme Ltd' })
      }),
    )
    renderAt()

    expect(await screen.findByRole('heading', { level: 1, name: 'Acme' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Organisations' })).toHaveAttribute('href', '/organisations')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.clear(await screen.findByRole('textbox', { name: 'Organisation name' }))
    await userEvent.type(nameField(), 'Acme Ltd{Enter}')

    await expect.poll(() => sent).toEqual({ display_name: 'Acme Ltd' })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(nameField()).toHaveValue('Acme Ltd')
  })

  test('an empty name is said at the field, and nothing is sent', async () => {
    let sent = false
    server.use(http.patch('/v1/portal/organizations/o1', () => ((sent = true), HttpResponse.json({}))))
    renderAt()

    await userEvent.clear(await screen.findByRole('textbox', { name: 'Organisation name' }))
    await userEvent.tab()

    expect(screen.getByRole('alert')).toHaveTextContent('Give it a name')
    expect(sent).toBe(false)
  })

  test('leaving the field with the name unchanged sends nothing', async () => {
    let sent = false
    server.use(http.patch('/v1/portal/organizations/o1', () => ((sent = true), HttpResponse.json({}))))
    renderAt()

    await userEvent.type(await screen.findByRole('textbox', { name: 'Organisation name' }), ' ')
    await userEvent.tab()

    expect(sent).toBe(false)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test("the server's refusal is said at the name", async () => {
    server.use(http.patch('/v1/portal/organizations/o1', () => HttpResponse.json({ detail: 'Only admins rename it' }, { status: 403 })))
    renderAt()

    await userEvent.type(await screen.findByRole('textbox', { name: 'Organisation name' }), ' Ltd{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent('Only admins rename it')
  })

  test("an organisation's admin, opened from the switcher's Rename, gets the name ready to change and no domains", async () => {
    renderAt(meAs({ superAdmin: false }), { pathname: '/organisations/o1', state: { from: '/team', rename: true } })

    expect(await screen.findByRole('textbox', { name: 'Organisation name' })).toHaveFocus()
    expect(screen.queryByRole('region', { name: /Email domains/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Organisations' })).not.toBeInTheDocument()
  })

  test('Escape goes back where it was opened from', async () => {
    renderAt(meAs({ superAdmin: false }), { pathname: '/organisations/o1', state: { from: '/team' } })
    await screen.findByRole('textbox', { name: 'Organisation name' })

    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')

    expect(await screen.findByTestId('where')).toHaveTextContent('/team')
  })

  test('a member of it is told it is not for them', async () => {
    renderAt(meAs({ superAdmin: false, role: 'member' }))

    expect(await screen.findByText('Organisation admins only')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})

describe('the domains, for a super admin', () => {
  test('are listed, and one is added right there, as written but lower case', async () => {
    let sent: unknown = null
    server.use(
      http.post('/v1/portal/organizations/o1/domains', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({}, { status: 201 })
      }),
    )
    renderAt()

    const section = await screen.findByRole('region', { name: /Email domains/ })
    expect(within(section).getByText('acmecorp.io')).toBeInTheDocument()
    expect(section).toHaveTextContent(/joins Acme automatically/)
    await userEvent.type(within(section).getByRole('textbox', { name: 'Add a domain' }), 'Acme-UK.io')
    await userEvent.click(within(section).getByRole('button', { name: 'Add domain' }))

    await expect.poll(() => sent).toEqual({ domain: 'acme-uk.io' })
    expect(await screen.findByText('acme-uk.io now joins Acme')).toBeInTheDocument()
  })

  test('one already there, or none written, is said at the field', async () => {
    renderAt()
    const section = await screen.findByRole('region', { name: /Email domains/ })

    await userEvent.click(within(section).getByRole('button', { name: 'Add domain' }))
    expect(within(section).getByRole('textbox', { name: 'Add a domain' })).toHaveAccessibleDescription(/Enter a domain/)
    await userEvent.type(within(section).getByRole('textbox', { name: 'Add a domain' }), 'acmecorp.io')
    await userEvent.click(within(section).getByRole('button', { name: 'Add domain' }))
    expect(within(section).getByRole('textbox', { name: 'Add a domain' })).toHaveAccessibleDescription(/acmecorp.io already joins Acme/)
  })

  test('removing one asks first and says members stay; Cancel removes nothing', async () => {
    let removed = ''
    server.use(
      http.delete('/v1/portal/organizations/o1/domains/:d', ({ params }) => {
        removed = String(params.d)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderAt()

    await userEvent.click(await screen.findByRole('button', { name: 'Remove acmecorp.io from Acme' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Stop new @acmecorp.io sign-ins from joining Acme?' })
    expect(dialog).toHaveTextContent('Existing members stay.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(removed).toBe('')

    await userEvent.click(screen.getByRole('button', { name: 'Remove acmecorp.io from Acme' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove domain' }))
    await expect.poll(() => removed).toBe('acmecorp.io')
  })

  test('a domain in use is refused in the server’s words', async () => {
    server.use(
      http.delete('/v1/portal/organizations/o1/domains/:d', () =>
        HttpResponse.json({ detail: 'Members of this organisation use acmecorp.io. Remove them first.' }, { status: 409 }),
      ),
    )
    renderAt()

    await userEvent.click(await screen.findByRole('button', { name: 'Remove acmecorp.io from Acme' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove domain' }))

    expect(await screen.findByText('Members of this organisation use acmecorp.io. Remove them first.')).toBeInTheDocument()
  })
})
