/**
 * The connection page's Models tab, and the defaults its models take.
 *
 * Every model found on the connection — those it serves and those its
 * server listed beside them — is a card, filtered Enabled / Disabled, with
 * its switch on the card and its values as chips. Switching one sends the
 * models and their settings with only that model changed. An own server is
 * asked again on request, and once on its own when it never was.
 */
import { delay, http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, test } from 'vitest'

import type { ModelSettings, NodeProbeResult, PinnedNode, PinnedNodeUpdate } from '../../types'
import { EditNodePage } from '../EditNodePage'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'

const NULLS = { enabled: null, multimodal: null, max_output_tokens: null, max_concurrent: null, prompt_cache_ttl: null }
const OWN_LIMITS: ModelSettings = { ...NULLS, model: 'igni-1.0-27b', multimodal: false, max_output_tokens: 32000, max_concurrent: 4 }
const OFF: ModelSettings = { ...NULLS, model: 'legal-review', enabled: false }

const STORED: PinnedNode = {
  node_id: 'gpu-01',
  name: 'GPU one',
  base_url: 'http://gpu-01.internal:8000/v1',
  models: ['igni-1.0-27b', 'legal-review', 'org/model:v2'],
  discovered_models: ['igni-1.0-27b', 'legal-review', 'org/model:v2', 'found-later'],
  max_concurrent: 64,
  multimodal: true,
  max_output_tokens: 64000,
  model_settings: [OWN_LIMITS, OFF],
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
  owner_org_id: 'org-a',
}

function renderPage(query = '') {
  return renderWithProviders(
    <Routes>
      <Route path="/inference/nodes/:nodeId/edit" element={<EditNodePage />} />
    </Routes>,
    { route: `/inference/nodes/gpu-01/edit${query}` },
  )
}

function serveStored(overrides: Partial<PinnedNode> = {}) {
  let stored = { ...STORED, ...overrides }
  server.use(http.get('/v1/portal/inference/nodes/gpu-01', () => HttpResponse.json(stored)))
  return (next: Partial<PinnedNode>) => {
    stored = { ...stored, ...next }
  }
}

/** Every PATCH; each answers with the connection carrying what was sent. */
function capturePatch(wait = 0): PinnedNodeUpdate[] {
  const sent: PinnedNodeUpdate[] = []
  server.use(
    http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
      const body = (await request.json()) as PinnedNodeUpdate
      sent.push(body)
      if (wait) await delay(wait)
      return HttpResponse.json({ ...STORED, ...body })
    }),
  )
  return sent
}

function signedInAs(me: Record<string, unknown>) {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u', role: 'admin', org_id: 'org-a', org_display_name: 'Acme', organizations: [{ id: 'org-a' }], ...me }),
    ),
  )
}

const chipsOf = (card: HTMLElement) => Array.from(card.querySelectorAll('.hero-chip')).map((chip) => chip.textContent ?? '')

describe('The Models tab', () => {
  beforeEach(() => signedInAs({ is_super_admin: false }))

  test('it is the default tab, under Models & limits, naming the organisation', async () => {
    serveStored()
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'GPU one' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Models & limits' })).toHaveAttribute('href', '/models')
    expect(await screen.findByText(/ · In Acme$/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Models' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('every model found is counted Enabled or Disabled: those served and on, then the rest', async () => {
    serveStored()
    renderPage()
    const user = userEvent.setup()

    expect(await screen.findByRole('button', { name: 'Enabled (2)' })).toHaveAttribute('aria-pressed', 'true')
    const cards = within(screen.getByRole('list', { name: 'Models' })).getAllByRole('listitem')
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual(['igni-1.0-27b', 'org/model:v2'])

    await user.click(screen.getByRole('button', { name: 'Disabled (2)' }))
    const off = within(screen.getByRole('list', { name: 'Models' })).getAllByRole('listitem')
    expect(off.map((c) => c.getAttribute('aria-label'))).toEqual(['legal-review', 'found-later'])
  })

  test("each card's max output says where it came from", async () => {
    serveStored({
      max_output_tokens: null,
      detected_limits: [{ model: 'org/model:v2', max_output_tokens: 131072, context_length: 200000 }],
    })
    renderPage()

    expect(chipsOf(await screen.findByRole('listitem', { name: 'igni-1.0-27b' }))).toContain('max output 32k · set here')
    expect(chipsOf(screen.getByRole('listitem', { name: 'org/model:v2' }))).toContain('max output 131.1k · detected')
  })

  test("a card with nothing set or reported says the provider's default applies", async () => {
    serveStored({ max_output_tokens: null, detected_limits: [{ model: 'org/model:v2', max_output_tokens: null, context_length: 8192 }] })
    renderPage()

    expect(chipsOf(await screen.findByRole('listitem', { name: 'org/model:v2' }))).toContain("max output · provider default")
  })

  test('each card says its values, "(default)" where it takes the connection\'s', async () => {
    serveStored()
    renderPage()

    expect(chipsOf(await screen.findByRole('listitem', { name: 'igni-1.0-27b' }))).toEqual([
      'Enabled',
      'No images',
      'max output 32k · set here',
      'Requests at a time: 4',
    ])
    expect(chipsOf(screen.getByRole('listitem', { name: 'org/model:v2' }))).toEqual([
      'Enabled',
      'Accepts images',
      'max output 64k · connection default',
      'Requests at a time: 64 (default)',
    ])
  })

  test("a model with a usage budget says on its card how much of it is used, or until when it is spent", async () => {
    serveStored()
    const reads: string[] = []
    const budget = { max_tokens: null, used_tokens: 0, updated_by: null, updated_at: '2026-12-01T00:00:00Z' }
    server.use(
      http.get('/v1/portal/orgs/:orgId/model-budgets', ({ params }) => {
        reads.push(String(params.orgId))
        return HttpResponse.json({
          org_id: params.orgId,
          budgets: [
            // The day's is the tighter of the two, so the card says it.
            { ...budget, model: 'igni-1.0-27b', period: 'day', max_requests: 100, used_requests: 62, resets_at: '2026-12-05T00:00:00Z' },
            { ...budget, model: 'igni-1.0-27b', period: 'month', max_requests: 5000, used_requests: 700, resets_at: '2027-01-01T00:00:00Z' },
            { ...budget, model: 'org/model:v2', period: 'month', max_requests: 10, used_requests: 10, resets_at: '2027-01-01T00:00:00Z' },
          ],
          updated_by: null,
          updated_at: null,
        })
      }),
    )
    renderPage()

    await waitFor(() => expect(chipsOf(screen.getByRole('listitem', { name: 'igni-1.0-27b' }))).toContain("62% of today's budget"))
    expect(chipsOf(screen.getByRole('listitem', { name: 'org/model:v2' })).at(-1)).toBe('Budget spent until 1 Jan')
    expect(reads.every((org) => org === 'org-a')).toBe(true)
  })

  test('a model without a budget carries no budget chip', async () => {
    serveStored()
    renderPage()

    const card = await screen.findByRole('listitem', { name: 'org/model:v2' })
    await waitFor(() => expect(chipsOf(card)).toHaveLength(4))
    expect(chipsOf(card).join(' ')).not.toMatch(/budget/i)
  })

  test("a card opens the model's page, its id kept whole even with ':' and '/'", async () => {
    serveStored()
    renderPage()

    expect(await screen.findByRole('link', { name: 'org/model:v2' })).toHaveAttribute('href', '/inference/nodes/gpu-01/models/org%2Fmodel%3Av2')
  })

  test("switching a model off keeps its settings and every other model's", async () => {
    serveStored()
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: 'igni-1.0-27b enabled' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      models: STORED.models,
      model_settings: [{ ...OWN_LIMITS, enabled: false }, OFF],
    })
  })

  test('switching a found model on adds it to the models served; a switched-off one is cleared', async () => {
    serveStored()
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Disabled (2)' }))
    await user.click(screen.getByRole('switch', { name: 'found-later enabled' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ models: [...STORED.models, 'found-later'], model_settings: [OWN_LIMITS, OFF] })

    await user.click(screen.getByRole('switch', { name: 'legal-review enabled' }))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual({ models: [...STORED.models, 'found-later'], model_settings: [OWN_LIMITS] })
  })

  test('two models switched in a row, before the first is answered, each keep the other', async () => {
    serveStored()
    const sent = capturePatch(80)
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: 'igni-1.0-27b enabled' }))
    await user.click(screen.getByRole('switch', { name: 'org/model:v2 enabled' }))

    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1].model_settings).toEqual([
      { ...OWN_LIMITS, enabled: false },
      OFF,
      { ...NULLS, model: 'org/model:v2', enabled: false },
    ])
  })

  test("the server's answer is what the page then shows", async () => {
    serveStored()
    server.use(
      http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
        const body = (await request.json()) as PinnedNodeUpdate
        // The server answers with what it stored, which may say more than was sent.
        return HttpResponse.json({ ...STORED, ...body, discovered_models: [...(STORED.discovered_models ?? []), 'brand-new'] })
      }),
    )
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: 'igni-1.0-27b enabled' }))
    expect(await screen.findByRole('button', { name: 'Disabled (4)' })).toBeInTheDocument()
  })

  test('a refused switch says why', async () => {
    serveStored()
    server.use(http.patch('/v1/portal/inference/nodes/gpu-01', () => HttpResponse.json({ detail: 'Not today.' }, { status: 422 })))
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: 'igni-1.0-27b enabled' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not today.')
  })

  test('with nothing switched on it says so, and what to do', async () => {
    serveStored({ model_settings: STORED.models.map((model) => ({ ...NULLS, model, enabled: false })) })
    renderPage()

    expect(await screen.findByText('No models are switched on here')).toBeInTheDocument()
    expect(screen.getByText(/Switch some on under Disabled/)).toBeInTheDocument()
  })

  test('Refresh models asks the server again and says what it found', async () => {
    const update = serveStored()
    let asked = 0
    server.use(
      http.post('/v1/portal/inference/nodes/gpu-01/discover', () => {
        asked += 1
        update({ discovered_models: [...STORED.models, 'found-later', 'brand-new'] })
        return HttpResponse.json({ reachable: true, models: [...STORED.models, 'brand-new'], detail: null, latency_ms: 5, needs_credentials: false } satisfies NodeProbeResult)
      }),
    )
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Refresh models' }))
    expect(await screen.findByText('Found 4 models.')).toBeInTheDocument()
    expect(asked).toBe(1)
    expect(await screen.findByRole('button', { name: 'Disabled (3)' })).toBeInTheDocument()
  })

  test.each([
    [{ reachable: false, models: [], detail: 'No response within 3s', latency_ms: null, needs_credentials: false }, 'Nothing answered'],
    [{ reachable: true, models: [], detail: null, latency_ms: 4, needs_credentials: true }, 'The credentials were refused'],
  ])('a refresh that gets no list says why and keeps what was found', async (probe, said) => {
    serveStored()
    server.use(http.post('/v1/portal/inference/nodes/gpu-01/discover', () => HttpResponse.json(probe)))
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Refresh models' }))
    expect(await screen.findByText(said)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enabled (2)' })).toBeInTheDocument()
  })

  test('an own server never asked is asked once on open', async () => {
    serveStored({ discovered_models: null })
    let asked = 0
    server.use(
      http.post('/v1/portal/inference/nodes/gpu-01/discover', () => {
        asked += 1
        return HttpResponse.json({ reachable: true, models: ['x'], detail: null, latency_ms: 5, needs_credentials: false })
      }),
    )
    renderPage()

    expect(await screen.findByText('Found 1 model.')).toBeInTheDocument()
    expect(asked).toBe(1)
  })

  test.each(['anthropic', 'bedrock'] as const)('a %s connection lists its models, so it is asked again too', async (kind) => {
    serveStored({ kind, discovered_models: null })
    let asked = 0
    server.use(
      http.post('/v1/portal/inference/nodes/gpu-01/discover', () => {
        asked += 1
        return HttpResponse.json({ reachable: true, models: ['x'], detail: null, latency_ms: 5, needs_credentials: false })
      }),
    )
    renderPage()

    expect(await screen.findByRole('button', { name: 'Refresh models' })).toBeInTheDocument()
    await waitFor(() => expect(asked).toBe(1))
  })

  test.each(['vertex_openai', 'azure_openai'] as const)('a %s connection does not list, so there is nothing to refresh, only Add model', async (kind) => {
    serveStored({ kind, discovered_models: null })
    renderPage()

    await screen.findByRole('listitem', { name: 'igni-1.0-27b' })
    expect(screen.queryByRole('button', { name: 'Refresh models' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add model' })).toBeInTheDocument()
  })

  test('a member who is not an admin sees the cards without switches or refresh', async () => {
    signedInAs({ is_super_admin: false, role: 'member' })
    serveStored({ discovered_models: null })
    renderPage()

    await screen.findByRole('listitem', { name: 'igni-1.0-27b' })
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Refresh models' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add model' })).not.toBeInTheDocument()
  })

  test("a member is not asked for the organisation's budgets", async () => {
    signedInAs({ is_super_admin: false, role: 'member' })
    serveStored()
    let asked = 0
    server.use(
      http.get('/v1/portal/orgs/:orgId/model-budgets', () => {
        asked += 1
        return HttpResponse.json({ detail: 'No' }, { status: 403 })
      }),
    )
    renderPage()

    await screen.findByRole('listitem', { name: 'igni-1.0-27b' })
    expect(asked).toBe(0)
  })
})

describe('Defaults for its models, on the Connection tab', () => {
  beforeEach(() => signedInAs({ is_super_admin: false }))

  test('a number saves on its own when left, a switch at once, and nothing else goes with it', async () => {
    serveStored()
    const sent = capturePatch()
    renderPage('?tab=connection')
    const user = userEvent.setup()

    const section = await screen.findByRole('region', { name: 'Defaults for its models' })
    const requests = within(section).getByRole('spinbutton', { name: 'Requests at a time' })
    await user.clear(requests)
    await user.type(requests, '32')
    expect(sent).toHaveLength(0)
    await user.tab()
    await waitFor(() => expect(sent).toEqual([{ max_concurrent: 32 }]))

    await user.clear(within(section).getByRole('spinbutton', { name: 'Max output tokens' }))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(sent[1]).toEqual({ max_output_tokens: null }))

    await user.click(within(section).getByRole('switch', { name: 'Accepts images' }))
    await waitFor(() => expect(sent[2]).toEqual({ multimodal: false }))
  })

  test("a Claude connection's prompt cache can be kept for an hour, and back to five minutes", async () => {
    const claude = { kind: 'anthropic' as const, base_url: 'https://api.anthropic.com' }
    serveStored(claude)
    const sent: PinnedNodeUpdate[] = []
    server.use(
      http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
        const body = (await request.json()) as PinnedNodeUpdate
        sent.push(body)
        return HttpResponse.json({ ...STORED, ...claude, ...body })
      }),
    )
    renderPage('?tab=connection')
    const user = userEvent.setup()

    const section = await screen.findByRole('region', { name: 'Defaults for its models' })
    const hour = within(section).getByRole('switch', { name: 'Keep the prompt cache for an hour' })
    expect(hour).not.toBeChecked()
    await user.click(hour)
    await waitFor(() => expect(sent).toEqual([{ prompt_cache_ttl: '1h' }]))
    await waitFor(() => expect(within(section).getByRole('switch', { name: 'Keep the prompt cache for an hour' })).toBeChecked())
    await user.click(within(section).getByRole('switch', { name: 'Keep the prompt cache for an hour' }))
    await waitFor(() => expect(sent[1]).toEqual({ prompt_cache_ttl: null }))
  })

  test('a connection that is not Claude has no prompt cache switch', async () => {
    serveStored()
    renderPage('?tab=connection')

    const section = await screen.findByRole('region', { name: 'Defaults for its models' })
    expect(within(section).queryByRole('switch', { name: 'Keep the prompt cache for an hour' })).not.toBeInTheDocument()
  })

  test("requests at a time below a model's own is refused, naming it, and not sent", async () => {
    serveStored()
    const sent = capturePatch()
    renderPage('?tab=connection')
    const user = userEvent.setup()

    const requests = within(await screen.findByRole('region', { name: 'Defaults for its models' })).getByRole('spinbutton', {
      name: 'Requests at a time',
    })
    await user.clear(requests)
    await user.type(requests, '2')
    await user.tab()
    expect(await screen.findByRole('alert')).toHaveTextContent('igni-1.0-27b has 4 requests at a time of its own')
    await user.clear(requests)
    await user.type(requests, '0')
    await user.tab()
    expect(await screen.findByRole('alert')).toHaveTextContent('Requests at a time is a whole number from 1 to 10,000.')
    expect(sent).toHaveLength(0)
  })

  test('a member who is not an admin sees the defaults, not a field', async () => {
    signedInAs({ is_super_admin: false, role: 'member' })
    serveStored()
    renderPage('?tab=connection')

    const section = await screen.findByRole('region', { name: 'Defaults for its models' })
    expect(within(section).getByText('64')).toBeInTheDocument()
    expect(within(section).getByText('64,000')).toBeInTheDocument()
    expect(within(section).queryByRole('spinbutton')).not.toBeInTheDocument()
    expect(within(section).queryByRole('switch')).not.toBeInTheDocument()
  })

  test('the Connection tab has the server, its access, its defaults, serving, on/off and removal', async () => {
    serveStored()
    server.use(
      http.get('/v1/portal/inference', () =>
        HttpResponse.json({
          nodes: [
            {
              id: 'gpu-01', base_url: STORED.base_url, kind: 'openai', models: STORED.models, multimodal: true, source: 'pinned',
              in_flight: 0, max_concurrent: 64, utilization: 0, health: { state: 'healthy', detail: null, latency_ms: 5 }, metrics: null,
              last_seen_seconds_ago: null, registered_at: null, drain: null, scope: 'organization', owner_org_id: 'org-a',
            },
          ],
          total_in_flight: 0, total_capacity: 64, utilization: 0, registration_enabled: false, heartbeat_interval_seconds: 60,
        }),
      ),
    )
    renderPage('?tab=connection')

    for (const name of ['Server', 'Access', 'Defaults for its models', 'Serving', 'Enabled', 'Remove connection']) {
      expect(await screen.findByRole('region', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('list', { name: 'Models' })).not.toBeInTheDocument()
  })
})
