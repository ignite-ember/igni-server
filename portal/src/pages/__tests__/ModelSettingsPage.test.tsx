/**
 * ModelSettingsPage — one model on a connection, opened from its card.
 *
 * Each field saves as it is edited, like the connection's page, and sends
 * only `models` and `model_settings`: every other model's entry as stored,
 * this one's replaced; a model found on the server but not yet served is
 * added. An empty field says what it takes from the connection.
 */
import { delay, http, HttpResponse } from 'msw'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, test } from 'vitest'

import type { ModelSettings, PinnedNode, PinnedNodeUpdate } from '../../types'
import { EditNodePage } from '../EditNodePage'
import { ModelSettingsPage } from '../ModelSettingsPage'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'

const NULLS = { enabled: null, multimodal: null, max_output_tokens: null, max_concurrent: null, prompt_cache_ttl: null }
const SERVED = ['igni-1.0-27b', 'legal-review', 'org/model:v2']
const OTHER: ModelSettings = { ...NULLS, model: 'igni-1.0-27b', max_output_tokens: 32000, max_concurrent: 4 }

const STORED: PinnedNode = {
  node_id: 'gpu-01',
  name: 'GPU one',
  base_url: 'http://gpu-01.internal:8000/v1',
  models: SERVED,
  discovered_models: [...SERVED, 'found-later', 'also-found'],
  max_concurrent: 8,
  multimodal: false,
  max_output_tokens: 64000,
  model_settings: [OTHER],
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

function renderPage(model = 'legal-review', nodeId = 'gpu-01') {
  return renderWithProviders(
    <Routes>
      <Route path="/inference/nodes/:nodeId/models/:model" element={<ModelSettingsPage />} />
      <Route path="/inference/nodes/:nodeId/edit" element={<h1>The connection</h1>} />
    </Routes>,
    { route: `/inference/nodes/${encodeURIComponent(nodeId)}/models/${encodeURIComponent(model)}` },
  )
}

function serveStored(overrides: Partial<PinnedNode> = {}) {
  server.use(http.get('/v1/portal/inference/nodes/gpu-01', () => HttpResponse.json({ ...STORED, ...overrides })))
}

/** Every PATCH sent; each answers with the stored node carrying what was sent, as the server does. */
function capturePatch(): PinnedNodeUpdate[] {
  const sent: PinnedNodeUpdate[] = []
  server.use(
    http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
      const body = (await request.json()) as PinnedNodeUpdate
      sent.push(body)
      return HttpResponse.json({ ...STORED, ...body })
    }),
  )
  return sent
}

function signedInAs(me: Record<string, unknown>) {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u', role: 'admin', org_id: 'org-a', organizations: [{ id: 'org-a' }], ...me }),
    ),
  )
}

function serveLive(nodes: unknown[] = []) {
  server.use(
    http.get('/v1/portal/inference', () =>
      HttpResponse.json({
        nodes,
        total_in_flight: 0,
        total_capacity: 0,
        utilization: 0,
        registration_enabled: false,
        heartbeat_interval_seconds: 60,
      }),
    ),
  )
}

describe("A model's own page", () => {
  beforeEach(() => {
    signedInAs({ is_super_admin: true })
    serveLive()
  })

  test('it is titled by the model, under Models & limits › the connection, and Escape goes back to it', async () => {
    serveStored()
    renderPage()
    const user = userEvent.setup()

    expect(await screen.findByRole('heading', { level: 1, name: 'legal-review' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Models & limits' })).toHaveAttribute('href', '/models')
    expect(await screen.findByRole('link', { name: 'GPU one' })).toHaveAttribute('href', '/inference/nodes/gpu-01/edit')
    await user.keyboard('{Escape}')
    expect(await screen.findByRole('heading', { name: 'The connection' })).toBeInTheDocument()
  })

  test("a model id with ':' and '/' is found whole", async () => {
    serveStored()
    renderPage('org/model:v2')

    expect(await screen.findByRole('heading', { level: 1, name: 'org/model:v2' })).toBeInTheDocument()
    expect(await screen.findByRole('switch', { name: 'Enabled' })).toBeChecked()
  })

  test('each empty field says what it takes from the connection', async () => {
    serveStored({ multimodal: true })
    renderPage()

    const output = await screen.findByRole('spinbutton', { name: 'Max output tokens' })
    expect(output).toHaveValue(null)
    expect(output).toHaveAttribute('placeholder', '64000')
    expect(screen.getByText("64,000 — the connection's default.")).toBeInTheDocument()
    const requests = screen.getByRole('spinbutton', { name: 'Requests at a time' })
    expect(requests).toHaveAttribute('placeholder', '8')
    expect(screen.getByText("Uses the connection's 8.")).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Accepts images' })).toBeChecked()
    expect(screen.getByText("Uses the connection's: Yes.")).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Enabled' })).toBeChecked()
    expect(screen.queryByRole('button', { name: /Use the connection's value/ })).not.toBeInTheDocument()
  })

  test('with no maximum set or reported, the provider\'s own maximum applies and no model name decides one', async () => {
    serveStored({ max_output_tokens: null, models: [...SERVED, 'claude-opus-5-5'] })
    renderPage('claude-opus-5-5')

    expect(await screen.findByRole('spinbutton', { name: 'Max output tokens' })).toHaveAttribute('placeholder', 'not set')
    expect(screen.getByText("Not reported — the provider's default applies, which can be lower than the model allows; set one to be sure.")).toBeInTheDocument()
    expect(screen.queryByText(/this API requires one/)).not.toBeInTheDocument()
    expect(screen.queryByText('Context length')).not.toBeInTheDocument()
  })

  test('what the server reported is the max output when nothing is set, with its context length', async () => {
    serveStored({
      max_output_tokens: null,
      detected_limits: [{ model: 'legal-review', max_output_tokens: 128000, context_length: 200000 }],
    })
    renderPage()

    expect(await screen.findByRole('spinbutton', { name: 'Max output tokens' })).toHaveAttribute('placeholder', '128000')
    expect(screen.getByText('128,000 — reported by the server.')).toBeInTheDocument()
    expect(screen.getByText('Context length')).toBeInTheDocument()
    expect(screen.getByText('200,000 — reported by the server')).toBeInTheDocument()
  })

  test("the connection's default wins over what the server reported", async () => {
    serveStored({ detected_limits: [{ model: 'legal-review', max_output_tokens: 128000, context_length: null }] })
    renderPage()

    expect(await screen.findByText("64,000 — the connection's default.")).toBeInTheDocument()
    expect(screen.queryByText('Context length')).not.toBeInTheDocument()
  })

  test("a value set here wins, and says what empty would take", async () => {
    serveStored({
      max_output_tokens: null,
      model_settings: [OTHER],
      detected_limits: [{ model: 'igni-1.0-27b', max_output_tokens: 128000, context_length: null }],
    })
    renderPage('igni-1.0-27b')

    expect(await screen.findByText('32,000 — set here. Empty: 128,000 — reported by the server.')).toBeInTheDocument()
  })

  test("a context length alone is not a max output", async () => {
    serveStored({ max_output_tokens: null, detected_limits: [{ model: 'legal-review', max_output_tokens: null, context_length: 40960 }] })
    renderPage()

    expect(await screen.findByText("Not reported — the provider's default applies, which can be lower than the model allows; set one to be sure.")).toBeInTheDocument()
    expect(screen.getByText('40,960 — reported by the server')).toBeInTheDocument()
  })

  test("its own values show, each with a way back to the connection's", async () => {
    serveStored({ model_settings: [OTHER] })
    renderPage('igni-1.0-27b')

    expect(await screen.findByRole('spinbutton', { name: 'Max output tokens' })).toHaveValue(32000)
    expect(screen.getByText("32,000 — set here. Empty: 64,000 — the connection's default.")).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'Requests at a time' })).toHaveValue(4)
    expect(screen.getByRole('button', { name: "Use the connection's value for Max output tokens" })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: "Use the connection's value for Requests at a time" })).toBeInTheDocument()
  })

  test("a number saves when left or on Enter, sending this model's entry beside the others untouched", async () => {
    serveStored()
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.type(await screen.findByRole('spinbutton', { name: 'Requests at a time' }), '2')
    expect(sent).toHaveLength(0)
    await user.tab()
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ models: SERVED, model_settings: [OTHER, { ...NULLS, model: 'legal-review', max_concurrent: 2 }] })

    await user.type(screen.getByRole('spinbutton', { name: 'Max output tokens' }), '9000{Enter}')
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual({
      models: SERVED,
      model_settings: [OTHER, { ...NULLS, model: 'legal-review', max_output_tokens: 9000, max_concurrent: 2 }],
    })
    expect(await screen.findAllByText('Saved')).not.toHaveLength(0)
  })

  test('a second change made before the first is answered keeps the first', async () => {
    serveStored()
    const sent: PinnedNodeUpdate[] = []
    server.use(
      http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
        const body = (await request.json()) as PinnedNodeUpdate
        sent.push(body)
        await delay(80)
        return HttpResponse.json({ ...STORED, ...body })
      }),
    )
    renderPage()
    const user = userEvent.setup()

    await user.type(await screen.findByRole('spinbutton', { name: 'Requests at a time' }), '2{Enter}')
    await user.type(screen.getByRole('spinbutton', { name: 'Max output tokens' }), '9000{Enter}')

    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual({
      models: SERVED,
      model_settings: [OTHER, { ...NULLS, model: 'legal-review', max_output_tokens: 9000, max_concurrent: 2 }],
    })
  })

  test("back on the connection, the model's card shows what was just saved", async () => {
    let stored = STORED
    server.use(
      http.get('/v1/portal/inference/nodes/gpu-01', () => HttpResponse.json(stored)),
      http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
        const body = (await request.json()) as PinnedNodeUpdate
        stored = { ...stored, ...body } as PinnedNode
        return HttpResponse.json(stored)
      }),
    )
    renderWithProviders(
      <Routes>
        <Route path="/inference/nodes/:nodeId/edit" element={<EditNodePage />} />
        <Route path="/inference/nodes/:nodeId/models/:model" element={<ModelSettingsPage />} />
      </Routes>,
      { route: '/inference/nodes/gpu-01/edit' },
    )
    const user = userEvent.setup()

    await user.click(await screen.findByRole('link', { name: 'legal-review' }))
    await user.type(await screen.findByRole('spinbutton', { name: 'Requests at a time' }), '3{Enter}')
    await waitFor(() => expect(stored.model_settings).toHaveLength(2))
    await user.click(screen.getByRole('link', { name: 'GPU one' }))

    const card = await screen.findByRole('listitem', { name: 'legal-review' })
    expect(card).toHaveTextContent('Requests at a time: 3')
  })

  test('a model found on the server but not yet served starts off, and switching it on adds it', async () => {
    serveStored()
    const sent = capturePatch()
    renderPage('found-later')
    const user = userEvent.setup()

    const enabled = await screen.findByRole('switch', { name: 'Enabled' })
    expect(enabled).not.toBeChecked()
    await user.click(enabled)
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ models: [...SERVED, 'found-later'], model_settings: [OTHER] })
  })

  test('a value set on a model not yet served adds it switched off, with the value', async () => {
    serveStored()
    const sent = capturePatch()
    renderPage('also-found')
    const user = userEvent.setup()

    await user.type(await screen.findByRole('spinbutton', { name: 'Requests at a time' }), '2{Enter}')
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      models: [...SERVED, 'also-found'],
      model_settings: [OTHER, { ...NULLS, model: 'also-found', enabled: false, max_concurrent: 2 }],
    })
  })

  test('leaving a number unchanged sends nothing', async () => {
    serveStored()
    const sent = capturePatch()
    renderPage('igni-1.0-27b')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('spinbutton', { name: 'Max output tokens' }))
    await user.tab()
    expect(sent).toHaveLength(0)
  })

  test('the switches save at once; switched back on, the model follows the connection again', async () => {
    serveStored()
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: 'Enabled' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ models: SERVED, model_settings: [OTHER, { ...NULLS, model: 'legal-review', enabled: false }] })
    expect(screen.getByText('Switched off: neither routed to nor listed. Its settings are kept.')).toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: 'Accepts images' }))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual({ models: SERVED, model_settings: [OTHER, { ...NULLS, model: 'legal-review', enabled: false, multimodal: true }] })

    await user.click(screen.getByRole('switch', { name: 'Enabled' }))
    await waitFor(() => expect(sent).toHaveLength(3))
    expect(sent[2]).toEqual({ models: SERVED, model_settings: [OTHER, { ...NULLS, model: 'legal-review', multimodal: true }] })
  })

  test("each reset goes back to the connection's value, and a model that sets nothing leaves the list", async () => {
    serveStored({ model_settings: [OTHER, { ...NULLS, model: 'legal-review', multimodal: true, max_concurrent: 3 }] })
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: "Use the connection's value for Requests at a time" }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({ models: SERVED, model_settings: [OTHER, { ...NULLS, model: 'legal-review', multimodal: true }] })
    expect(screen.getByRole('spinbutton', { name: 'Requests at a time' })).toHaveValue(null)

    await user.click(screen.getByRole('button', { name: "Use the connection's value for Accepts images" }))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual({ models: SERVED, model_settings: [OTHER] })
    expect(screen.queryByRole('button', { name: /Use the connection's value/ })).not.toBeInTheDocument()
  })

  test("requests at a time above the connection's, or a max output out of bounds, is refused and not sent", async () => {
    serveStored()
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.type(await screen.findByRole('spinbutton', { name: 'Requests at a time' }), '9')
    await user.tab()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Requests at a time for legal-review is a whole number from 1 to 8 (the connection's), or blank.",
    )

    await user.type(screen.getByRole('spinbutton', { name: 'Max output tokens' }), '1000001')
    await user.tab()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Max output tokens for legal-review is a whole number from 1 to 1,000,000, or blank.',
    )
    expect(sent).toHaveLength(0)
  })

  test("the server's refusal is said at the field", async () => {
    serveStored()
    server.use(
      http.patch('/v1/portal/inference/nodes/gpu-01', () => HttpResponse.json({ detail: 'Not today.' }, { status: 422 })),
    )
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: 'Accepts images' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not today.')
  })

  test('a model the connection does not have is said, with a way back to the connection', async () => {
    serveStored()
    renderPage('nothing-like-it')

    expect(await screen.findByText('GPU one has no model called nothing-like-it')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to GPU one' })).toHaveAttribute('href', '/inference/nodes/gpu-01/edit')
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
  })

  test('a connection that does not exist is said, with a way back to the list', async () => {
    server.use(http.get('/v1/portal/inference/nodes/gone', () => HttpResponse.json({ detail: 'No' }, { status: 404 })))
    renderPage('legal-review', 'gone')

    expect(await screen.findByText('There is no connection called gone on this server')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Models & limits' })).toHaveAttribute('href', '/models')
  })
})

describe('A member who is not an admin', () => {
  beforeEach(() => {
    signedInAs({ is_super_admin: false, role: 'member' })
    serveLive()
  })

  test('is shown the model, not offered a change', async () => {
    serveStored({ model_settings: [OTHER, { ...NULLS, model: 'legal-review', enabled: false }] })
    renderPage()

    expect(await screen.findByText("Only your organisation's admins can change its models.")).toBeInTheDocument()
    expect(screen.getByText('Off')).toBeInTheDocument()
    expect(screen.getByText("64,000 — the connection's default")).toBeInTheDocument()
    expect(screen.getByText('8 (default)')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Use the connection's value/ })).not.toBeInTheDocument()
  })
})

describe('An organisation admin on its own connection', () => {
  beforeEach(() => {
    signedInAs({ is_super_admin: false })
    serveLive()
  })

  test("may change a model's settings", async () => {
    serveStored()
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: 'Accepts images' }))
    await waitFor(() => expect(sent).toHaveLength(1))
  })
})

describe("A connection on Anthropic's Messages API", () => {
  const CLAUDE = { kind: 'anthropic' as const, base_url: 'https://api.anthropic.com', models: ['claude-opus-5-5'], discovered_models: null, model_settings: [] }
  const NOTE = 'Set a max output: this API requires one (igni uses 8,192 until you do)'

  beforeEach(() => {
    signedInAs({ is_super_admin: true })
    serveLive()
  })

  test('with no max output from any source, it says one must be set', async () => {
    serveStored({ ...CLAUDE, max_output_tokens: null })
    renderPage('claude-opus-5-5')

    expect(await screen.findByText(NOTE)).toBeInTheDocument()
    expect(screen.getByText("Not reported — the provider's default applies, which can be lower than the model allows; set one to be sure.")).toBeInTheDocument()
  })

  test("the connection's default is enough", async () => {
    serveStored({ ...CLAUDE, max_output_tokens: 64000 })
    renderPage('claude-opus-5-5')

    expect(await screen.findByText("64,000 — the connection's default.")).toBeInTheDocument()
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
  })

  test("the model's own is enough", async () => {
    serveStored({ ...CLAUDE, max_output_tokens: null, model_settings: [{ ...NULLS, model: 'claude-opus-5-5', max_output_tokens: 32000 }] })
    renderPage('claude-opus-5-5')

    expect(await screen.findByText(/^32,000 — set here\./)).toBeInTheDocument()
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
  })

  test.each(['bedrock', 'vertex_anthropic', 'azure_anthropic'] as const)('a %s connection says it too', async (kind) => {
    serveStored({ ...CLAUDE, kind, max_output_tokens: null })
    renderPage('claude-opus-5-5')

    expect(await screen.findByText(NOTE)).toBeInTheDocument()
  })
})

describe("A Claude model's prompt cache", () => {
  const CLAUDE = { kind: 'anthropic' as const, base_url: 'https://api.anthropic.com', models: ['claude-opus-5-5'], discovered_models: null, model_settings: [] }
  const ROW = 'Keep the prompt cache for an hour'

  function serveUse(models: unknown[]) {
    const asked: Record<string, string>[] = []
    server.use(
      http.get('/v1/portal/usage/models', ({ request }) => {
        asked.push(Object.fromEntries(new URL(request.url).searchParams))
        return HttpResponse.json({ days: 30, scope: 'team', models })
      }),
    )
    return asked
  }

  beforeEach(() => {
    signedInAs({ is_super_admin: false })
    serveLive()
  })

  test('it is five minutes until switched to an hour, which saves at once as the model\'s own', async () => {
    serveStored(CLAUDE)
    serveUse([])
    const sent: PinnedNodeUpdate[] = []
    server.use(
      http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
        const body = (await request.json()) as PinnedNodeUpdate
        sent.push(body)
        return HttpResponse.json({ ...STORED, ...CLAUDE, ...body })
      }),
    )
    renderPage('claude-opus-5-5')
    const user = userEvent.setup()

    const hour = await screen.findByRole('switch', { name: ROW })
    expect(hour).not.toBeChecked()
    expect(screen.getByText(/^Uses the connection's: five minutes\./)).toBeInTheDocument()
    await user.click(hour)

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].model_settings).toEqual([{ ...NULLS, model: 'claude-opus-5-5', prompt_cache_ttl: '1h' }])
    expect(await screen.findByText(/^Set for this model; the connection's is five minutes\./)).toBeInTheDocument()
  })

  test("switched off, the model keeps five minutes of its own; the reset goes back to the connection's", async () => {
    serveStored({ ...CLAUDE, model_settings: [{ ...NULLS, model: 'claude-opus-5-5', prompt_cache_ttl: '1h' }] })
    serveUse([])
    const sent: PinnedNodeUpdate[] = []
    server.use(
      http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
        const body = (await request.json()) as PinnedNodeUpdate
        sent.push(body)
        return HttpResponse.json({ ...STORED, ...CLAUDE, ...body })
      }),
    )
    renderPage('claude-opus-5-5')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: ROW }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].model_settings).toEqual([{ ...NULLS, model: 'claude-opus-5-5', prompt_cache_ttl: '5m' }])

    await user.click(await screen.findByRole('button', { name: "Use the connection's value for Keep the prompt cache for an hour" }))
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1].model_settings).toEqual([])
  })

  test("a model that sets nothing takes the connection's hour", async () => {
    serveStored({ ...CLAUDE, prompt_cache_ttl: '1h' })
    serveUse([])
    renderPage('claude-opus-5-5')

    expect(await screen.findByRole('switch', { name: ROW })).toBeChecked()
    expect(screen.getByText(/^Uses the connection's: an hour\./)).toBeInTheDocument()
  })

  test("an org admin is told how much of the organisation's input the cache served", async () => {
    serveStored(CLAUDE)
    const asked = serveUse([
      {
        model: 'claude-opus-5-5',
        input_tokens: 1000,
        output_tokens: 10,
        total_tokens: 1010,
        request_count: 3,
        cache_read_tokens: 880,
        cache_write_tokens: 60,
        cache_reported_input_tokens: 1000,
      },
    ])
    renderPage('claude-opus-5-5')

    expect(await screen.findByText(/^88% of your organisation's input to it in the last 30 days was read from the cache/)).toBeInTheDocument()
    expect(asked[0]).toMatchObject({ scope: 'team', model: 'claude-opus-5-5', days: '30' })
  })

  test('a model nothing reported a cache for says so', async () => {
    serveStored(CLAUDE)
    serveUse([])
    renderPage('claude-opus-5-5')

    expect(await screen.findByText('No request for it reported its cache in the last 30 days.')).toBeInTheDocument()
  })

  test('a connection that is not Claude has no such switch and asks for no usage', async () => {
    serveStored()
    const asked = serveUse([])
    renderPage()

    expect(await screen.findByRole('switch', { name: 'Accepts images' })).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: ROW })).not.toBeInTheDocument()
    expect(asked).toEqual([])
  })

  test("a super admin viewing another organisation's connection is not shown this organisation's numbers", async () => {
    signedInAs({ is_super_admin: true, role: 'member' })
    serveStored(CLAUDE)
    const asked = serveUse([])
    renderPage('claude-opus-5-5')

    expect(await screen.findByRole('switch', { name: ROW })).toBeInTheDocument()
    expect(asked).toEqual([])
  })
})
