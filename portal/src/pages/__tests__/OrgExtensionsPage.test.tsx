/**
 * Extensions for an organisation's admin: what the server offers, with
 * Approve and Revoke for this organisation. Each decision confirms and names
 * what it reaches; an older server without the endpoint is met calmly.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { OrgExtensionsPage } from '../OrgExtensionsPage'
import type { OrganisationExtension } from '../../types'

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
}

function serve(extensions: OrganisationExtension[], me: object = ME) {
  const decided: string[] = []
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(me)),
    http.get('/v1/portal/orgs/:orgId/extensions', ({ params }) =>
      HttpResponse.json({ org_id: params.orgId, extensions, awaiting: extensions.filter((e) => !e.approved).length }),
    ),
    http.post('/v1/portal/orgs/:orgId/extensions/:clientId/:decision', ({ params }) => {
      decided.push(`${params.orgId} ${params.clientId} ${params.decision}`)
      const found = extensions.find((e) => e.client_id === params.clientId)!
      return HttpResponse.json({ ...found, approved: params.decision === 'approve' })
    }),
  )
  return decided
}

describe('OrgExtensionsPage', () => {
  test('lists what the server offers with this organisation’s decision', async () => {
    serve([CODEINDEX, ARTIFACTS])

    renderWithProviders(<OrgExtensionsPage />)

    const codeindex = await screen.findByRole('listitem', { name: 'CodeIndex' })
    expect(within(codeindex).getByText('Not approved here')).toBeInTheDocument()
    expect(within(codeindex).getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    const artifacts = screen.getByRole('listitem', { name: 'Artifacts' })
    expect(within(artifacts).getByText('Approved here')).toBeInTheDocument()
    expect(within(artifacts).getByRole('button', { name: 'Revoke' })).toBeInTheDocument()
    expect(screen.getByText('1 extension is not approved here')).toBeInTheDocument()
  })

  test('approving confirms, names what it will reach, then approves for this organisation', async () => {
    const decided = serve([CODEINDEX])
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    await user.click(within(await screen.findByRole('listitem', { name: 'CodeIndex' })).getByRole('button', { name: 'Approve' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Approve CodeIndex for Acme?' })
    expect(within(dialog).getByText('read Acme’s member directory: names, addresses and roles')).toBeInTheDocument()
    expect(within(dialog).getByText('sign people in to its own pages at https://codeindex.acmecorp.io')).toBeInTheDocument()
    expect(within(dialog).getByText('post messages in its own chats with your people’s agents')).toBeInTheDocument()
    expect(decided).toEqual([])

    await user.click(within(dialog).getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(decided).toEqual(['org-acme client-codeindex approve']))
  })

  test('revoking confirms and says it stops at once', async () => {
    const decided = serve([ARTIFACTS])
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    await user.click(within(await screen.findByRole('listitem', { name: 'Artifacts' })).getByRole('button', { name: 'Revoke' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Revoke Artifacts for Acme?' })
    expect(within(dialog).getByText(/stops acting in Acme at once/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Revoke' }))

    await waitFor(() => expect(decided).toEqual(['org-acme client-artifacts revoke']))
  })

  test('cancelling decides nothing', async () => {
    const decided = serve([CODEINDEX])
    const user = userEvent.setup()

    renderWithProviders(<OrgExtensionsPage />)

    await user.click(within(await screen.findByRole('listitem', { name: 'CodeIndex' })).getByRole('button', { name: 'Approve' }))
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
