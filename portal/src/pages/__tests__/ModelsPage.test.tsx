import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'

import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { ModelsPage } from '../ModelsPage'

function me(isSuperAdmin: boolean) {
  return {
    user_id: 'u1',
    email: 'a@b.c',
    full_name: 'A',
    created_at: '2026-01-01T00:00:00Z',
    role: 'admin',
    is_super_admin: isSuperAdmin,
    org_id: 'o1',
    organizations: [{ id: 'o1', slug: 'o', display_name: 'O', role: 'admin' }],
  }
}

function node(health: object) {
  return {
    id: 'n1', base_url: 'http://n1:8000/v1', kind: 'openai', models: ['igni-1'], multimodal: false, source: 'static',
    in_flight: 0, max_concurrent: 8, utilization: 0, health, metrics: null, last_seen_seconds_ago: null,
    registered_at: null, drain: null,
  }
}

const healthy = {
  nodes: [node({ state: 'healthy', detail: null, latency_ms: 20 })],
  total_in_flight: 0,
  total_capacity: 8,
  utilization: 0,
  registration_enabled: false,
  heartbeat_interval_seconds: 30,
}

describe('Models', () => {
  test('shows whether the AI works, read-only, with one h1', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(me(false))),
      http.get('/v1/portal/inference', () => HttpResponse.json(healthy)),
    )
    renderWithProviders(<ModelsPage />)
    expect(await screen.findByText('Working')).toBeInTheDocument()
    expect(screen.getByText('Model: igni-1')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.queryByRole('link', { name: 'Manage connections' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    // Each connection is a read-only card with its own chip.
    const card = screen.getByRole('listitem', { name: 'n1' })
    expect(card).toHaveTextContent('Connected')
    expect(screen.queryByRole('button', { name: /Test n1/ })).not.toBeInTheDocument()
  })

  test('a super admin also gets the way to manage connections', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(me(true))),
      http.get('/v1/portal/inference', () => HttpResponse.json(healthy)),
    )
    renderWithProviders(<ModelsPage />)
    expect(await screen.findByRole('link', { name: 'Manage connections' })).toHaveAttribute('href', '/inference')
  })

  test('someone the server will not tell says so plainly instead of an error', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(me(false))),
      http.get('/v1/portal/inference', () => HttpResponse.json({ detail: 'Admins only' }, { status: 403 })),
    )
    renderWithProviders(<ModelsPage />)
    expect(await screen.findByText(/Only admins can see whether the model is answering/)).toBeInTheDocument()
  })

  test('a failing connection shows its cause', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(me(false))),
      http.get('/v1/portal/inference', () =>
        HttpResponse.json({ ...healthy, nodes: [node({ state: 'unreachable', detail: 'No response within 3s', latency_ms: null })] }),
      ),
    )
    renderWithProviders(<ModelsPage />)
    expect(await screen.findByText('Not responding')).toBeInTheDocument()
    // The summary and the failing card both say why.
    expect(screen.getAllByText('No response within 3s')).toHaveLength(2)
    expect(screen.getByRole('listitem', { name: 'n1' })).toHaveTextContent('Failed')
  })

  test('an organisation with budgets sees each one used at a glance, read-only, opening its model to change it', async () => {
    const pinned = { ...node({ state: 'healthy', detail: null, latency_ms: 20 }), id: 'own-1', source: 'pinned', models: ['igni-1', 'legal'] }
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(me(false))),
      http.get('/v1/portal/inference', () => HttpResponse.json({ ...healthy, nodes: [...healthy.nodes, pinned] })),
      http.get('/v1/portal/orgs/o1/model-budgets', () =>
        HttpResponse.json({
          org_id: 'o1',
          budgets: [
            {
              model: 'igni-1',
              period: 'month',
              max_tokens: 100000,
              max_requests: null,
              used_tokens: 75000,
              used_requests: 12,
              resets_at: '2027-01-01T00:00:00Z',
            },
            {
              model: 'legal',
              period: 'day',
              max_tokens: null,
              max_requests: 50,
              used_tokens: 900,
              used_requests: 50,
              resets_at: '2026-12-05T00:00:00Z',
            },
            {
              model: 'gone',
              period: 'day',
              max_tokens: 10,
              max_requests: null,
              used_tokens: 0,
              used_requests: 0,
              resets_at: '2026-12-05T00:00:00Z',
            },
          ],
          updated_by: 'root@example.com',
          updated_at: '2026-12-01T00:00:00Z',
        }),
      ),
    )
    renderWithProviders(<ModelsPage />)

    const section = await screen.findByRole('region', { name: 'Usage budgets' })
    const monthly = within(section).getByRole('progressbar', { name: 'igni-1, per month: 75,000 of 100,000 tokens' })
    expect(monthly).toHaveAttribute('aria-valuenow', '75')
    expect(within(section).getByText('Resets on 1 January (UTC).')).toBeInTheDocument()
    expect(within(section).getByRole('progressbar', { name: 'legal, per day: 50 of 50 requests' })).toHaveAttribute('aria-valuenow', '100')
    expect(within(section).getByText('Spent: refused until midnight UTC.')).toBeInTheDocument()
    // Each opens its model on a connection added in the portal, where it is set; nothing is edited here.
    expect(within(section).getByRole('link', { name: 'igni-1' })).toHaveAttribute('href', '/inference/nodes/own-1/models/igni-1')
    expect(within(section).getByRole('link', { name: 'legal' })).toHaveAttribute('href', '/inference/nodes/own-1/models/legal')
    expect(within(section).getByText('No connection serves it now.')).toBeInTheDocument()
    expect(within(section).queryByRole('link', { name: 'gone' })).toBeNull()
    expect(within(section).queryByRole('spinbutton')).toBeNull()
    expect(within(section).queryByRole('button')).toBeNull()
  })

  test('an organisation without a budget shows no budget section', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(me(false))),
      http.get('/v1/portal/inference', () => HttpResponse.json(healthy)),
    )
    renderWithProviders(<ModelsPage />)

    expect(await screen.findByText('Working')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Usage budgets' })).toBeNull()
  })
})
