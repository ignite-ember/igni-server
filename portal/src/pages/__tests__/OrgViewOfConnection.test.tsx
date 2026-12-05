/**
 * A super admin's view of another organisation's connection: `?org=` on the
 * connection's pages. Every call names that organisation (`?org_id=`), every
 * link keeps it, and the way back is every organisation's Models & limits.
 * Anyone else is in their own organisation, whatever the address says.
 */
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, test } from 'vitest'

import type { PinnedNode } from '../../types'
import { EditNodePage } from '../EditNodePage'
import { ModelSettingsPage } from '../ModelSettingsPage'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'

const STORED: PinnedNode = {
  node_id: 'gpu-01',
  name: 'GPU one',
  base_url: 'http://gpu-01.internal:8000/v1',
  models: ['igni-1.0-27b', 'legal-review'],
  discovered_models: ['igni-1.0-27b', 'legal-review'],
  max_concurrent: 8,
  multimodal: false,
  max_output_tokens: null,
  model_settings: [],
  enabled: true,
  has_api_key: true,
  kind: 'openai',
  region: null,
  project: null,
  model_ids: {},
  auth: 'api_key',
  auth_settings: {},
  has_credential: false,
  scope: 'organization',
  owner_org_id: 'org-b',
}

interface Call {
  method: string
  path: string
  orgId: string | null
}

/** Every connection call, with the organisation it named. */
function serve(): Call[] {
  const calls: Call[] = []
  const record = (request: Request) => {
    const url = new URL(request.url)
    calls.push({ method: request.method, path: url.pathname, orgId: url.searchParams.get('org_id') })
  }
  server.use(
    http.get('/v1/portal/inference', ({ request }) => {
      record(request)
      return HttpResponse.json({
        nodes: [
          {
            id: 'gpu-01', base_url: STORED.base_url, kind: 'openai', models: STORED.models, multimodal: false, source: 'pinned',
            in_flight: 0, max_concurrent: 8, utilization: 0, health: { state: 'healthy', detail: null, latency_ms: 5 }, metrics: null,
            last_seen_seconds_ago: null, registered_at: null, drain: null, scope: 'organization', owner_org_id: 'org-b',
          },
        ],
        total_in_flight: 0, total_capacity: 8, utilization: 0, registration_enabled: false, heartbeat_interval_seconds: 60,
      })
    }),
    http.get('/v1/portal/inference/nodes/gpu-01', ({ request }) => {
      record(request)
      return HttpResponse.json(STORED)
    }),
    http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
      record(request)
      return HttpResponse.json({ ...STORED, ...((await request.json()) as object) })
    }),
    http.post('/v1/portal/inference/nodes/gpu-01/drain', ({ request }) => {
      record(request)
      return HttpResponse.json({})
    }),
    http.get('/v1/portal/inference/overview', () =>
      HttpResponse.json({ deployment: [], organisations: [{ org_id: 'org-b', name: 'Beta', connections: [] }] }),
    ),
  )
  return calls
}

function signedInAs(me: Record<string, unknown>) {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u', role: 'admin', org_id: 'org-a', org_display_name: 'Acme', organizations: [{ id: 'org-a' }], ...me }),
    ),
  )
}

function renderAt(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/inference/nodes/:nodeId/edit" element={<EditNodePage />} />
      <Route path="/inference/nodes/:nodeId/models/:model" element={<ModelSettingsPage />} />
    </Routes>,
    { route },
  )
}

describe("A super admin on another organisation's connection", () => {
  beforeEach(() => signedInAs({ is_super_admin: true, role: undefined, org_id: null }))

  test('it is read for that organisation, named, and leads back to every organisation', async () => {
    const calls = serve()
    renderAt('/inference/nodes/gpu-01/edit?org=org-b')

    expect(await screen.findByText(/ · In Beta$/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All models & limits' })).toHaveAttribute('href', '/inference')
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET').map((c) => c.orgId)).toEqual(['org-b', 'org-b']))
  })

  test("each model's card keeps the organisation, and switching one names it", async () => {
    const calls = serve()
    renderAt('/inference/nodes/gpu-01/edit?org=org-b')
    const user = userEvent.setup()

    expect(await screen.findByRole('link', { name: 'legal-review' })).toHaveAttribute(
      'href',
      '/inference/nodes/gpu-01/models/legal-review?org=org-b',
    )
    await user.click(screen.getByRole('switch', { name: 'legal-review enabled' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toEqual({ method: 'PATCH', path: '/v1/portal/inference/nodes/gpu-01', orgId: 'org-b' }))
  })

  test('the Connection tab keeps the organisation: its defaults and its serving switch name it', async () => {
    const calls = serve()
    renderAt('/inference/nodes/gpu-01/edit?org=org-b')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Connection' }))
    const defaults = await screen.findByRole('region', { name: 'Defaults for its models' })
    await user.click(within(defaults).getByRole('switch', { name: 'Accepts images' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.orgId)).toEqual(['org-b']))

    await user.click(await screen.findByRole('switch', { name: 'Stop serving gpu-01' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Stop serving' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.orgId).toBe('org-b'))
  })

  test("a model's page keeps the organisation in its crumbs and in what it saves", async () => {
    const calls = serve()
    renderAt('/inference/nodes/gpu-01/models/legal-review?org=org-b')
    const user = userEvent.setup()

    expect(await screen.findByRole('link', { name: 'GPU one' })).toHaveAttribute('href', '/inference/nodes/gpu-01/edit?org=org-b')
    expect(screen.getByRole('link', { name: 'All models & limits' })).toHaveAttribute('href', '/inference')
    await user.click(await screen.findByRole('switch', { name: 'Accepts images' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.orgId).toBe('org-b'))
  })
})

describe('Anyone else', () => {
  beforeEach(() => signedInAs({ is_super_admin: false }))

  test('is in their own organisation whatever the address says', async () => {
    const calls = serve()
    renderAt('/inference/nodes/gpu-01/edit?org=org-b')

    expect(await screen.findByRole('link', { name: 'Models & limits' })).toHaveAttribute('href', '/models')
    await waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(2))
    expect(calls.every((c) => c.orgId === null)).toBe(true)
  })
})
