/**
 * Model connections, a super admin's read-only overview: every
 * organisation's connections under its name, with how to manage them (switch
 * to it), and the deployment's own backends that serve every organisation.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { chooseOption } from '../../test/chooseOption'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import type { InferenceOverview, NodeStatus } from '../../types'
import { InferencePage } from '../InferencePage'

function node(overrides: Partial<NodeStatus> = {}): NodeStatus {
  return {
    id: 'gpu-01',
    base_url: 'http://gpu-01.internal:8000/v1',
    kind: 'openai',
    models: ['igni-1.0-27b'],
    multimodal: false,
    source: 'static',
    in_flight: 0,
    max_concurrent: 64,
    utilization: 0,
    last_seen_seconds_ago: null,
    registered_at: null,
    health: { state: 'healthy', detail: null, latency_ms: 12 },
    metrics: null,
    drain: null,
    ...overrides,
  }
}

function own(id: string, orgId: string, overrides: Partial<NodeStatus> = {}): NodeStatus {
  return node({ id, source: 'pinned', scope: 'organization', owner_org_id: orgId, ...overrides })
}

function overview(overrides: Partial<InferenceOverview> = {}): InferenceOverview {
  return { organisations: [], deployment: [node()], ...overrides }
}

function respondWith(payload: object, init?: { status: number }, registration = { registration_enabled: true, heartbeat_interval_seconds: 60 }) {
  server.use(
    http.get('/v1/portal/inference/overview', () => HttpResponse.json(payload, init)),
    http.get('/v1/portal/inference', () =>
      HttpResponse.json({ nodes: [], total_in_flight: 0, total_capacity: 0, utilization: 0, ...registration }),
    ),
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u-1', email: 'admin@test.com', organizations: [{ id: 'o-1' }], is_super_admin: true }),
    ),
  )
}

function card(name: string) {
  return screen.findByRole('listitem', { name })
}

describe('The connection cards', () => {
  test('a working connection says Connected, its model, its load and where it came from', async () => {
    respondWith(overview({ deployment: [node({ in_flight: 3 })] }))
    renderWithProviders(<InferencePage />)

    const c = await card('gpu-01')
    expect(within(c).getByText('Connected')).toBeInTheDocument()
    expect(within(c).getByText('igni-1.0-27b')).toBeInTheDocument()
    expect(within(c).getByText('3 of 64 busy')).toBeInTheDocument()
    expect(within(c).getByText('12 ms')).toBeInTheDocument()
    expect(within(c).getByText('From server config')).toBeInTheDocument()
    expect(within(c).getByText('Own server')).toBeInTheDocument()
    expect(within(c).queryByText(/did not answer/)).not.toBeInTheDocument()
  })

  test('a failing connection says Failed and why, on the card', async () => {
    respondWith(overview({ deployment: [node({ health: { state: 'unreachable', detail: 'No response within 3s', latency_ms: null } })] }))
    renderWithProviders(<InferencePage />)

    const c = await card('gpu-01')
    expect(within(c).getByText('Failed')).toBeInTheDocument()
    expect(within(c).getByText('No response within 3s')).toBeInTheDocument()
    // No latency for a connection that did not answer.
    expect(within(c).queryByText(/ ms$/)).not.toBeInTheDocument()
  })

  test('a failure with no reason from the server still says something plain', async () => {
    respondWith(overview({ deployment: [node({ id: 'a', health: { state: 'unreachable', detail: null, latency_ms: null } }), node({ id: 'b', health: { state: 'unknown', detail: null, latency_ms: null } })] }))
    renderWithProviders(<InferencePage />)

    expect(within(await card('a')).getByText('It did not answer.')).toBeInTheDocument()
    expect(within(await card('b')).getByText('igni has not reached it yet.')).toBeInTheDocument()
    expect(within(await card('b')).getByText('Not checked yet')).toBeInTheDocument()
  })

  test('the status is a chip with a coloured dot, never colour alone', async () => {
    respondWith(overview({ deployment: [node({ health: { state: 'degraded', detail: 'Slow', latency_ms: 900 } })] }))
    renderWithProviders(<InferencePage />)

    const chip = within(await card('gpu-01')).getByText('Having trouble')
    expect(chip).toHaveAttribute('data-status', 'attention')
    expect(chip.querySelector('.status-chip-dot--attention')).not.toBeNull()
  })

  test('a cloud connection names its provider; a drained one and a queue show as chips', async () => {
    respondWith(overview({ deployment: [node({ kind: 'bedrock', drain: { by: 'u', by_email: 'a@x', at: '2026-11-30T10:00:00Z', reason: null }, metrics: { running: 1, waiting: 4, kv_cache_percent: null, prefix_cache_hit_percent: null, preemptions: null } })] }))
    renderWithProviders(<InferencePage />)

    const c = await card('gpu-01')
    expect(within(c).getByText('AWS Bedrock (Claude)')).toBeInTheDocument()
    expect(within(c).getByText('Not serving')).toBeInTheDocument()
    expect(within(c).getByText('4 queued')).toBeInTheDocument()
  })

  test("a deployment backend's name opens its page; an organisation's opens that organisation's view of it", async () => {
    respondWith(overview({ organisations: [{ org_id: 'org-a', name: 'Acme', connections: [own('acme-gpu', 'org-a')] }] }))
    renderWithProviders(<InferencePage />)

    expect(within(await card('gpu-01')).getByRole('link', { name: 'gpu-01' })).toHaveAttribute('href', '/inference/nodes/gpu-01/edit')
    expect(within(await card('acme-gpu')).getByRole('link', { name: 'acme-gpu' })).toHaveAttribute(
      'href',
      '/inference/nodes/acme-gpu/edit?org=org-a',
    )
  })

  test('a super admin adds a connection to one organisation, named in what is sent', async () => {
    respondWith(overview({ organisations: [{ org_id: 'org-b', name: 'Beta', connections: [] }] }))
    const sent: Record<string, unknown>[] = []
    server.use(
      http.post('/v1/portal/inference/nodes', async ({ request }) => {
        sent.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json({}, { status: 201 })
      }),
    )
    renderWithProviders(<InferencePage />)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Add a connection to Beta' }))
    await chooseOption(screen.getByRole('combobox', { name: /provider$/i }), /^anthropic/i)
    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude-opus-5-5')
    await user.type(screen.getByLabelText(/api key/i), 'sk-ant')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'beta-claude')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^add connection$/i }))

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ node_id: 'beta-claude', org_id: 'org-b' })
  })

  test('no card here tests, edits or removes', async () => {
    respondWith(overview({ organisations: [{ org_id: 'org-a', name: 'Acme', connections: [own('acme-gpu', 'org-a')] }] }))
    renderWithProviders(<InferencePage />)

    for (const id of ['gpu-01', 'acme-gpu']) expect(within(await card(id)).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /add connection/i })).not.toBeInTheDocument()
  })

  test('the summary counts every connection, busy slots and the ones needing attention', async () => {
    respondWith(
      overview({
        deployment: [node({ in_flight: 2 })],
        organisations: [
          { org_id: 'org-a', name: 'Acme', connections: [own('a', 'org-a', { in_flight: 3, health: { state: 'unreachable', detail: 'down', latency_ms: null } })] },
        ],
      }),
    )
    renderWithProviders(<InferencePage />)

    expect(await screen.findByTestId('connections-summary')).toHaveTextContent('2 connections · 5 of 128 request slots busy · 1 needs attention')
  })

  test('a healthy set says nothing about attention', async () => {
    respondWith(overview())
    renderWithProviders(<InferencePage />)

    expect(await screen.findByTestId('connections-summary')).toHaveTextContent('1 connection · 0 of 64 request slots busy')
    expect(screen.getByTestId('connections-summary')).not.toHaveTextContent('attention')
  })

  test('no connections says what breaks and what to do', async () => {
    respondWith(overview({ deployment: [] }))
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText('No model connections')).toBeInTheDocument()
    expect(screen.getByText(/chat and indexing both fail/)).toBeInTheDocument()
  })

  test('says when self-connecting is switched off, and how to turn it on', async () => {
    respondWith(overview(), undefined, { registration_enabled: false, heartbeat_interval_seconds: 60 })
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText(/set node_registration_token/)).toBeInTheDocument()
  })

  test('says when it is on, and how often clusters must check in', async () => {
    respondWith(overview(), undefined, { registration_enabled: true, heartbeat_interval_seconds: 45 })
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText(/must check in every 45 s/)).toBeInTheDocument()
  })

  test('someone who is not a super admin is told why, not shown an error', async () => {
    respondWith({ detail: 'nope' }, { status: 403 })
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument()
  })

  test('an overview that fails to load says so', async () => {
    respondWith({ detail: 'database down' }, { status: 500 })
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText('Could not load the connections')).toBeInTheDocument()
  })

  test('there is one h1, the nav label', async () => {
    respondWith(overview())
    renderWithProviders(<InferencePage />)

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Model connections')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })
})

describe('Grouped by organisation', () => {
  test("the deployment's own come first, then each organisation by name, each saying how to manage it", async () => {
    respondWith(
      overview({
        organisations: [
          { org_id: 'org-b', name: 'Beta', connections: [own('b-gpu', 'org-b')] },
          { org_id: 'org-a', name: 'Acme', connections: [own('a-gpu', 'org-a')] },
          { org_id: 'org-c', name: 'Empty', connections: [] },
        ],
      }),
    )
    renderWithProviders(<InferencePage />)

    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Every organisation’s', 'Acme', 'Beta', 'Empty']),
    )
    const acme = screen.getByRole('region', { name: 'Acme' })
    expect(within(acme).getByText("Acme's own connections. Open one to manage it for Acme.")).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Empty' })).getByText('Empty has no connections of its own.')).toBeInTheDocument()
    expect(within(acme).getByRole('listitem', { name: 'a-gpu' })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Every organisation’s' })).getByRole('listitem', { name: 'gpu-01' })).toBeInTheDocument()
  })

  test('with no deployment backends, only the organisations are shown', async () => {
    respondWith(overview({ deployment: [], organisations: [{ org_id: 'org-a', name: 'Acme', connections: [own('a-gpu', 'org-a')] }] }))
    renderWithProviders(<InferencePage />)

    await card('a-gpu')
    expect(screen.queryByRole('heading', { level: 2, name: 'Every organisation’s' })).not.toBeInTheDocument()
  })
})
