/**
 * One offered extension at /extensions/:clientId, in the organisation's
 * menu: strictly the organisation picked in the switcher — whether it is
 * enabled there, Enable or Disable, what it is and what enabling it
 * allows — for its admin and for a super admin acting in it alike. Nothing
 * of the server or of other organisations: no thumbprint, licence,
 * organisations that enabled it, or decision for every organisation, and
 * the server's registration is never asked for. That is
 * /services/:clientId (ServerExtensionPage.test.tsx).
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { DOCCHAIN_EXTENSION } from '../../test/fixtures/serviceExtensions'
import { ExtensionDetailPage } from '../ExtensionDetailPage'
import type { OrganisationExtension } from '../../types'

const ORG_ADMIN = {
  user_id: 'ada',
  email: 'ada@acmecorp.io',
  full_name: 'Ada Admin',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  is_super_admin: false,
  role: 'admin',
  org_id: 'org-acme',
  org_display_name: 'Acme',
}
const BOSS_IN_ACME = { ...ORG_ADMIN, user_id: 'boss', email: 'boss@acmecorp.io', is_super_admin: true }

const OFFERED_DOCCHAIN: OrganisationExtension = {
  client_id: 'client-docchain',
  name: 'DocChain',
  service_url: 'https://docchain.acmecorp.io',
  extension: {
    extension_id: DOCCHAIN_EXTENSION.extension_id,
    version: DOCCHAIN_EXTENSION.version,
    name: DOCCHAIN_EXTENSION.name,
    description: DOCCHAIN_EXTENSION.description,
    published_at: DOCCHAIN_EXTENSION.published_at,
  },
  service_grants: ['messages'],
  approved: false,
  decided_at: null,
  new: true,
}

/** Asks the page makes of the server's side, which it must never make. */
let serverAsked: string[] = []

/** This organisation's offer, with whatever it decides recorded; the server's side answers too, to be sure it is never asked. */
function serveOrg(me: object, extensions: OrganisationExtension[]) {
  const decided: string[] = []
  serverAsked = []
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(me)),
    http.get('/v1/portal/orgs/:orgId/extensions', ({ params }) => HttpResponse.json({ org_id: params.orgId, extensions, awaiting: 0 })),
    http.post('/v1/portal/orgs/:orgId/extensions/:clientId/:decision', ({ params }) => {
      decided.push(`${params.orgId} ${params.clientId} ${params.decision}`)
      return HttpResponse.json(extensions[0])
    }),
    http.get('/v1/portal/clients/:clientId', ({ params }) => {
      serverAsked.push(`client ${String(params.clientId)}`)
      return HttpResponse.json({
        client_id: 'client-docchain',
        kind: 'service',
        name: 'DocChain',
        base_url: 'https://docchain.acmecorp.io',
        redirect_uris: [],
        thumbprint: 'Zr9wq0ExU1t4mN8bB2xYv3cD5fG7hJ9kL1pQ3sT5uW7',
        state: 'approved',
        created_at: '2026-09-01T10:00:00Z',
        decided_at: '2026-09-01T10:05:00Z',
        approved_organisations: 2,
        enabled_in: [
          { org_id: 'org-acme', slug: 'acme', display_name: 'Acme' },
          { org_id: 'org-globex', slug: 'globex', display_name: 'Globex' },
        ],
      })
    }),
    http.get('/v1/portal/clients', () => {
      serverAsked.push('clients')
      return HttpResponse.json([])
    }),
    http.get('/v1/portal/licence', () => {
      serverAsked.push('licence')
      return HttpResponse.json({})
    }),
  )
  return decided
}

function renderAt(clientId: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/extensions" element={<p>The list of extensions</p>} />
      <Route path="/extensions/:clientId" element={<ExtensionDetailPage />} />
    </Routes>,
    { route: `/extensions/${clientId}` },
  )
}

/** Nothing of the server or of other organisations is on the page. */
function expectNothingOfTheServer() {
  expect(screen.queryByRole('region', { name: 'Every organisation' })).toBeNull()
  expect(screen.queryByRole('region', { name: 'Key thumbprint' })).toBeNull()
  expect(screen.queryByRole('region', { name: 'Enabled in' })).toBeNull()
  expect(screen.queryByText('Globex')).toBeNull()
  expect(screen.queryByText(/Enabled in \d/)).toBeNull()
  expect(screen.queryByText(/for the server/)).toBeNull()
  expect(screen.queryByText(/every organisation/i)).toBeNull()
  expect(screen.queryByRole('button', { name: /every organisation|from the server|for the server/ })).toBeNull()
  expect(screen.queryByText('Licensed')).toBeNull()
  expect(screen.queryByText('Not licensed')).toBeNull()
  // Where its service runs is the server's registration, not this organisation's decision.
  expect(document.body).not.toHaveTextContent('docchain.acmecorp.io')
  expect(serverAsked).toEqual([])
}

describe('ExtensionDetailPage for an organisation admin', () => {
  test("shows this organisation's decision, what it is and what enabling it allows, and Enable", async () => {
    const decided = serveOrg(ORG_ADMIN, [OFFERED_DOCCHAIN])
    const user = userEvent.setup()

    renderAt('client-docchain')

    expect(await screen.findByRole('heading', { level: 1, name: 'DocChain' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Extensions' })).toHaveAttribute('href', '/extensions')
    expect(screen.getByText(DOCCHAIN_EXTENSION.description)).toBeInTheDocument()
    const here = screen.getByRole('region', { name: 'In Acme' })
    expect(within(here).getByText('Not enabled')).toBeInTheDocument()
    expect(within(here).getByText(DOCCHAIN_EXTENSION.version)).toBeInTheDocument()
    expect(screen.getByText('Not enabled here')).toBeInTheDocument()
    expect(screen.getByText('New')).toBeInTheDocument()
    const allows = screen.getByRole('list', { name: 'What DocChain can do in Acme' })
    expect(within(allows).getByText('read Acme’s member directory: names, addresses and roles')).toBeInTheDocument()
    expect(within(allows).getByText('post messages in its own chats with your people’s agents')).toBeInTheDocument()
    expectNothingOfTheServer()

    await user.click(screen.getByRole('button', { name: 'Enable' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Enable DocChain for Acme?' })
    expect(within(dialog).getByText('read Acme’s member directory: names, addresses and roles')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Enable' }))

    await waitFor(() => expect(decided).toEqual(['org-acme client-docchain approve']))
  })

  test('an enabled one is disabled from here', async () => {
    const decided = serveOrg(ORG_ADMIN, [{ ...OFFERED_DOCCHAIN, approved: true, new: false, decided_at: '2026-11-20T10:00:00Z' }])
    const user = userEvent.setup()

    renderAt('client-docchain')

    expect(await screen.findByText('Enabled here')).toBeInTheDocument()
    expect(screen.queryByText('New')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Disable' }))
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Disable DocChain for Acme?' })).getByRole('button', { name: 'Disable' }))

    await waitFor(() => expect(decided).toEqual(['org-acme client-docchain revoke']))
  })

  test('one the server does not offer says so', async () => {
    serveOrg(ORG_ADMIN, [OFFERED_DOCCHAIN])

    renderAt('client-gone')

    expect(await screen.findByRole('heading', { level: 1, name: 'No such extension' })).toBeInTheDocument()
    expect(screen.getByText(/does not offer it to Acme/)).toBeInTheDocument()
    expect(serverAsked).toEqual([])
  })

  test('an older server without per-organisation decisions is explained, not an error', async () => {
    serveOrg(ORG_ADMIN, [])
    server.use(http.get('/v1/portal/orgs/:orgId/extensions', () => HttpResponse.json({ detail: 'Not Found' }, { status: 404 })))

    renderAt('client-docchain')

    expect(await screen.findByText('Approved for the whole server')).toBeInTheDocument()
    expect(screen.queryByText('Could not load the extensions')).toBeNull()
  })

  test('a member is told admins decide', async () => {
    serveOrg({ ...ORG_ADMIN, role: 'member' }, [OFFERED_DOCCHAIN])

    renderAt('client-docchain')

    expect(await screen.findByText('Admins only')).toBeInTheDocument()
  })
})

describe('ExtensionDetailPage for a super admin acting in an organisation', () => {
  test("shows only this organisation's decision, the same as its admin sees, and never asks for the registration", async () => {
    const decided = serveOrg(BOSS_IN_ACME, [OFFERED_DOCCHAIN])
    const user = userEvent.setup()

    renderAt('client-docchain')

    const here = await screen.findByRole('region', { name: 'In Acme' })
    expect(within(here).getByText('Not enabled')).toBeInTheDocument()
    expect(screen.getByTestId('org-extensions-scope')).toHaveTextContent('You are deciding for Acme.')
    expectNothingOfTheServer()

    await user.click(screen.getByRole('button', { name: 'Enable' }))
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Enable DocChain for Acme?' })).getByRole('button', { name: 'Enable' }))
    await waitFor(() => expect(decided).toEqual(['org-acme client-docchain approve']))
    expect(serverAsked).toEqual([])
  })

  test('one only registered with the server, not offered here, is simply not offered: nothing of its registration', async () => {
    serveOrg(BOSS_IN_ACME, [])

    renderAt('client-codeindex')

    expect(await screen.findByRole('heading', { level: 1, name: 'No such extension' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull()
    expectNothingOfTheServer()
  })
})
