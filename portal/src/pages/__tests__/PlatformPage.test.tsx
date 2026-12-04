/**
 * Platform: the cloud's own components — Fleet's gateway and node agents —
 * with the same thumbprint check and decisions they had under Extensions,
 * and nothing else: no extension, no app.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { PlatformPage } from '../PlatformPage'
import type { RegisteredClient } from '../../types'

const ME = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  is_super_admin: true,
}

const GATEWAY: RegisteredClient = {
  client_id: 'client-gateway',
  kind: 'platform',
  name: 'Fleet gateway',
  base_url: 'https://fleet.acmecorp.io',
  redirect_uris: [],
  thumbprint: 'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs',
  state: 'pending',
  created_at: '2026-08-01T10:00:00Z',
  decided_at: null,
  extension: null,
}

const NODE: RegisteredClient = {
  ...GATEWAY,
  client_id: 'client-node',
  name: 'Fleet node',
  thumbprint: 'Zr9wq0ExU1t4mN8bB2xYv3cD5fG7hJ9kL1pQ3sT5uW7',
  state: 'approved',
  created_at: '2026-09-01T10:00:00Z',
  decided_at: '2026-09-01T10:05:00Z',
}

const CODEINDEX: RegisteredClient = { ...GATEWAY, client_id: 'client-codeindex', kind: 'service', name: 'CodeIndex' }
const APP: RegisteredClient = { ...NODE, client_id: 'client-app', kind: 'app', name: 'Acme dashboard' }

const LICENSED = (module: string) => ({
  module, state: 'valid', reason: null, licence_id: 'L-1', customer: 'Acme', kind: 'commercial', users: 50,
  expires: '2027-12-01T00:00:00Z', read_only_from: null, days_left: 365, message: null,
})

function serve(clients: RegisteredClient[]) {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(ME)),
    http.get('/v1/portal/clients', () => HttpResponse.json(clients)),
  )
}

function cards(): string[] {
  return within(screen.getByRole('list', { name: 'Platform components' }))
    .getAllByRole('listitem')
    .map((item) => item.getAttribute('aria-label') ?? '')
}

describe('PlatformPage', () => {
  test("lists only the platform's components, waiting first, and says what they are", async () => {
    serve([NODE, CODEINDEX, GATEWAY, APP])

    renderWithProviders(<PlatformPage />)

    await screen.findByRole('list', { name: 'Platform components' })
    expect(cards()).toEqual(['Fleet gateway', 'Fleet node'])
    expect(screen.getByText(/They serve every organisation and are never offered to one/)).toBeInTheDocument()
    expect(screen.getByText('1 component is waiting for approval')).toBeInTheDocument()
    expect(screen.queryByText('CodeIndex')).not.toBeInTheDocument()
    expect(screen.queryByText('Acme dashboard')).not.toBeInTheDocument()
  })

  test('each card shows the thumbprint while waiting, its kind, licence, and opens its Platform page', async () => {
    serve([GATEWAY, NODE])
    server.use(
      http.get('/v1/portal/licence', () =>
        HttpResponse.json({ path: 'x', installed: true, problem: null, licence_id: 'L-1', customer: 'Acme', kind: 'commercial', issued: null, modules: [LICENSED('fleet')] }),
      ),
    )

    renderWithProviders(<PlatformPage />)

    const gateway = await screen.findByRole('listitem', { name: 'Fleet gateway' })
    expect(within(gateway).getByText(GATEWAY.thumbprint).tagName).toBe('CODE')
    expect(within(gateway).getByText('Waiting for approval')).toBeInTheDocument()
    expect(within(gateway).getByText('Platform')).toBeInTheDocument()
    expect(within(gateway).getByText('A platform client ships no extension.')).toBeInTheDocument()
    expect(within(gateway).getByRole('link', { name: 'Fleet gateway' })).toHaveAttribute('href', '/platform/client-gateway')
    expect(await within(gateway).findByText('Licensed')).toBeInTheDocument()
    expect(within(gateway).getByText(/^Expires /)).toBeInTheDocument()

    const node = screen.getByRole('listitem', { name: 'Fleet node' })
    expect(within(node).queryByText(NODE.thumbprint)).not.toBeInTheDocument()
    expect(within(node).getByText(/^Registered /)).toBeInTheDocument()
  })

  test('approves a waiting component once its thumbprint is said to match', async () => {
    serve([GATEWAY])
    let approved: string | null = null
    server.use(
      http.post('/v1/portal/clients/:clientId/approve', ({ params }) => {
        approved = String(params.clientId)
        return HttpResponse.json({ ...GATEWAY, state: 'approved' })
      }),
    )
    const user = userEvent.setup()

    renderWithProviders(<PlatformPage />)
    await user.click(await screen.findByRole('button', { name: 'Approve Fleet gateway' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(GATEWAY.thumbprint)).toBeInTheDocument()
    expect(dialog).toHaveTextContent('No organisation is offered it')
    expect(within(dialog).getByRole('button', { name: 'Approve' })).toBeDisabled()
    await user.click(within(dialog).getByRole('checkbox', { name: "This matches the thumbprint in Fleet gateway's log" }))
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(approved).toBe('client-gateway'))
  })

  test('revokes an approved component only once confirmed', async () => {
    serve([NODE])
    let revoked: string | null = null
    server.use(
      http.post('/v1/portal/clients/:clientId/revoke', ({ params }) => {
        revoked = String(params.clientId)
        return HttpResponse.json({ ...NODE, state: 'revoked' })
      }),
    )
    const user = userEvent.setup()

    renderWithProviders(<PlatformPage />)
    await user.click(await screen.findByRole('button', { name: 'Revoke Fleet node' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('It can no longer get tokens')
    expect(dialog).not.toHaveTextContent("every person's machine removes its extension")
    expect(revoked).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Revoke' }))

    await waitFor(() => expect(revoked).toBe('client-node'))
  })

  test("shows the server's reason when a decision is refused", async () => {
    serve([NODE])
    server.use(http.post('/v1/portal/clients/:clientId/revoke', () => HttpResponse.json({ detail: 'Not today' }, { status: 409 })))
    const user = userEvent.setup()

    renderWithProviders(<PlatformPage />)
    await user.click(await screen.findByRole('button', { name: 'Revoke Fleet node' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Revoke' }))

    expect(await screen.findByText('Not changed')).toBeInTheDocument()
    expect(screen.getByText('Not today')).toBeInTheDocument()
  })

  test('says so when no component has registered, even with extensions installed', async () => {
    serve([CODEINDEX])

    renderWithProviders(<PlatformPage />)

    expect(await screen.findByText('No platform components yet')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Platform components' })).not.toBeInTheDocument()
    expect(screen.queryByText(/waiting for approval/)).not.toBeInTheDocument()
  })

  test('is not for anybody else', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...ME, is_super_admin: false })))

    renderWithProviders(<PlatformPage />)

    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
  })
})
