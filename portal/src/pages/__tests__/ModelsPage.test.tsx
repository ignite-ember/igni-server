import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen } from '@testing-library/react'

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

const healthy = {
  nodes: [{ id: 'n1', models: ['igni-1'], health: { state: 'healthy', detail: null, latency_ms: 20 } }],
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
        HttpResponse.json({ ...healthy, nodes: [{ id: 'n1', models: ['igni-1'], health: { state: 'unhealthy', detail: 'No response within 3s', latency_ms: null } }] }),
      ),
    )
    renderWithProviders(<ModelsPage />)
    expect(await screen.findByText('Not responding')).toBeInTheDocument()
    expect(screen.getByText('No response within 3s')).toBeInTheDocument()
  })
})
