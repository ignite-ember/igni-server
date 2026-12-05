/**
 * Extensions for an organisation's admin: every extension the server
 * offers, New until decided, with Enable and Disable for the organisation
 * picked in the switcher, filtered Enabled / Not enabled. Each decision
 * confirms and names what it reaches; an older server without the endpoint
 * is met calmly. Nothing of the server or of other organisations is here,
 * for a super admin either: registrations waiting for approval, licences,
 * how many organisations enabled each, revoking for every organisation,
 * Available and Licence are on Server › All extensions (ServerExtensionsPage).
 */
import { afterEach, describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { ExtensionsPage as OrgExtensionsPage } from '../ExtensionsPage'
import type { OrganisationExtension, RegisteredClient } from '../../types'
import { ACTIVE_ORG_KEY } from '../../auth/storageKeys'

const ME = {
  user_id: 'ada',
  email: 'ada@acmecorp.io',
  full_name: 'Ada Admin',
  created_at: '2026-01-01T00:00:00Z',
  role: 'admin',
  org_id: 'org-acme',
  org_display_name: 'Acme',
  organizations: [],
  is_super_admin: false,
}

const CODEINDEX: OrganisationExtension = {
  client_id: 'client-codeindex',
  name: 'CodeIndex',
  service_url: 'https://codeindex.acmecorp.io',
  extension: {
    extension_id: 'igni.codeindex',
    version: '1.2.0',
    name: 'CodeIndex',
    description: 'Indexes your code',
    published_at: '2026-11-01T00:00:00Z',
  },
  service_grants: ['messages'],
  approved: false,
  decided_at: null,
  new: true,
}

const ARTIFACTS: OrganisationExtension = {
  ...CODEINDEX,
  client_id: 'client-artifacts',
  name: 'Artifacts',
  service_url: 'https://artifacts.acmecorp.io',
  extension: { ...CODEINDEX.extension!, extension_id: 'igni.artifacts', name: 'Artifacts', description: 'Documents' },
  service_grants: [],
  approved: true,
  decided_at: '2026-11-20T10:00:00Z',
  new: false,
}

let asked: string[] = []

function serve(extensions: OrganisationExtension[], me: object = ME) {
  const decided: string[] = []
  asked = []
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(me)),
    http.get('/v1/portal/orgs/:orgId/extensions', ({ params }) => {
      asked.push(String(params.orgId))
      return HttpResponse.json({
        org_id: params.orgId,
        extensions,
        awaiting: extensions.filter((e) => !e.approved).length,
        new: extensions.filter((e) => e.new).length,
      })
    }),
    http.post('/v1/portal/orgs/:orgId/extensions/:clientId/:decision', ({ params }) => {
      decided.push(`${params.orgId} ${params.clientId} ${params.decision}`)
      const found = extensions.find((e) => e.client_id === params.clientId)!
      return HttpResponse.json({ ...found, approved: params.decision === 'approve' })
    }),
  )
  return decided
}

afterEach(() => localStorage.clear())

describe('OrgExtensionsPage', () => {
  test('lists what the server offers with this organisation’s decision', async () => {
    serve([CODEINDEX, ARTIFACTS])

    renderWithProviders(<OrgExtensionsPage />)

    const codeindex = await screen.findByRole('listitem', { name: 'CodeIndex' })
    expect(within(codeindex).getByText('Not enabled here')).toBeInTheDocument()
    expect(within(codeindex).getByRole('button', { name: 'Enable' })).toBeInTheDocument()
    const artifacts = screen.getByRole('listitem', { name: 'Artifacts' })
    expect(within(artifacts).getByText('Enabled here')).toBeInTheDocument()
    expect(within(artifacts).getByRole('button', { name: 'Disable' })).toBeInTheDocument()
    expect(screen.getByText('1 new extension is offered')).toBeInTheDocument()
  })

  test('marks what was never decided as New, and only that', async () => {
    serve([CODEINDEX, ARTIFACTS, { ...CODEINDEX, client_id: 'client-notes', name: 'Notes', extension: null, new: false, decided_at: '2026-11-21T10:00:00Z' }])

    renderWithProviders(<OrgExtensionsPage />)

    expect(within(await screen.findByRole('listitem', { name: 'CodeIndex' })).getByText('New')).toBeInTheDocument()
    expect(within(screen.getByRole('listitem', { name: 'Artifacts' })).queryByText('New')).toBeNull()
    expect(within(screen.getByRole('listitem', { name: 'Notes' })).queryByText('New')).toBeNull()
  })

  test('an older server without the flag counts what was never decided as New', async () => {
    const older: OrganisationExtension = { ...CODEINDEX }
    delete older.new
    serve([older])

    renderWithProviders(<OrgExtensionsPage />)

    expect(within(await screen.findByRole('listitem', { name: 'CodeIndex' })).getByText('New')).toBeInTheDocument()
  })

  test('filters Enabled and Not enabled, with their counts', async () => {
    serve([CODEINDEX, ARTIFACTS])
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    const tabs = await screen.findByRole('group', { name: 'Which extensions' })
    expect(within(tabs).getByRole('button', { name: /All/ })).toHaveTextContent('2')
    await user.click(within(tabs).getByRole('button', { name: /^Enabled/ }))
    expect(screen.getByRole('listitem', { name: 'Artifacts' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'CodeIndex' })).toBeNull()

    await user.click(within(tabs).getByRole('button', { name: /Not enabled/ }))
    expect(screen.getByRole('listitem', { name: 'CodeIndex' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Artifacts' })).toBeNull()
  })

  test('an empty filter says so', async () => {
    serve([CODEINDEX])
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    await user.click(within(await screen.findByRole('group', { name: 'Which extensions' })).getByRole('button', { name: /^Enabled/ }))
    expect(screen.getByText('Nothing is enabled in Acme')).toBeInTheDocument()
  })

  test('decides for the organisation picked in the switcher and names it', async () => {
    localStorage.setItem(ACTIVE_ORG_KEY, 'org-globex')
    const decided = serve([CODEINDEX], {
      ...ME,
      org_id: null,
      org_display_name: null,
      organizations: [
        { id: 'org-acme', slug: 'acme', display_name: 'Acme', role: 'admin' },
        { id: 'org-globex', slug: 'globex', display_name: 'Globex', role: 'admin' },
      ],
    })
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    await waitFor(() => expect(screen.getByTestId('org-extensions-scope')).toHaveTextContent('You are deciding for Globex.'))
    await user.click(within(await screen.findByRole('listitem', { name: 'CodeIndex' })).getByRole('button', { name: 'Enable' }))
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Enable CodeIndex for Globex?' })).getByRole('button', { name: 'Enable' }))

    await waitFor(() => expect(decided).toEqual(['org-globex client-codeindex approve']))
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((orgId) => orgId === 'org-globex')).toBe(true)
  })

  test('a member of the picked organisation is told admins decide, whatever they are elsewhere', async () => {
    localStorage.setItem(ACTIVE_ORG_KEY, 'org-globex')
    serve([CODEINDEX], {
      ...ME,
      org_id: null,
      org_display_name: null,
      organizations: [
        { id: 'org-acme', slug: 'acme', display_name: 'Acme', role: 'admin' },
        { id: 'org-globex', slug: 'globex', display_name: 'Globex', role: 'member' },
      ],
    })

    renderWithProviders(<OrgExtensionsPage />)

    expect(await screen.findByText('Admins only')).toBeInTheDocument()
  })

  test('approving confirms, names what it will reach, then approves for this organisation', async () => {
    const decided = serve([CODEINDEX])
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    await user.click(within(await screen.findByRole('listitem', { name: 'CodeIndex' })).getByRole('button', { name: 'Enable' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Enable CodeIndex for Acme?' })
    expect(within(dialog).getByText('read Acme’s member directory: names, addresses and roles')).toBeInTheDocument()
    expect(within(dialog).getByText('sign people in to its own pages')).toBeInTheDocument()
    // Where its service runs is the server's registration, not part of this organisation's decision.
    expect(dialog).not.toHaveTextContent('codeindex.acmecorp.io')
    expect(within(dialog).getByText('post messages in its own chats with your people’s agents')).toBeInTheDocument()
    expect(decided).toEqual([])

    await user.click(within(dialog).getByRole('button', { name: 'Enable' }))

    await waitFor(() => expect(decided).toEqual(['org-acme client-codeindex approve']))
  })

  test('disabling confirms and says it stops at once', async () => {
    const decided = serve([ARTIFACTS])
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    await user.click(within(await screen.findByRole('listitem', { name: 'Artifacts' })).getByRole('button', { name: 'Disable' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Disable Artifacts for Acme?' })
    expect(within(dialog).getByText(/stops acting in Acme at once/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Disable' }))

    await waitFor(() => expect(decided).toEqual(['org-acme client-artifacts revoke']))
  })

  test('cancelling decides nothing', async () => {
    const decided = serve([CODEINDEX])
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    await user.click(within(await screen.findByRole('listitem', { name: 'CodeIndex' })).getByRole('button', { name: 'Enable' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))

    expect(decided).toEqual([])
  })

  test('an older server without the endpoint is explained, not an error', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(ME)),
      http.get('/v1/portal/orgs/:orgId/extensions', () => HttpResponse.json({ detail: 'Not Found' }, { status: 404 })),
    )

    renderWithProviders(<OrgExtensionsPage />)

    expect(await screen.findByText('Approved for the whole server')).toBeInTheDocument()
    expect(screen.queryByText('Could not load the extensions')).not.toBeInTheDocument()
  })

  test('nothing offered yet says where extensions come from', async () => {
    serve([])

    renderWithProviders(<OrgExtensionsPage />)

    expect(await screen.findByText('No extensions on this server yet')).toBeInTheDocument()
  })

  test('a member is told admins decide', async () => {
    serve([CODEINDEX], { ...ME, role: 'member' })

    renderWithProviders(<OrgExtensionsPage />)

    expect(await screen.findByText('Admins only')).toBeInTheDocument()
  })
})

const LICENSED = (module: string, extra: object = {}) => ({
  module, state: 'valid', reason: null, licence_id: 'L-1', customer: 'Acme', kind: 'commercial', users: 50,
  expires: '2027-12-01T00:00:00Z', read_only_from: null, days_left: 365, message: null, ...extra,
})

const LICENCE = {
  path: 'x', installed: true, problem: null, licence_id: 'L-1', customer: 'Acme', kind: 'commercial', issued: null,
  modules: [LICENSED('artifacts'), LICENSED('codeindex'), LICENSED('fleet'), { ...LICENSED('factory'), state: 'unlicensed', users: null, expires: null }],
}

function registration(extension: OrganisationExtension, extra: Partial<RegisteredClient> = {}): RegisteredClient {
  return {
    client_id: extension.client_id,
    kind: 'service',
    name: extension.name,
    base_url: extension.service_url,
    redirect_uris: [],
    thumbprint: `thumb-${extension.client_id}`,
    state: 'approved',
    created_at: '2026-09-01T10:00:00Z',
    decided_at: '2026-09-01T10:05:00Z',
    extension: extension.extension,
    approved_organisations: 3,
    ...extra,
  }
}

const SEARCH_PENDING: RegisteredClient = {
  ...registration(CODEINDEX),
  client_id: 'client-search',
  name: 'Search',
  base_url: 'https://search.acmecorp.io',
  thumbprint: 'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs',
  state: 'pending',
  decided_at: null,
  extension: null,
  approved_organisations: 0,
}

const OLD_REVOKED: RegisteredClient = { ...SEARCH_PENDING, client_id: 'client-old', name: 'Old notes', thumbprint: 'old', state: 'revoked' }
const GATEWAY_PENDING: RegisteredClient = { ...SEARCH_PENDING, client_id: 'client-gateway', kind: 'platform', name: 'Fleet gateway', thumbprint: 'gw' }

const BOSS = { ...ME, user_id: 'boss', email: 'boss@acmecorp.io', full_name: 'The Boss', is_super_admin: true }

/** The server's side as a super admin is served it; `serverAsked` says whether the page asked for it at all. */
let serverAsked: string[] = []
function serveServer(clients: RegisteredClient[]) {
  const decided: string[] = []
  serverAsked = []
  server.use(
    http.get('/v1/portal/clients', () => {
      serverAsked.push('clients')
      return HttpResponse.json(clients)
    }),
    http.get('/v1/portal/licence', () => {
      serverAsked.push('licence')
      return HttpResponse.json(LICENCE)
    }),
    http.get('/v1/portal/extension-priority', () => HttpResponse.json({ entries: [], set_by: '', set_at: null })),
    http.post('/v1/portal/clients/:clientId/:decision', ({ params }) => {
      decided.push(`${params.clientId} ${params.decision}`)
      return HttpResponse.json({})
    }),
    http.delete('/v1/portal/clients/:clientId', ({ params }) => {
      decided.push(`${params.clientId} remove`)
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return decided
}

const OFFERED = [CODEINDEX, ARTIFACTS]
const REGISTERED = [registration(ARTIFACTS), registration(CODEINDEX, { approved_organisations: 1 }), SEARCH_PENDING, OLD_REVOKED, GATEWAY_PENDING]

describe('ExtensionsPage for an organisation admin', () => {
  test('shows nothing of the server: no approvals, licences, counts, server-wide actions, Available or Licence', async () => {
    serve(OFFERED)
    serveServer(REGISTERED)

    renderWithProviders(<OrgExtensionsPage />)

    const artifacts = await screen.findByRole('listitem', { name: 'Artifacts' })
    expect(within(artifacts).getByRole('button', { name: 'Disable' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Extensions' })).toBeInTheDocument()
    expect(screen.getByTestId('org-extensions-scope')).toHaveTextContent('You are deciding for Acme.')
    expect(screen.queryByText('Waiting for approval')).not.toBeInTheDocument()
    expect(screen.queryByText('Every organisation')).not.toBeInTheDocument()
    expect(screen.queryByText(/Enabled in \d/)).not.toBeInTheDocument()
    expect(screen.queryByText('Licensed')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /for every organisation|from the server|for the server/ })).not.toBeInTheDocument()
    const tabs = within(screen.getByRole('group', { name: 'Which extensions' })).getAllByRole('button')
    expect(tabs.map((t) => t.textContent?.replace(/\d+$/, ''))).toEqual(['All', 'Enabled', 'Not enabled'])
    expect(screen.queryByText(/Server settings/)).not.toBeInTheDocument()
    // It never asks for the server's registrations or licence.
    expect(serverAsked).toEqual([])
  })

  test('each extension opens its own page under Extensions', async () => {
    serve(OFFERED)

    renderWithProviders(<OrgExtensionsPage />)

    const codeindex = await screen.findByRole('listitem', { name: 'CodeIndex' })
    expect(within(codeindex).getByRole('link', { name: 'CodeIndex' })).toHaveAttribute('href', '/extensions/client-codeindex')
  })

  test('?tab=available and ?tab=licence fall back to All', async () => {
    serve(OFFERED)
    serveServer(REGISTERED)

    renderWithProviders(<OrgExtensionsPage />, { route: '/extensions?tab=available' })

    expect(await screen.findByRole('listitem', { name: 'CodeIndex' })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Available extensions' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('ExtensionsPage for a super admin acting in an organisation', () => {
  test("shows only this organisation's offer and decision: nothing of the server or of other organisations", async () => {
    serve(OFFERED, BOSS)
    serveServer(REGISTERED)

    renderWithProviders(<OrgExtensionsPage />)

    const artifacts = await screen.findByRole('listitem', { name: 'Artifacts' })
    expect(within(artifacts).getByText('Enabled here')).toBeInTheDocument()
    expect(within(artifacts).getByRole('button', { name: 'Disable' })).toBeInTheDocument()
    expect(within(screen.getByRole('listitem', { name: 'CodeIndex' })).getByRole('button', { name: 'Enable' })).toBeInTheDocument()
    expect(screen.getByTestId('org-extensions-scope')).toHaveTextContent('You are deciding for Acme.')
    // No registrations, thumbprints, licences, counts of organisations, server-wide decisions or priority.
    expect(screen.queryByText('Waiting for approval')).not.toBeInTheDocument()
    expect(screen.queryByText('Search')).not.toBeInTheDocument()
    expect(screen.queryByText(SEARCH_PENDING.thumbprint)).not.toBeInTheDocument()
    expect(screen.queryByText('Old notes')).not.toBeInTheDocument()
    expect(screen.queryByText(/Every organisation/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Enabled in \d/)).not.toBeInTheDocument()
    expect(screen.queryByText('Licensed')).not.toBeInTheDocument()
    expect(screen.queryByText('Up to 50 people')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Priority of extensions')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /for every organisation|from the server|for the server|for the whole server|for this server/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /on every organisation/ })).not.toBeInTheDocument()
    // Nor the organisations it is enabled in, each with its own Disable: that is Server › All extensions'.
    expect(screen.queryByText(/Approved for this server|Revoked for this server/)).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Organisations it is enabled in' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Disable .+ for / })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Disable/ }).map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Disable'])
    // Nor where an extension's service runs: that is the registration, on Server › All extensions.
    expect(screen.queryByText('https://artifacts.acmecorp.io')).not.toBeInTheDocument()
    const tabs = within(screen.getByRole('group', { name: 'Which extensions' })).getAllByRole('button')
    expect(tabs.map((t) => t.textContent?.replace(/\d+$/, ''))).toEqual(['All', 'Enabled', 'Not enabled'])
    // It never asks for the server's registrations or licence.
    expect(serverAsked).toEqual([])
  })

  test("?tab=licence and ?tab=available fall back to this organisation's All", async () => {
    serve(OFFERED, BOSS)
    serveServer(REGISTERED)

    renderWithProviders(<OrgExtensionsPage />, { route: '/extensions?tab=licence' })

    expect(await screen.findByRole('listitem', { name: 'CodeIndex' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: 'Install licence' })).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Available extensions' })).not.toBeInTheDocument()
    expect(serverAsked).toEqual([])
  })

  test('decides for this organisation only, never for the server', async () => {
    const orgDecided = serve(OFFERED, BOSS)
    const serverDecided = serveServer(REGISTERED)
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    await user.click(within(await screen.findByRole('listitem', { name: 'Artifacts' })).getByRole('button', { name: 'Disable' }))
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Disable Artifacts for Acme?' })).getByRole('button', { name: 'Disable' }))

    await waitFor(() => expect(orgDecided).toEqual(['org-acme client-artifacts revoke']))
    expect(serverDecided).toEqual([])
  })

  test('a super admin who is only a member of the organisation still decides for it, and sees only it', async () => {
    serve(OFFERED, { ...BOSS, role: 'member' })
    serveServer(REGISTERED)

    renderWithProviders(<OrgExtensionsPage />)

    expect(await screen.findByRole('listitem', { name: 'Artifacts' })).toBeInTheDocument()
    expect(screen.queryByText('Admins only')).not.toBeInTheDocument()
    expect(screen.queryByText('Waiting for approval')).not.toBeInTheDocument()
    expect(serverAsked).toEqual([])
  })
})
