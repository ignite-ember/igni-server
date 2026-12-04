/**
 * Model connections — one card per connection, its state as a chip and,
 * when it fails, the reason on the card. Test, edit and remove are the
 * card's icons, for a super admin only; the name opens its page.
 */
import { beforeEach, describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import type { NodeStatus } from '../../types'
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

function status(overrides: Record<string, unknown> = {}) {
  return {
    nodes: [node()], total_in_flight: 0, total_capacity: 64, utilization: 0,
    registration_enabled: true,
    heartbeat_interval_seconds: 60,
    ...overrides,
  }
}

function respondWith(payload: object, init?: { status: number }, me: { is_super_admin: boolean } = { is_super_admin: true }) {
  server.use(
    http.get('/v1/portal/inference', () => HttpResponse.json(payload, init)),
    // Changing the fleet is a super admin's (SER-32); most tests here are
    // about the controls, so they sign in as one.
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u-1', email: 'admin@test.com', organizations: [{ id: 'o-1' }], ...me }),
    ),
  )
}


function card(name: string) {
  return screen.findByRole('listitem', { name })
}

describe('The connection cards', () => {
  test('a working connection says Connected, its model, its load and where it came from', async () => {
    respondWith(status({ nodes: [node({ in_flight: 3 })], total_in_flight: 3 }))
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
    respondWith(status({ nodes: [node({ health: { state: 'unreachable', detail: 'No response within 3s', latency_ms: null } })] }))
    renderWithProviders(<InferencePage />)

    const c = await card('gpu-01')
    expect(within(c).getByText('Failed')).toBeInTheDocument()
    expect(within(c).getByText('No response within 3s')).toBeInTheDocument()
    // No latency for a connection that did not answer.
    expect(within(c).queryByText(/ ms$/)).not.toBeInTheDocument()
  })

  test('a failure with no reason from the server still says something plain', async () => {
    respondWith(status({ nodes: [node({ id: 'a', health: { state: 'unreachable', detail: null, latency_ms: null } }), node({ id: 'b', health: { state: 'unknown', detail: null, latency_ms: null } })] }))
    renderWithProviders(<InferencePage />)

    expect(within(await card('a')).getByText('It did not answer.')).toBeInTheDocument()
    expect(within(await card('b')).getByText('igni has not reached it yet.')).toBeInTheDocument()
    expect(within(await card('b')).getByText('Not checked yet')).toBeInTheDocument()
  })

  test('the status is a chip with a coloured dot, never colour alone', async () => {
    respondWith(status({ nodes: [node({ health: { state: 'degraded', detail: 'Slow', latency_ms: 900 } })] }))
    renderWithProviders(<InferencePage />)

    const chip = within(await card('gpu-01')).getByText('Having trouble')
    expect(chip).toHaveAttribute('data-status', 'attention')
    expect(chip.querySelector('.status-chip-dot--attention')).not.toBeNull()
  })

  test('a cloud connection names its provider; a drained one and a queue show as chips', async () => {
    respondWith(
      status({
        nodes: [node({ kind: 'bedrock', drain: { by: 'u', by_email: 'a@x', at: '2026-11-30T10:00:00Z', reason: null }, metrics: { running: 1, waiting: 4, kv_cache_percent: null, prefix_cache_hit_percent: null, preemptions: null } })],
      }),
    )
    renderWithProviders(<InferencePage />)

    const c = await card('gpu-01')
    expect(within(c).getByText('AWS Bedrock (Claude)')).toBeInTheDocument()
    expect(within(c).getByText('Not serving')).toBeInTheDocument()
    expect(within(c).getByText('4 queued')).toBeInTheDocument()
  })

  test('the name opens the connection page', async () => {
    respondWith(status())
    renderWithProviders(<InferencePage />)

    expect(within(await card('gpu-01')).getByRole('link', { name: 'gpu-01' })).toHaveAttribute('href', '/inference/nodes/gpu-01/edit')
  })

  test('a connection added under a name shows the name, and is opened and removed by its id', async () => {
    respondWith(status({ nodes: [node({ id: 'gpu-01-3f9a1c2e', name: 'gpu-01', source: 'pinned' })] }))
    let removed = ''
    server.use(
      http.delete('/v1/portal/inference/nodes/:id', ({ params }) => {
        removed = String(params.id)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(<InferencePage />)
    const user = userEvent.setup()

    const c = await card('gpu-01')
    expect(within(c).getByRole('link', { name: 'gpu-01' })).toHaveAttribute('href', '/inference/nodes/gpu-01-3f9a1c2e/edit')
    expect(c).not.toHaveTextContent('3f9a1c2e')
    await user.click(within(c).getByRole('button', { name: 'Remove gpu-01' }))
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName('Remove gpu-01?')
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove connection' }))
    await waitFor(() => expect(removed).toBe('gpu-01-3f9a1c2e'))
    expect(await screen.findByText('gpu-01 removed')).toBeInTheDocument()
  })

  test('the summary counts connections, busy slots and the ones needing attention', async () => {
    respondWith(
      status({
        nodes: [node(), node({ id: 'gpu-02', health: { state: 'unreachable', detail: 'down', latency_ms: null } })],
        total_in_flight: 5,
        total_capacity: 128,
      }),
    )
    renderWithProviders(<InferencePage />)

    expect(await screen.findByTestId('connections-summary')).toHaveTextContent('2 connections · 5 of 128 request slots busy · 1 needs attention')
  })

  test('a healthy set says nothing about attention', async () => {
    respondWith(status())
    renderWithProviders(<InferencePage />)

    expect(await screen.findByTestId('connections-summary')).toHaveTextContent('1 connection · 0 of 64 request slots busy')
    expect(screen.getByTestId('connections-summary')).not.toHaveTextContent('attention')
  })

  test('no connections says what breaks and what to do', async () => {
    respondWith(status({ nodes: [], total_capacity: 0 }))
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText('No model connections')).toBeInTheDocument()
    expect(screen.getByText(/chat and indexing both fail/)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Model connections' })).not.toBeInTheDocument()
  })

  test('says when self-connecting is switched off, and how to turn it on', async () => {
    respondWith(status({ registration_enabled: false }))
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText(/set node_registration_token/)).toBeInTheDocument()
  })

  test('says when it is on, and how often clusters must check in', async () => {
    respondWith(status({ registration_enabled: true, heartbeat_interval_seconds: 45 }))
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText(/must check in every 45 s/)).toBeInTheDocument()
  })

  test('someone who is not an admin is told why, not shown an error', async () => {
    respondWith({ detail: 'nope' }, { status: 403 })
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText('Admins only')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /add connection/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument()
  })

  test('a status that fails to load says so', async () => {
    respondWith({ detail: 'database down' }, { status: 500 })
    renderWithProviders(<InferencePage />)

    expect(await screen.findByText('Could not load the connections')).toBeInTheDocument()
  })

  test('there is one h1, the nav label', async () => {
    respondWith(status())
    renderWithProviders(<InferencePage />)

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Model connections')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })
})

describe('The card icons', () => {
  test('only a connection added here offers edit and remove', async () => {
    respondWith(status({ nodes: [node({ id: 'mine', source: 'pinned' }), node({ id: 'conf', source: 'static' }), node({ id: 'reg', source: 'registered' })] }))
    renderWithProviders(<InferencePage />)

    const mine = await card('mine')
    expect(within(mine).getByRole('link', { name: 'Edit mine' })).toHaveAttribute('href', '/inference/nodes/mine/edit')
    expect(within(mine).getByRole('button', { name: 'Remove mine' })).toBeInTheDocument()
    for (const id of ['conf', 'reg']) {
      const c = await card(id)
      expect(within(c).queryByRole('link', { name: `Edit ${id}` })).not.toBeInTheDocument()
      expect(within(c).queryByRole('button', { name: `Remove ${id}` })).not.toBeInTheDocument()
      // Every connection can be tested, however it arrived.
      expect(within(c).getByRole('button', { name: `Test ${id}` })).toBeInTheDocument()
    }
  })

  test('Test reads the status afresh and says what it found', async () => {
    let reads = 0
    server.use(
      http.get('/v1/portal/inference', () => {
        reads += 1
        return HttpResponse.json(status({ nodes: [node({ health: reads > 1 ? { state: 'unreachable', detail: 'Connection refused', latency_ms: null } : { state: 'healthy', detail: null, latency_ms: 12 } })] }))
      }),
      http.get('/v1/portal/me', () => HttpResponse.json({ user_id: 'u-1', organizations: [{ id: 'o-1' }], is_super_admin: true })),
    )
    renderWithProviders(<InferencePage />)
    const user = userEvent.setup()

    await user.click(within(await card('gpu-01')).getByRole('button', { name: 'Test gpu-01' }))

    expect(await screen.findByText('gpu-01: failed')).toBeInTheDocument()
    expect(screen.getAllByText('Connection refused').length).toBeGreaterThan(0)
    expect(reads).toBe(2)
  })

  test('a connection that answers the test says how fast', async () => {
    respondWith(status())
    renderWithProviders(<InferencePage />)
    const user = userEvent.setup()

    await user.click(within(await card('gpu-01')).getByRole('button', { name: 'Test gpu-01' }))

    expect(await screen.findByText('gpu-01 answered')).toBeInTheDocument()
    expect(screen.getByText('In 12 ms.')).toBeInTheDocument()
  })

  test('removing asks first, names every organisation and what is running, then removes', async () => {
    respondWith(status({ nodes: [node({ source: 'pinned', in_flight: 3 })] }))
    let removed = ''
    server.use(
      http.delete('/v1/portal/inference/nodes/:id', ({ params }) => {
        removed = String(params.id)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(<InferencePage />)
    const user = userEvent.setup()

    await user.click(within(await card('gpu-01')).getByRole('button', { name: 'Remove gpu-01' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent('Every organisation on this server stops getting answers from it')
    expect(dialog).toHaveTextContent('3 requests already running will finish')
    expect(removed).toBe('')

    await user.click(within(dialog).getByRole('button', { name: 'Remove connection' }))
    await waitFor(() => expect(removed).toBe('gpu-01'))
    expect(await screen.findByText('gpu-01 removed')).toBeInTheDocument()
  })

  test('cancelling leaves the connection alone', async () => {
    respondWith(status({ nodes: [node({ source: 'pinned' })] }))
    let removed = false
    server.use(http.delete('/v1/portal/inference/nodes/:id', () => { removed = true; return new HttpResponse(null, { status: 204 }) }))
    renderWithProviders(<InferencePage />)
    const user = userEvent.setup()

    await user.click(within(await card('gpu-01')).getByRole('button', { name: 'Remove gpu-01' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Nothing is running on it now.')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(removed).toBe(false)
  })

  test('a refused removal says why, inside the dialog', async () => {
    respondWith(status({ nodes: [node({ source: 'pinned' })] }))
    server.use(http.delete('/v1/portal/inference/nodes/:id', () => HttpResponse.json({ detail: 'The database is not answering.' }, { status: 503 })))
    renderWithProviders(<InferencePage />)
    const user = userEvent.setup()

    await user.click(within(await card('gpu-01')).getByRole('button', { name: 'Remove gpu-01' }))
    await user.click(screen.getByRole('button', { name: 'Remove connection' }))

    expect(await within(screen.getByRole('alertdialog')).findByText('The database is not answering.')).toBeInTheDocument()
  })
})

describe('An org admin who is not a super admin', () => {
  test('sees the connections but no way to change or test them', async () => {
    respondWith(status({ nodes: [node({ source: 'pinned' })] }), undefined, { is_super_admin: false })
    renderWithProviders(<InferencePage />)

    const c = await card('gpu-01')
    expect(within(c).queryByRole('button')).not.toBeInTheDocument()
    expect(within(c).queryByRole('link', { name: /Edit/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /add connection/i })).not.toBeInTheDocument()
    expect(await screen.findByText(/Only a super admin can add or change shared connections/)).toBeInTheDocument()
  })
})

describe('Adding a node', () => {
  /**
   * The flow: paste an address, press Check, pick from what the node
   * actually serves. Typing model ids by hand is how you end up with a
   * node that is never selected — a mistyped id does not error, it simply
   * never matches a request — and LoRA adapter names are whatever the
   * operator passed to --lora-modules.
   */
  function discovers(payload: object) {
    server.use(http.post('/v1/portal/inference/nodes/discover', () => HttpResponse.json(payload)))
  }

  // Adding a node is a super admin's (SER-32).
  beforeEach(() => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ organizations: [{ id: 'o-1' }], is_super_admin: true })))
  })

  async function openAndCheck(url = 'http://gpu-rack-01.internal:8000/v1') {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /add connection/i }))
    await user.type(screen.getByPlaceholderText(/gpu-rack-01.internal/i), url)
    await user.click(screen.getByRole('button', { name: /^check$/i }))
    return user
  }

  test('the model list comes from the node, not from typing', async () => {
    respondWith(status())
    discovers({ reachable: true, models: ['base-27b'], detail: null, latency_ms: 9, needs_credentials: false })

    renderWithProviders(<InferencePage />)
    await openAndCheck()

    expect(await screen.findByRole('checkbox', { name: 'base-27b' })).toBeInTheDocument()
  })

  test('LoRA adapters are offered alongside the base model', async () => {
    // One GPU, three selectable ids. They share weights and the KV cache,
    // which is why they are one node rather than three.
    respondWith(status())
    discovers({
      reachable: true,
      models: ['base-27b', 'sql-expert', 'docs-writer'],
      detail: null,
      latency_ms: 9,
      needs_credentials: false,
    })

    renderWithProviders(<InferencePage />)
    await openAndCheck()

    expect(await screen.findByRole('checkbox', { name: 'sql-expert' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'docs-writer' })).toBeInTheDocument()
    expect(screen.getByText(/3 models/i)).toBeInTheDocument()
  })

  test('a name is suggested from the address', async () => {
    respondWith(status())
    discovers({ reachable: true, models: ['base-27b'], detail: null, latency_ms: 9, needs_credentials: false })

    renderWithProviders(<InferencePage />)
    await openAndCheck()

    await screen.findByRole('checkbox', { name: 'base-27b' })
    expect(screen.getByDisplayValue('gpu-rack-01')).toBeInTheDocument()
  })

  test('a token-protected node says so instead of "0 models"', async () => {
    // The likely first result of pasting a vLLM node started with
    // --api-key: it protects /v1, and /v1/models is what we ask for.
    // Before this, the dialog reported "Reachable — 0 models", which
    // reads as a node serving nothing.
    respondWith(status())
    discovers({
      reachable: true,
      models: [],
      detail: 'The node rejected our credentials',
      latency_ms: 6,
      needs_credentials: true,
    })

    renderWithProviders(<InferencePage />)
    await openAndCheck()

    expect(await screen.findByText(/wants a token/i)).toBeInTheDocument()
    expect(screen.queryByText(/0 models/i)).not.toBeInTheDocument()
  })

  test('an unreachable address says so and still allows adding', async () => {
    // A node being brought up should be addable before it answers.
    respondWith(status())
    discovers({ reachable: false, models: [], detail: 'No response within 3s', latency_ms: null, needs_credentials: false })

    renderWithProviders(<InferencePage />)
    await openAndCheck('http://not-up-yet.internal:8000/v1')

    expect(await screen.findByText(/did not answer/i)).toBeInTheDocument()
    expect(screen.getByText(/No response within 3s/)).toBeInTheDocument()
  })

  test('nothing can be added before the address has been checked', async () => {
    // Every field below depends on what the node said.
    respondWith(status())

    renderWithProviders(<InferencePage />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /add connection/i }))

    // Add is never greyed out: pressing it says what is missing and sends nothing.
    let posted = false
    server.use(http.post('/v1/portal/inference/nodes', () => { posted = true; return HttpResponse.json({}) }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^add connection$/i }))
    expect(await screen.findByText('Check the node first, to see which models it serves.')).toBeInTheDocument()
    expect(posted).toBe(false)
  })
})


describe('Each organisation’s own connections, for a super admin', () => {
  test('the shared ones come first, then each organisation’s under its name', async () => {
    respondWith(
      status({
        nodes: [
          node({ id: 'shared-1', scope: 'shared', owner_org_id: null }),
          node({ id: 'b-own', source: 'pinned', scope: 'organization', owner_org_id: 'org-b' }),
          node({ id: 'a-own', source: 'pinned', scope: 'organization', owner_org_id: 'org-a' }),
        ],
      }),
    )
    server.use(
      http.get('/v1/portal/deployment/organizations', () =>
        HttpResponse.json([
          { id: 'org-a', slug: 'a', display_name: 'Acme', domains: [], members: 1 },
          { id: 'org-b', slug: 'b', display_name: 'Beta', domains: [], members: 1 },
        ]),
      ),
    )
    renderWithProviders(<InferencePage />)

    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
        'Shared with every organisation',
        "Acme's own",
        "Beta's own",
      ]),
    )
    expect(within(await card('a-own')).getByText('Acme')).toBeInTheDocument()
    expect(within(await card('a-own')).getByRole('button', { name: 'Test a-own' })).toBeInTheDocument()
    expect(within(await card('shared-1')).queryByText('Acme')).not.toBeInTheDocument()
  })

  test('a connection shared with chosen organisations is in its own group, by how many', async () => {
    respondWith(
      status({
        nodes: [
          node({ id: 'shared-1', scope: 'shared', owner_org_id: null, available_to: 'all', available_org_ids: [] }),
          node({ id: 'narrow-1', scope: 'shared', owner_org_id: null, available_to: 'chosen', available_org_ids: ['org-a', 'org-b'] }),
        ],
      }),
    )
    renderWithProviders(<InferencePage />)

    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
        'Shared with every organisation',
        'Shared with 2 organisations',
      ]),
    )
    expect(within(screen.getByRole('region', { name: 'Shared with 2 organisations' })).getByRole('listitem', { name: 'narrow-1' })).toBeInTheDocument()
  })

  test('a lone connection shared with chosen organisations still says so', async () => {
    respondWith(
      status({
        nodes: [node({ id: 'narrow-1', scope: 'shared', owner_org_id: null, available_to: 'chosen', available_org_ids: ['org-a'] })],
      }),
    )
    renderWithProviders(<InferencePage />)

    await card('narrow-1')
    expect(screen.getByRole('heading', { level: 2, name: 'Shared with 1 organisation' })).toBeInTheDocument()
  })

  test('with no organisation’s own, the list is one group as before', async () => {
    respondWith(status({ nodes: [node({ id: 'shared-1', scope: 'shared', owner_org_id: null })] }))
    renderWithProviders(<InferencePage />)

    await card('shared-1')
    expect(screen.queryByRole('heading', { level: 2, name: /Shared with every organisation/ })).not.toBeInTheDocument()
  })
})
