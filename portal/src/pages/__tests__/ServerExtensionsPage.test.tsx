/**
 * Server › All extensions, at /services: a catalog with Installed / Available /
 * Licence header tabs. Installed is what registered itself — waiting,
 * approved for every organisation with how many enabled it, revoked —
 * with the thumbprint a super admin compares before approving; every
 * decision confirms and says it reaches every organisation. Available is
 * what the licence knows about that has not connected.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { ServerExtensionsPage as ServicesPage } from '../ServerExtensionsPage'
import { ARTIFACTS_EXTENSION } from '../../test/fixtures/serviceExtensions'
import type { RegisteredClient } from '../../types'

const ME = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  is_super_admin: true,
}

const APPROVED: RegisteredClient = {
  client_id: 'client-artifacts',
  kind: 'service',
  name: 'Artifacts',
  base_url: 'https://artifacts.acmecorp.io',
  redirect_uris: [],
  thumbprint: 'Zr9wq0ExU1t4mN8bB2xYv3cD5fG7hJ9kL1pQ3sT5uW7',
  state: 'approved',
  created_at: '2026-09-01T10:00:00Z',
  decided_at: '2026-09-01T10:05:00Z',
  extension: {
    extension_id: ARTIFACTS_EXTENSION.extension_id,
    version: ARTIFACTS_EXTENSION.version,
    name: ARTIFACTS_EXTENSION.name,
    description: ARTIFACTS_EXTENSION.description,
    published_at: ARTIFACTS_EXTENSION.published_at,
  },
}

const PENDING: RegisteredClient = {
  client_id: 'client-codeindex',
  kind: 'service',
  name: 'CodeIndex',
  base_url: 'https://codeindex.acmecorp.io',
  redirect_uris: ['https://codeindex.acmecorp.io/auth/callback'],
  thumbprint: 'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs',
  state: 'pending',
  created_at: '2026-08-01T10:00:00Z',
  decided_at: null,
  extension: null,
}

function serve(clients: RegisteredClient[]) {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(ME)),
    http.get('/v1/portal/clients', () => HttpResponse.json(clients)),
    http.get('/v1/portal/extension-priority', () => HttpResponse.json({ entries: [], set_by: '', set_at: null })),
  )
}

const ORDER = {
  entries: [
    { extension_id: 'igni.artifacts', name: 'Artifacts', service: 'Artifacts' },
    { extension_id: 'igni.codeindex', name: 'CodeIndex', service: 'CodeIndex' },
  ],
  set_by: '',
  set_at: null,
}

async function approve(name: string) {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: `Approve ${name} for the server` }))
  const dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('checkbox'))
  await user.click(within(dialog).getByRole('button', { name: 'Approve' }))
}

const LICENSED = (module: string, extra: object = {}) => ({
  module, state: 'valid', reason: null, licence_id: 'L-1', customer: 'Acme', kind: 'commercial', users: 50,
  expires: '2027-12-01T00:00:00Z', read_only_from: null, days_left: 365, message: null, ...extra,
})

describe('ServerExtensionsPage', () => {
  test('counts the organisations that approved an approved service', async () => {
    serve([{ ...APPROVED, approved_organisations: 3 }, { ...PENDING, approved_organisations: 0 }])

    renderWithProviders(<ServicesPage />)

    const artifacts = await screen.findByRole('listitem', { name: 'Artifacts' })
    expect(within(artifacts).getByText('Enabled in 3 organisations')).toBeInTheDocument()
    expect(within(screen.getByRole('listitem', { name: 'CodeIndex' })).queryByText(/Enabled in/)).toBeNull()
  })

  test('the count links to the organisations on the extension\'s page, where each can be disabled', async () => {
    serve([{ ...APPROVED, approved_organisations: 3 }])

    renderWithProviders(<ServicesPage />)

    const artifacts = await screen.findByRole('listitem', { name: 'Artifacts' })
    expect(within(artifacts).getByRole('link', { name: 'Enabled in 3 organisations' })).toHaveAttribute(
      'href',
      `/services/${APPROVED.client_id}#enabled-in`,
    )
  })

  test('the approved are approved for this server, and revoking says it is the whole server\'s', async () => {
    serve([APPROVED])
    const user = userEvent.setup()

    renderWithProviders(<ServicesPage />)

    const approved = await screen.findByRole('region', { name: /Approved for this server/ })
    expect(within(approved).getByText(/to disable it for one organisation/)).toBeInTheDocument()
    expect(screen.queryByText(/Approved for every organisation/)).toBeNull()
    const revoke = within(approved).getByRole('button', { name: 'Revoke Artifacts for the whole server' })
    expect(revoke).toHaveAttribute('title', 'Revoke Artifacts for the whole server')
    await user.click(revoke)
    const dialog = await screen.findByRole('alertdialog', { name: 'Revoke Artifacts for the whole server?' })
    expect(dialog).toHaveTextContent('It stops for every organisation on this server, not only one')
    expect(dialog).toHaveTextContent('To turn it off for a single organisation, disable it there instead')
  })

  test('says nothing about who an extension is available to: every organisation is offered it', async () => {
    serve([{ ...APPROVED, approved_organisations: 1 }])

    renderWithProviders(<ServicesPage />)

    const artifacts = await screen.findByRole('listitem', { name: 'Artifacts' })
    expect(within(artifacts).getByText('Enabled in 1 organisation')).toBeInTheDocument()
    expect(within(artifacts).queryByText(/Available to/)).toBeNull()
  })

  test('an older server without the count shows none', async () => {
    serve([APPROVED])

    renderWithProviders(<ServicesPage />)

    const artifacts = await screen.findByRole('listitem', { name: 'Artifacts' })
    expect(within(artifacts).queryByText(/Enabled in/)).toBeNull()
  })

  test('approving says each organisation approves it for itself', async () => {
    serve([PENDING])
    const user = userEvent.setup()

    renderWithProviders(<ServicesPage />)

    await user.click(await screen.findByRole('button', { name: 'Approve CodeIndex for the server' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/only once that organisation's admins enable it there/)).toBeInTheDocument()
  })

  test('lists only extensions: platform clients and apps are not, and the count says the same', async () => {
    serve([
      APPROVED,
      PENDING,
      { ...PENDING, client_id: 'client-gateway', kind: 'platform', name: 'Fleet gateway' },
      { ...APPROVED, client_id: 'client-node', kind: 'platform', name: 'Fleet node', extension: null },
      { ...APPROVED, client_id: 'client-app', kind: 'app', name: 'Acme dashboard', extension: null },
    ])

    renderWithProviders(<ServicesPage />)

    const waiting = await screen.findByRole('list', { name: 'Extensions waiting for approval' })
    expect(within(waiting).getAllByRole('listitem').map((i) => i.getAttribute('aria-label'))).toEqual(['CodeIndex'])
    const approved = screen.getByRole('list', { name: 'Approved extensions' })
    expect(within(approved).getAllByRole('listitem').map((i) => i.getAttribute('aria-label'))).toEqual(['Artifacts'])
    await waitFor(() => expect(screen.getByRole('button', { name: /Installed/ })).toHaveTextContent('Installed2'))
    // A waiting platform client is announced on the Platform page, not here.
    expect(within(screen.getByRole('region', { name: /Waiting for this server's approval/ })).getByText('1')).toBeInTheDocument()
    expect(screen.queryByText(/Fleet/)).not.toBeInTheDocument()
    expect(screen.queryByText('Acme dashboard')).not.toBeInTheDocument()
  })

  test('with only platform clients registered, it has no extensions yet', async () => {
    serve([{ ...PENDING, client_id: 'client-gateway', kind: 'platform', name: 'Fleet gateway' }])

    renderWithProviders(<ServicesPage />)

    expect(await screen.findByText('No extensions yet')).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Fleet gateway' })).not.toBeInTheDocument()
    expect(screen.queryByText(/waiting for approval/)).not.toBeInTheDocument()
  })

  test('marks a service whose update asks for more than was approved', async () => {
    serve([{ ...APPROVED, held_version: '0.2.0' }, PENDING])

    renderWithProviders(<ServicesPage />)

    const artifacts = await screen.findByRole('listitem', { name: 'Artifacts' })
    expect(within(artifacts).getByText(/Its update 0.2.0 asks for more than you approved/)).toBeInTheDocument()
    expect(within(screen.getByRole('listitem', { name: 'CodeIndex' })).queryByText(/asks for more/)).toBeNull()
    expect(screen.getByText("1 extension's update asks for more than you approved")).toBeInTheDocument()
  })

  test('lists what is waiting first, with the thumbprint to compare in full', async () => {
    // Served approved-first: the page, not the server, puts the pending
    // one on top, because that is the one somebody came here to decide.
    serve([APPROVED, PENDING])

    renderWithProviders(<ServicesPage />)

    const waiting = await screen.findByRole('region', { name: /Waiting for this server's approval/ })
    const regions = screen.getAllByRole('region')
    expect(regions[0]).toBe(waiting)
    expect(within(waiting).getByText(/Approving it for this server offers it to every organisation/)).toBeInTheDocument()
    const items = [
      within(waiting).getByRole('listitem', { name: 'CodeIndex' }),
      within(screen.getByRole('region', { name: /Approved for this server/ })).getByRole('listitem', { name: 'Artifacts' }),
    ]

    const codeindex = items[0]
    expect(within(codeindex).getByText('Waiting for approval')).toBeInTheDocument()
    // Exactly as the service printed it — not truncated, not reformatted.
    expect(within(codeindex).getByText(PENDING.thumbprint)).toBeInTheDocument()
    expect(within(codeindex).getByText(PENDING.thumbprint).tagName).toBe('CODE')
    expect(within(codeindex).getByText(/compare with its log/i)).toBeInTheDocument()

    // Kept on waiting cards only: an approved one has been compared already.
    expect(within(items[1]).queryByText(APPROVED.thumbprint)).not.toBeInTheDocument()
    expect(within(items[1]).getByText('Approved')).toBeInTheDocument()
  })

  test('links each service to its own website, in a new tab', async () => {
    serve([APPROVED, PENDING])

    renderWithProviders(<ServicesPage />)

    const link = await screen.findByRole('link', { name: "Open Artifacts's website" })
    expect(link).toHaveAttribute('href', 'https://artifacts.acmecorp.io')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test("shows what each service ships, or that it has not sent it yet", async () => {
    serve([APPROVED, PENDING])

    renderWithProviders(<ServicesPage />)

    const codeindex = await screen.findByRole('listitem', { name: 'CodeIndex' })
    const artifacts = screen.getByRole('listitem', { name: 'Artifacts' })

    // Artifacts uploaded its extension: what it does, its version, and its name opens all of it.
    expect(within(artifacts).getByText(ARTIFACTS_EXTENSION.description)).toBeInTheDocument()
    expect(within(artifacts).getByText('0.1.0')).toBeInTheDocument()
    expect(within(artifacts).getByRole('link', { name: 'Artifacts' })).toHaveAttribute('href', '/services/client-artifacts')

    // CodeIndex has not: said plainly, with its own page still reachable.
    expect(within(codeindex).getByText('Has not uploaded its extension yet.')).toBeInTheDocument()
    expect(within(codeindex).getByRole('link', { name: 'CodeIndex' })).toHaveAttribute('href', '/services/client-codeindex')
  })

  test('approves a pending service', async () => {
    serve([PENDING])
    let approved: string | null = null
    server.use(
      http.post('/v1/portal/clients/:clientId/approve', ({ params }) => {
        approved = String(params.clientId)
        return HttpResponse.json({ ...PENDING, state: 'approved', decided_at: '2026-09-02T00:00:00Z' })
      }),
    )

    const user = userEvent.setup()
    renderWithProviders(<ServicesPage />)
    await user.click(await screen.findByRole('button', { name: 'Approve CodeIndex for the server' }))

    // It asks first, shows the thumbprint large, says who it reaches, and
    // will not approve until the thumbprint is said to match.
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(PENDING.thumbprint)).toBeInTheDocument()
    expect(dialog).toHaveTextContent('available to every organisation on this server')
    expect(within(dialog).getByRole('button', { name: 'Approve' })).toBeDisabled()
    expect(approved).toBeNull()
    await user.click(within(dialog).getByRole('checkbox', { name: "This matches the thumbprint in CodeIndex's log" }))
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(approved).toBe('client-codeindex'))
  })

  test('revokes only once the confirmation is accepted', async () => {
    serve([APPROVED])
    let revoked: string | null = null
    server.use(
      http.post('/v1/portal/clients/:clientId/revoke', ({ params }) => {
        revoked = String(params.clientId)
        return HttpResponse.json({ ...APPROVED, state: 'revoked' })
      }),
    )

    const user = userEvent.setup()
    renderWithProviders(<ServicesPage />)

    // Cancelling leaves it alone.
    await user.click(await screen.findByRole('button', { name: 'Revoke Artifacts for the whole server' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(revoked).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Revoke Artifacts for the whole server' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/within ten minutes/i)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Revoke' }))

    await waitFor(() => expect(revoked).toBe('client-artifacts'))
  })

  test('removes a registration after confirming', async () => {
    serve([PENDING])
    let removed: string | null = null
    server.use(
      http.delete('/v1/portal/clients/:clientId', ({ params }) => {
        removed = String(params.clientId)
        return new HttpResponse(null, { status: 204 })
      }),
    )

    const user = userEvent.setup()
    renderWithProviders(<ServicesPage />)
    await user.click(await screen.findByRole('button', { name: 'Remove CodeIndex from the server' }))
    expect(removed).toBeNull()
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(removed).toBe('client-codeindex'))
  })

  test("shows the server's reason when a decision is refused", async () => {
    serve([PENDING])
    server.use(
      http.post('/v1/portal/clients/:clientId/approve', () =>
        HttpResponse.json({ detail: 'No such client' }, { status: 404 }),
      ),
    )

    renderWithProviders(<ServicesPage />)
    await approve('CodeIndex')

    expect(await screen.findByText('No such client')).toBeInTheDocument()
  })

  test('shows why approving is refused when another service ships the same extension', async () => {
    serve([PENDING])
    const reason = 'another approved service already ships igni.codeindex'
    server.use(
      http.post('/v1/portal/clients/:clientId/approve', () => HttpResponse.json({ detail: reason }, { status: 409 })),
    )

    renderWithProviders(<ServicesPage />)
    await approve('CodeIndex')

    expect(await screen.findByText('Not changed')).toBeInTheDocument()
    expect(screen.getByText(reason)).toBeInTheDocument()
  })

  test('says so when nothing has registered', async () => {
    serve([])

    renderWithProviders(<ServicesPage />)

    expect(await screen.findByText('No extensions yet')).toBeInTheDocument()
    expect(screen.getByText(/nothing works until you approve it/)).toBeInTheDocument()
  })

  test('is not for anybody else', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...ME, is_super_admin: false })))

    renderWithProviders(<ServicesPage />)

    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
  })

  test('sets the priority order that settles collisions between extensions', async () => {
    serve([APPROVED, PENDING])
    let saved: unknown = null
    server.use(
      http.get('/v1/portal/extension-priority', () => HttpResponse.json(ORDER)),
      http.put('/v1/portal/extension-priority', async ({ request }) => {
        saved = await request.json()
        return HttpResponse.json({
          entries: [ORDER.entries[1], ORDER.entries[0]],
          set_by: 'boss@acmecorp.io',
          set_at: '2026-10-25T09:00:00Z',
        })
      }),
    )

    renderWithProviders(<ServicesPage />)

    const order = await screen.findByLabelText('Priority of extensions')
    expect(screen.getByText(/the order they were approved in/)).toBeInTheDocument()
    expect(within(order).getByRole('button', { name: 'Move Artifacts higher' })).toBeDisabled()
    // A move saves at once, with "Saved" — there is no Save button.
    await userEvent.click(within(order).getByRole('button', { name: 'Move CodeIndex higher' }))

    await waitFor(() => expect(saved).toEqual({ order: ['igni.codeindex', 'igni.artifacts'] }))
    expect(await screen.findByText(/Set by boss@acmecorp.io/)).toBeInTheDocument()
    expect(screen.getByText('Saved')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument()
  })

  test('each installed card carries its licence state as a chip and the expiry as meta', async () => {
    serve([APPROVED])
    server.use(
      http.get('/v1/portal/licence', () =>
        HttpResponse.json({ path: 'x', installed: true, problem: null, licence_id: 'L-1', customer: 'Acme', kind: 'commercial', issued: null, modules: [LICENSED('artifacts'), LICENSED('fleet')] }),
      ),
    )
    renderWithProviders(<ServicesPage />)

    const card = await screen.findByRole('listitem', { name: 'Artifacts' })
    expect(await within(card).findByText('Licensed')).toBeInTheDocument()
    expect(within(card).getByText(/^Expires /)).toBeInTheDocument()
    expect(within(card).getByText('Up to 50 people')).toBeInTheDocument()
  })

  test('Installed and Available are header tabs with counts, kept in ?tab=', async () => {
    serve([APPROVED])
    server.use(
      http.get('/v1/portal/licence', () =>
        HttpResponse.json({ path: 'x', installed: true, problem: null, licence_id: 'L-1', customer: 'Acme', kind: 'commercial', issued: null, modules: [LICENSED('artifacts'), LICENSED('fleet'), { ...LICENSED('codeindex'), state: 'unlicensed', users: null, expires: null }] }),
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<ServicesPage />)

    const installed = await screen.findByRole('button', { name: /Installed/ })
    expect(installed).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(installed).toHaveTextContent('Installed1'))
    const available = screen.getByRole('button', { name: /Available/ })
    await waitFor(() => expect(available).toHaveTextContent('Available1'))

    await user.click(available)
    // CodeIndex has not connected; Artifacts has, so it is not offered; Fleet is the platform, not an extension.
    const list = await screen.findByRole('list', { name: 'Available extensions' })
    expect(within(list).getAllByRole('listitem').map((i) => i.getAttribute('aria-label'))).toEqual(['CodeIndex'])
    expect(within(list).getByRole('listitem', { name: 'CodeIndex' })).toHaveTextContent('Not licensed')
    expect(screen.queryByRole('list', { name: 'Approved extensions' })).not.toBeInTheDocument()
  })

  test('the Available tab opens from ?tab=available', async () => {
    serve([])
    renderWithProviders(<ServicesPage />, { route: '/services?tab=available' })

    expect(await screen.findByRole('list', { name: 'Available extensions' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Available/ })).toHaveAttribute('aria-pressed', 'true')
  })

  test('search narrows the cards', async () => {
    serve([APPROVED, PENDING])
    const user = userEvent.setup()
    renderWithProviders(<ServicesPage />)

    await screen.findByRole('listitem', { name: 'Artifacts' })
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await user.type(screen.getByRole('textbox', { name: 'Search' }), 'codei')

    expect(screen.getByRole('listitem', { name: 'CodeIndex' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Artifacts' })).not.toBeInTheDocument()
  })

  test('removing says the extension can register again', async () => {
    serve([PENDING])
    const user = userEvent.setup()
    renderWithProviders(<ServicesPage />)

    await user.click(await screen.findByRole('button', { name: 'Remove CodeIndex from the server' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('registers again the next time it starts')
  })

  test('approving, revoking and removing each say they reach every organisation, or the server', async () => {
    serve([APPROVED, PENDING])
    const user = userEvent.setup()
    renderWithProviders(<ServicesPage />)

    await user.click(await screen.findByRole('button', { name: 'Approve CodeIndex for the server' }))
    expect(await screen.findByRole('alertdialog', { name: 'Approve CodeIndex for this server?' })).toBeInTheDocument()
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Revoke Artifacts for the whole server' }))
    expect(await screen.findByRole('alertdialog', { name: 'Revoke Artifacts for the whole server?' })).toBeInTheDocument()
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Remove CodeIndex from the server' }))
    expect(await screen.findByRole('alertdialog', { name: 'Remove CodeIndex from the server?' })).toBeInTheDocument()
  })

  test('lists what the server revoked, to approve again or remove', async () => {
    serve([APPROVED, { ...PENDING, client_id: 'client-old', name: 'Old notes', state: 'revoked', decided_at: '2026-09-03T00:00:00Z' }])

    renderWithProviders(<ServicesPage />)

    const revoked = await screen.findByRole('region', { name: /Revoked for this server/ })
    expect(within(revoked).getByRole('listitem', { name: 'Old notes' })).toBeInTheDocument()
    expect(within(revoked).getByRole('button', { name: 'Approve Old notes for the server' })).toBeInTheDocument()
    expect(within(revoked).getByRole('button', { name: 'Remove Old notes from the server' })).toBeInTheDocument()
    expect(within(revoked).queryByRole('listitem', { name: 'Artifacts' })).toBeNull()
  })

  test('has no organisation decision on it: no Enable or Disable, and no organisation\'s listing is asked for', async () => {
    serve([APPROVED, PENDING])
    let orgAsked = false
    server.use(
      http.get('/v1/portal/orgs/:orgId/extensions', () => {
        orgAsked = true
        return HttpResponse.json({ org_id: 'x', extensions: [] })
      }),
    )

    renderWithProviders(<ServicesPage />)

    await screen.findByRole('listitem', { name: 'Artifacts' })
    expect(screen.queryByRole('button', { name: 'Enable' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Disable' })).toBeNull()
    expect(screen.queryByTestId('org-extensions-scope')).toBeNull()
    expect(orgAsked).toBe(false)
  })

  test('the Licence tab opens from ?tab=licence', async () => {
    serve([])
    renderWithProviders(<ServicesPage />, { route: '/services?tab=licence' })

    expect(await screen.findByRole('button', { name: 'Licence' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('button', { name: 'Install licence' })).toBeInTheDocument()
  })
})
