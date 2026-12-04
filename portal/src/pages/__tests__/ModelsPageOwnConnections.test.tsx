/**
 * Models, for an organisation admin on a server with per-organisation
 * connections: its own first with a "This organisation" chip and test,
 * edit and remove; the shared ones read-only; and Add connection, which
 * offers only the sign-in methods that use the organisation's own
 * credentials.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { chooseOption, optionsOf } from '../../test/chooseOption'
import { AUTH_METHODS } from '../../test/handlers'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import type { NodeStatus } from '../../types'
import { ModelsPage } from '../ModelsPage'

const IDENTITY = new Set(['ambient', 'managed_identity', 'impersonate', 'assume_role'])
/** The current server's table: every method says whether it signs as the server. */
const CURRENT_METHODS = AUTH_METHODS.map((row) => ({
  ...row,
  methods: row.methods.map((m) => ({ ...m, server_identity: IDENTITY.has(m.method) })),
}))

function node(id: string, overrides: Partial<NodeStatus>): NodeStatus {
  return {
    id, base_url: `http://${id}:8000/v1`, kind: 'openai', models: [`${id}-model`], multimodal: false, source: 'pinned',
    in_flight: 0, max_concurrent: 8, utilization: 0, health: { state: 'healthy', detail: null, latency_ms: 10 }, metrics: null,
    last_seen_seconds_ago: null, registered_at: null, drain: null, ...overrides,
  }
}

const NODES = [
  node('a-shared', { scope: 'shared', owner_org_id: null }),
  node('z-own', { scope: 'organization', owner_org_id: 'org-a' }),
]

function serve({ role = 'admin', nodes = NODES, methods = CURRENT_METHODS as unknown[] } = {}) {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u', email: 'a@b.c', full_name: 'A', created_at: null, role, org_id: 'org-a', is_super_admin: false }),
    ),
    http.get('/v1/portal/inference', () =>
      HttpResponse.json({ nodes, total_in_flight: 0, total_capacity: 16, utilization: 0, registration_enabled: false, heartbeat_interval_seconds: 30 }),
    ),
    http.get('/v1/portal/inference/auth-methods', () => HttpResponse.json(methods)),
  )
}

describe('An organisation’s own connections on Models', () => {
  test('its own come first with their chip and controls; shared ones are read-only', async () => {
    serve()
    renderWithProviders(<ModelsPage />)

    const own = await screen.findByRole('listitem', { name: 'z-own' })
    const shared = screen.getByRole('listitem', { name: 'a-shared' })
    expect(within(own).getByText('This organisation')).toBeInTheDocument()
    expect(within(shared).getByText('Shared')).toBeInTheDocument()
    const names = screen.getAllByRole('listitem').map((li) => li.getAttribute('aria-label'))
    expect(names.indexOf('z-own')).toBeLessThan(names.indexOf('a-shared'))
    expect(within(own).getByRole('button', { name: 'Test z-own' })).toBeInTheDocument()
    expect(within(own).getByRole('link', { name: 'Edit z-own' })).toBeInTheDocument()
    expect(within(own).getByRole('button', { name: 'Remove z-own' })).toBeInTheDocument()
    expect(within(shared).queryByRole('button')).not.toBeInTheDocument()
    expect(within(shared).queryByRole('link', { name: /Edit/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add connection' })).toBeInTheDocument()
  })

  test('Test reads the status afresh and says what it found', async () => {
    serve()
    let reads = 0
    server.use(
      http.get('/v1/portal/inference', () => {
        reads += 1
        const health = reads > 1 ? { state: 'unreachable', detail: 'Connection refused', latency_ms: null } : { state: 'healthy', detail: null, latency_ms: 12 }
        return HttpResponse.json({
          nodes: [node('z-own', { scope: 'organization', owner_org_id: 'org-a', health: health as NodeStatus['health'] })],
          total_in_flight: 0, total_capacity: 8, utilization: 0, registration_enabled: false, heartbeat_interval_seconds: 30,
        })
      }),
    )
    renderWithProviders(<ModelsPage />)
    const user = userEvent.setup()

    await user.click(within(await screen.findByRole('listitem', { name: 'z-own' })).getByRole('button', { name: 'Test z-own' }))

    expect(await screen.findByText('z-own: failed')).toBeInTheDocument()
    expect(screen.getAllByText('Connection refused').length).toBeGreaterThan(0)
  })

  test('a connection that answers the test says how fast', async () => {
    serve()
    renderWithProviders(<ModelsPage />)
    const user = userEvent.setup()

    await user.click(within(await screen.findByRole('listitem', { name: 'z-own' })).getByRole('button', { name: 'Test z-own' }))

    expect(await screen.findByText('z-own answered')).toBeInTheDocument()
    expect(screen.getByText('In 10 ms.')).toBeInTheDocument()
  })

  test('removing its own says only this organisation loses it, then removes it', async () => {
    serve()
    let removed = ''
    server.use(http.delete('/v1/portal/inference/nodes/:id', ({ params }) => { removed = String(params.id); return new HttpResponse(null, { status: 204 }) }))
    renderWithProviders(<ModelsPage />)
    const user = userEvent.setup()

    await user.click(within(await screen.findByRole('listitem', { name: 'z-own' })).getByRole('button', { name: 'Remove z-own' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent('Your organisation stops getting answers from it at once.')
    await user.click(within(dialog).getByRole('button', { name: 'Remove connection' }))
    await waitFor(() => expect(removed).toBe('z-own'))
  })

  test('adding one offers no method that signs as the server', async () => {
    serve()
    renderWithProviders(<ModelsPage />)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Add connection' }))
    expect(await screen.findByRole('dialog', { name: 'Add a connection for this organisation' })).toBeInTheDocument()
    await chooseOption(screen.getByRole('combobox', { name: /provider$/i }), /aws bedrock/i)
    const methods = (await optionsOf(screen.getByRole('combobox', { name: /authentication/i }))).map((o) => o.textContent)
    expect(methods.join('|')).not.toMatch(/own identity|assume an iam role/i)
    expect(methods.join('|')).toMatch(/access key/i)
  })

  test('a member gets no Add connection and no controls', async () => {
    serve({ role: 'member' })
    renderWithProviders(<ModelsPage />)

    expect(await screen.findByRole('listitem', { name: 'z-own' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add connection' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Test/ })).not.toBeInTheDocument()
  })

  test('an older server, which reports no scope, keeps the page read-only and calm', async () => {
    serve({ nodes: [node('n1', {})], methods: AUTH_METHODS as unknown[] })
    renderWithProviders(<ModelsPage />)

    const card = await screen.findByRole('listitem', { name: 'n1' })
    expect(within(card).queryByText('Shared')).not.toBeInTheDocument()
    expect(within(card).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add connection' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
