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
import { chooseOption } from '../../test/chooseOption'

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

  test('the super admin adds and removes a model budget for an organisation', async () => {
    serve()
    const sent: unknown[] = []
    let held: unknown[] = []
    server.use(
      http.get('/v1/portal/inference', () =>
        HttpResponse.json({
          nodes: [{ id: 'n1', models: ['claude-opus-5-5', 'igni-1'], health: { state: 'healthy' } }],
          total_in_flight: 0,
          total_capacity: 8,
          utilization: 0,
          registration_enabled: false,
          heartbeat_interval_seconds: 30,
        }),
      ),
      http.get('/v1/portal/orgs/o1/model-budgets', () =>
        HttpResponse.json({ org_id: 'o1', budgets: held, updated_by: null, updated_at: null }),
      ),
      http.put('/v1/portal/orgs/o1/model-budgets', async ({ request }) => {
        const body = (await request.json()) as { budgets: Record<string, unknown>[] }
        sent.push(body)
        held = body.budgets.map((b) => ({ ...b, used_tokens: 0, used_requests: 0, resets_at: '2027-01-01T00:00:00Z' }))
        return HttpResponse.json({ org_id: 'o1', budgets: held, updated_by: 'boss@acmecorp.io', updated_at: '2026-12-02T00:00:00Z' })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<OrganisationsPage />)
    await user.click(within(await openMenu()).getByRole('menuitem', { name: /Model budgets/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Model budgets: Acme' })
    expect(await within(dialog).findByText(/this organisation is not limited/)).toBeInTheDocument()

    await chooseOption(within(dialog).getByRole('combobox', { name: 'Model' }), 'claude-opus-5-5')
    await user.type(within(dialog).getByRole('spinbutton', { name: 'Tokens' }), '100000')
    await user.click(within(dialog).getByRole('button', { name: 'Add budget' }))

    expect(await within(dialog).findByText(/100,000 tokens a month/)).toBeInTheDocument()
    expect(sent).toEqual([{ budgets: [{ model: 'claude-opus-5-5', period: 'month', max_tokens: 100000, max_requests: null }] }])

    await user.click(within(dialog).getByRole('button', { name: 'Remove the monthly budget for claude-opus-5-5' }))
    expect(await within(dialog).findByText(/this organisation is not limited/)).toBeInTheDocument()
    expect(sent[1]).toEqual({ budgets: [] })
  })

  test('a budget with no limit is not sent', async () => {
    serve()
    let puts = 0
    server.use(
      http.put('/v1/portal/orgs/o1/model-budgets', () => {
        puts += 1
        return HttpResponse.json({})
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<OrganisationsPage />)
    await user.click(within(await openMenu()).getByRole('menuitem', { name: /Model budgets/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Model budgets: Acme' })
    await user.click(within(dialog).getByRole('button', { name: 'Add budget' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Choose a model.')
    expect(puts).toBe(0)
  })
})
