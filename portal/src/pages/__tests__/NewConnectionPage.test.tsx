/**
 * Adding a model connection on its own page: the provider, then where it is
 * and how igni signs in (tested against the provider), then its models —
 * ticked in what the provider listed, or added one by one by their ID and
 * tested — then its name. Problems show under the field that caused them,
 * a key the provider refused is never saved, and an own server that is not
 * up yet may be added anyway. Once added, the page opens the new
 * connection's Models tab.
 */
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, test } from 'vitest'

import type { AuthMethodInfo, BackendKindInfo, ConnectionCheck, ConnectionDraft, ModelTestResult, PinnedNodeInput } from '../../types'
import { NewConnectionPage } from '../NewConnectionPage'
import { AUTH_METHODS } from '../../test/handlers'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'

const OWN_CHECK: ConnectionCheck = {
  listing: 'listed',
  credentials: 'not_checked',
  reachable: true,
  models: [
    { id: 'igni-1.0-27b', display_name: null },
    { id: 'legal-review', display_name: null },
  ],
  detected: [{ model: 'igni-1.0-27b', max_output_tokens: 32768, context_length: 131072 }],
  detail: null,
  latency_ms: 12,
}

const ANTHROPIC_CHECK: ConnectionCheck = {
  listing: 'listed',
  credentials: 'accepted',
  reachable: true,
  models: [
    { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' },
    { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' },
    { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' },
    { id: 'claude-opus-4-1', display_name: 'Claude Opus 4.1' },
    { id: 'claude-sonnet-4-5', display_name: 'Claude Sonnet 4.5' },
    { id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5' },
    { id: 'claude-3-7-sonnet', display_name: 'Claude Sonnet 3.7' },
  ],
  detected: [],
  detail: null,
  latency_ms: 200,
}

const VERTEX_CHECK: ConnectionCheck = {
  listing: 'not_listable',
  credentials: 'obtained',
  reachable: null,
  models: [],
  detected: [],
  detail: 'Vertex AI does not list the models a project may call: add each model by its id and test it',
  latency_ms: null,
}

const REFUSED: ConnectionCheck = {
  listing: 'failed',
  credentials: 'refused',
  reachable: true,
  models: [],
  detected: [],
  detail: 'The provider refused the credentials (401): invalid x-api-key',
  latency_ms: 90,
}

const UNREACHABLE: ConnectionCheck = {
  listing: 'failed',
  credentials: 'not_checked',
  reachable: false,
  models: [],
  detected: [],
  detail: 'connection refused',
  latency_ms: null,
}

/** Where the page went after adding: the connection's page is a stand-in that says its address. */
function Landed() {
  const location = useLocation()
  return <p data-testid="landed">{`${location.pathname}${location.search}`}</p>
}

function renderPage(query = '') {
  return renderWithProviders(
    <Routes>
      <Route path="/inference/nodes/new" element={<NewConnectionPage />} />
      <Route path="/inference/nodes/:nodeId/edit" element={<Landed />} />
    </Routes>,
    { route: `/inference/nodes/new${query}` },
  )
}

function signedInAs(me: Record<string, unknown>) {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u', role: 'admin', org_id: 'org-a', org_display_name: 'Acme', organizations: [{ id: 'org-a' }], ...me }),
    ),
  )
}

/** Every draft test and model test the page sends, answered by *check* and *answer*; and every connection it adds. */
function serve({
  check = OWN_CHECK,
  answer = () => ({}),
  added = (body: PinnedNodeInput) => ({ node_id: `${body.node_id}-3f9a` }),
}: {
  check?: ConnectionCheck | ((draft: ConnectionDraft) => ConnectionCheck)
  answer?: (model: string) => Partial<ModelTestResult>
  added?: (body: PinnedNodeInput) => Record<string, unknown>
} = {}) {
  const drafts: ConnectionDraft[] = []
  const modelTests: (ConnectionDraft & { model: string })[] = []
  const sent: PinnedNodeInput[] = []
  server.use(
    http.post('/v1/portal/inference/nodes/draft/test', async ({ request }) => {
      const draft = (await request.json()) as ConnectionDraft
      drafts.push(draft)
      return HttpResponse.json(typeof check === 'function' ? check(draft) : check)
    }),
    http.post('/v1/portal/inference/nodes/draft/models/test', async ({ request }) => {
      const body = (await request.json()) as ConnectionDraft & { model: string }
      modelTests.push(body)
      return HttpResponse.json({ model: body.model, outcome: 'ok', latency_ms: 410, status_code: 200, message: null, ...answer(body.model) })
    }),
    http.post('/v1/portal/inference/nodes', async ({ request }) => {
      const body = (await request.json()) as PinnedNodeInput
      sent.push(body)
      return HttpResponse.json(added(body), { status: 201 })
    }),
  )
  return { drafts, modelTests, sent }
}

const testButton = () => screen.getByRole('button', { name: 'Test connection' })
const addButton = () => screen.getByRole('button', { name: 'Add connection' })

async function testOwnServer(user: ReturnType<typeof userEvent.setup>, address = 'http://gpu-01.internal:8000/v1') {
  await user.type(await screen.findByRole('textbox', { name: 'Address' }), address)
  await user.click(testButton())
}

describe('The add page’s first step', () => {
  test('it is a page under Models & limits, offering a tile for each provider the server knows', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Add connection' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Models & limits' })).toHaveAttribute('href', '/models')
    const tiles = within(await screen.findByRole('navigation', { name: 'Providers' }))
    await waitFor(() => expect(tiles.getAllByRole('link')).toHaveLength(8))
    expect(tiles.getByRole('link', { name: /^Your own server/ })).toHaveAttribute('href', '/inference/nodes/new?kind=own')
    expect(tiles.getByRole('link', { name: /^OpenAI/ })).toHaveAttribute('href', '/inference/nodes/new?kind=openai')
    expect(tiles.getByRole('link', { name: /^AWS Bedrock/ })).toHaveAttribute('href', '/inference/nodes/new?kind=bedrock')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('choosing a tile keeps the provider in the address, and Change goes back to the tiles', async () => {
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('link', { name: /^Anthropic/ }))
    expect(await screen.findByRole('button', { name: 'Test connection' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Providers' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change' }))
    expect(await screen.findByRole('navigation', { name: 'Providers' })).toBeInTheDocument()
  })

  test('when the providers do not load, only your own server is offered, and the page says why', async () => {
    server.use(http.get('/v1/portal/inference/auth-methods', () => HttpResponse.json({ detail: 'boom' }, { status: 500 })))
    renderPage()

    expect(await screen.findByText('Cloud providers are unavailable')).toBeInTheDocument()
    const tiles = within(screen.getByRole('navigation', { name: 'Providers' }))
    expect(tiles.getAllByRole('link').map((a) => a.textContent)).toEqual([expect.stringMatching(/^Your own server/)])
  })

  test('a member is told only admins add connections', async () => {
    signedInAs({ role: 'member', is_super_admin: false })
    renderPage()

    expect(await screen.findByText('Organisation admins only')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Providers' })).not.toBeInTheDocument()
  })

  test("a super admin adding to another organisation keeps it in every link, and leads back to every organisation's", async () => {
    signedInAs({ is_super_admin: true })
    renderPage('?org=org-b')

    expect(await screen.findByRole('link', { name: 'All models & limits' })).toHaveAttribute('href', '/inference')
    expect(await screen.findByRole('link', { name: /^AWS Bedrock/ })).toHaveAttribute('href', '/inference/nodes/new?kind=bedrock&org=org-b')
  })
})

describe('Your own server', () => {
  test('a tested server offers everything it serves ticked, with its limits, and is added by the name of its host', async () => {
    const { drafts, sent } = serve()
    renderPage('?kind=own')
    const user = userEvent.setup()

    expect(screen.queryByRole('button', { name: 'Add connection' })).not.toBeInTheDocument()
    await testOwnServer(user)

    expect(await screen.findByText('Connected · 12 ms')).toBeInTheDocument()
    expect(drafts).toEqual([{ kind: 'openai', base_url: 'http://gpu-01.internal:8000/v1', auth: 'none' }])
    const list = within(screen.getByRole('list', { name: 'Listed models' }))
    expect(list.getByRole('checkbox', { name: /igni-1.0-27b/ })).toBeChecked()
    expect(list.getByRole('checkbox', { name: /legal-review/ })).toBeChecked()
    expect(list.getByText('max output 32.8k · context 131.1k')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('gpu-01')
    // Each model offers its own settings, and the connection's defaults are not asked for here.
    const own = within(screen.getByRole('table', { name: "Each model's own settings" }))
    expect(own.getAllByRole('row')).toHaveLength(3)

    await user.click(addButton())
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      node_id: 'gpu-01',
      kind: 'openai',
      base_url: 'http://gpu-01.internal:8000/v1',
      auth: 'none',
      models: ['igni-1.0-27b', 'legal-review'],
      model_ids: {},
      model_settings: [],
      discovered_models: ['igni-1.0-27b', 'legal-review'],
      detected_limits: OWN_CHECK.detected,
    } satisfies PinnedNodeInput)
  })


  test('once added it opens on the new connection’s Models tab, saying how many models are on', async () => {
    serve()
    renderPage('?kind=own')
    const user = userEvent.setup()

    await testOwnServer(user)
    await user.click(await screen.findByRole('checkbox', { name: /legal-review/ }))
    await user.click(addButton())

    expect(await screen.findByTestId('landed')).toHaveTextContent('/inference/nodes/gpu-01-3f9a/edit?tab=models')
    expect(await screen.findByText('Connected · 1 model on')).toBeInTheDocument()
  })

  test('a key typed is sent as its key', async () => {
    const { drafts } = serve()
    renderPage('?kind=own')
    const user = userEvent.setup()

    await user.type(await screen.findByLabelText('API key (optional)'), 'vllm-key')
    await testOwnServer(user)
    await waitFor(() => expect(drafts).toHaveLength(1))
    expect(drafts[0]).toEqual({ kind: 'openai', base_url: 'http://gpu-01.internal:8000/v1', auth: 'api_key', api_key: 'vllm-key' })
  })

  test('an address nothing answers at is said under the address, and may be added anyway with models typed', async () => {
    const { sent } = serve({ check: UNREACHABLE })
    renderPage('?kind=own')
    const user = userEvent.setup()

    await testOwnServer(user)
    const address = screen.getByRole('textbox', { name: 'Address' })
    await waitFor(() => expect(address).toHaveAccessibleDescription(/Nothing answered: connection refused\. Check the address/))
    expect(screen.queryByRole('heading', { name: 'Models' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add connection' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add it anyway' }))
    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'igni-1.0-27b')
    await user.click(addButton())
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ node_id: 'gpu-01', models: ['igni-1.0-27b'], model_ids: {} })
    expect(sent[0]).not.toHaveProperty('discovered_models')
    expect(await screen.findByText('Added · 1 model on')).toBeInTheDocument()
  })

  test('a server that answers after an address that did not leaves no empty model row behind', async () => {
    serve({ check: (draft) => (draft.base_url?.includes(':9/') ? UNREACHABLE : OWN_CHECK) })
    renderPage('?kind=own')
    const user = userEvent.setup()

    await testOwnServer(user, 'http://gpu-01.internal:9/v1')
    await screen.findByRole('button', { name: 'Add it anyway' })
    const address = screen.getByRole('textbox', { name: 'Address' })
    await user.clear(address)
    await testOwnServer(user)

    await screen.findByRole('heading', { name: 'Models' })
    expect(screen.queryByRole('textbox', { name: 'Model ID' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Add a model by ID/ })).toBeInTheDocument()
  })

  test('changing the address after a test clears its answer, so what is added is what was tested', async () => {
    serve()
    renderPage('?kind=own')
    const user = userEvent.setup()

    await testOwnServer(user)
    expect(await screen.findByRole('list', { name: 'Listed models' })).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Address' }), '/x')
    expect(screen.queryByRole('list', { name: 'Listed models' })).not.toBeInTheDocument()
    expect(screen.queryByText('Connected · 12 ms')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add connection' })).not.toBeInTheDocument()
  })

  test('Test with nothing typed says so under the address and asks nothing', async () => {
    const { drafts } = serve()
    renderPage('?kind=own')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Test connection' }))
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveAccessibleDescription(/Enter the address\./)
    expect(drafts).toHaveLength(0)
  })

  test("an organisation admin's address on the server itself is refused under the address", async () => {
    server.use(
      http.post('/v1/portal/inference/nodes/draft/test', () =>
        HttpResponse.json({ detail: 'http://localhost:8000/v1 is the server itself, which an organisation cannot connect to' }, { status: 422 }),
      ),
    )
    renderPage('?kind=own')
    const user = userEvent.setup()

    await testOwnServer(user, 'http://localhost:8000/v1')
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Address' })).toHaveAccessibleDescription(/is the server itself, which an organisation cannot connect to/),
    )
  })

  test('a name that is taken is said under the name', async () => {
    serve()
    server.use(
      http.post('/v1/portal/inference/nodes', () =>
        HttpResponse.json({ detail: "This organisation already has a connection called 'gpu-01'. Choose a different name." }, { status: 409 }),
      ),
    )
    renderPage('?kind=own')
    const user = userEvent.setup()

    await testOwnServer(user)
    await user.click(await screen.findByRole('button', { name: 'Add connection' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name' })).toHaveAccessibleDescription(/already has a connection called 'gpu-01'/))
  })

  test('a name the server would not take is refused before sending', async () => {
    const { sent } = serve()
    renderPage('?kind=own')
    const user = userEvent.setup()

    await testOwnServer(user)
    const name = await screen.findByRole('textbox', { name: 'Name' })
    await user.clear(name)
    await user.type(name, 'my gpu')
    await user.click(addButton())
    expect(name).toHaveAccessibleDescription(/Use only letters, digits, dots, dashes and underscores\./)
    expect(sent).toHaveLength(0)
  })
})

describe('A provider that lists', () => {
  test('Anthropic: nothing starts ticked, nothing ticked is not added, and search narrows Select all', async () => {
    const { drafts, sent } = serve({ check: ANTHROPIC_CHECK })
    renderPage('?kind=anthropic')
    const user = userEvent.setup()

    await user.type(await screen.findByLabelText('API key'), 'sk-ant-1')
    await user.click(testButton())
    expect(await screen.findByText('0 of 7 chosen')).toBeInTheDocument()
    expect(drafts[0]).toEqual({ kind: 'anthropic', auth: 'api_key', auth_settings: {}, api_key: 'sk-ant-1' })

    await user.click(addButton())
    expect(await screen.findByText('Choose at least one model, or nothing will be sent to this connection.')).toBeInTheDocument()
    expect(sent).toHaveLength(0)

    await user.type(screen.getByRole('textbox', { name: 'Search the models' }), 'opus')
    await user.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByText('2 of 7 chosen')).toBeInTheDocument()
    await user.click(addButton())
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({
      node_id: 'anthropic',
      kind: 'anthropic',
      models: ['claude-opus-5-5', 'claude-opus-4-1'],
      discovered_models: ANTHROPIC_CHECK.models.map((m) => m.id),
    })
  })

  test('Select none clears what the list shows', async () => {
    serve()
    renderPage('?kind=own')
    const user = userEvent.setup()

    await testOwnServer(user)
    await user.click(await screen.findByRole('button', { name: 'Select none' }))
    expect(screen.getByText('0 of 2 chosen')).toBeInTheDocument()
  })

  test('a key the provider refused is said under the key, and nothing can be added with it', async () => {
    const { sent } = serve({ check: REFUSED })
    renderPage('?kind=anthropic')
    const user = userEvent.setup()

    const key = await screen.findByLabelText('API key')
    await user.type(key, 'sk-wrong')
    await user.click(testButton())

    await waitFor(() => expect(key).toHaveAccessibleDescription(/refused the credentials \(401\): invalid x-api-key\. Check the key and test again\./))
    expect(screen.getByText('Credentials refused')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Models' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add connection' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /add it anyway/i })).not.toBeInTheDocument()
    expect(sent).toHaveLength(0)
  })

  test('Bedrock offers its inference profiles first, marked as such', async () => {
    serve({
      check: {
        ...ANTHROPIC_CHECK,
        models: [
          { id: 'anthropic.claude-3-5-haiku-20241022-v1:0', display_name: 'Claude 3.5 Haiku' },
          { id: 'eu.anthropic.claude-opus-5-5-v1:0', display_name: 'EU Claude Opus 5.5' },
        ],
      },
    })
    renderPage('?kind=bedrock')
    const user = userEvent.setup()

    await user.type(await screen.findByRole('textbox', { name: 'Region' }), 'eu-central-1')
    await user.click(testButton())

    const rows = within(await screen.findByRole('list', { name: 'Listed models' })).getAllByRole('checkbox')
    expect(rows.map((row) => row.closest('label')?.textContent)).toEqual([
      expect.stringContaining('EU Claude Opus 5.5Inference profile'),
      expect.stringContaining('Claude 3.5 Haiku'),
    ])
    expect(rows.every((row) => !(row as HTMLInputElement).checked)).toBe(true)
  })

  test('a model the list does not show is added by its ID beside the ticked ones', async () => {
    const { modelTests, sent } = serve()
    renderPage('?kind=own')
    const user = userEvent.setup()

    await testOwnServer(user)
    await user.click(await screen.findByRole('button', { name: 'Add a model by ID' }))
    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'org/adapter@v2')
    expect(screen.getByRole('textbox', { name: 'Name in igni' })).toHaveValue('adapter')
    await user.click(screen.getByRole('button', { name: 'Test org/adapter@v2' }))
    expect(await screen.findByText('Answers · 410 ms')).toBeInTheDocument()
    expect(modelTests[0]).toEqual({ kind: 'openai', base_url: 'http://gpu-01.internal:8000/v1', auth: 'none', model: 'org/adapter@v2' })

    await user.click(addButton())
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ models: ['igni-1.0-27b', 'legal-review', 'adapter'], model_ids: { adapter: 'org/adapter@v2' } })
  })
})

describe('A provider that does not list', () => {
  async function testVertex(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByRole('textbox', { name: 'Project' }), 'acme-ai')
    await user.type(screen.getByRole('textbox', { name: 'Region' }), 'europe-west4')
    await user.click(testButton())
  }

  test('Vertex AI: each model is added by its ID, tested, and named without its publisher', async () => {
    const { drafts, modelTests, sent } = serve({ check: VERTEX_CHECK })
    renderPage('?kind=vertex_openai')
    const user = userEvent.setup()

    await testVertex(user)
    expect(await screen.findByText('Signed in')).toBeInTheDocument()
    expect(drafts[0]).toEqual({ kind: 'vertex_openai', region: 'europe-west4', project: 'acme-ai', auth: 'ambient', auth_settings: {} })
    expect(screen.queryByRole('list', { name: 'Listed models' })).not.toBeInTheDocument()

    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.5-pro')
    await user.click(screen.getByRole('button', { name: 'Test google/gemini-2.5-pro' }))
    expect(await screen.findByText('Answers · 410 ms')).toBeInTheDocument()
    expect(modelTests[0]).toEqual({ ...drafts[0], model: 'google/gemini-2.5-pro' })

    await user.click(addButton())
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      node_id: 'vertex-europe-west4',
      kind: 'vertex_openai',
      region: 'europe-west4',
      project: 'acme-ai',
      auth: 'ambient',
      auth_settings: {},
      models: ['gemini-2.5-pro'],
      model_ids: { 'gemini-2.5-pro': 'google/gemini-2.5-pro' },
      model_settings: [],
    } satisfies PinnedNodeInput)
  })

  test("a model's own settings are sent with the connection, and follow the model when it is renamed", async () => {
    const { sent } = serve({ check: VERTEX_CHECK })
    renderPage('?kind=vertex_openai')
    const user = userEvent.setup()

    await testVertex(user)
    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.5-pro')
    await user.click(screen.getByRole('button', { name: 'Test google/gemini-2.5-pro' }))
    expect(await screen.findByText('Answers · 410 ms')).toBeInTheDocument()

    await user.type(screen.getByRole('spinbutton', { name: 'Max output tokens for gemini-2.5-pro' }), '32000')
    await user.type(screen.getByRole('spinbutton', { name: 'Requests at a time for gemini-2.5-pro' }), '8')
    await user.click(screen.getByRole('switch', { name: 'gemini-2.5-pro switched on' }))
    // The name igni asks for it changes; what was typed for the model goes with it.
    await user.clear(screen.getByRole('textbox', { name: 'Name in igni' }))
    await user.type(screen.getByRole('textbox', { name: 'Name in igni' }), 'gemini-pro')

    await user.click(addButton())
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({
      models: ['gemini-pro'],
      model_ids: { 'gemini-pro': 'google/gemini-2.5-pro' },
      model_settings: [
        { model: 'gemini-pro', enabled: false, multimodal: null, max_output_tokens: 32000, max_concurrent: 8, prompt_cache_ttl: null },
      ],
    })
  })

  test("a model's settings that cannot be saved are said under it, and nothing is added", async () => {
    const { sent } = serve({ check: VERTEX_CHECK })
    renderPage('?kind=vertex_openai')
    const user = userEvent.setup()

    await testVertex(user)
    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.5-pro')
    await user.click(screen.getByRole('button', { name: 'Test google/gemini-2.5-pro' }))
    expect(await screen.findByText('Answers · 410 ms')).toBeInTheDocument()
    await user.type(screen.getByRole('spinbutton', { name: 'Requests at a time for gemini-2.5-pro' }), '500')

    await user.click(addButton())
    expect(await screen.findByText("Requests at a time for gemini-2.5-pro is a whole number from 1 to 64 (the connection's), or blank.")).toBeInTheDocument()
    expect(sent).toHaveLength(0)
  })

  test('a model not tested, or not passing, is added only when the person says to add it anyway', async () => {
    const { sent } = serve({ check: VERTEX_CHECK, answer: () => ({ outcome: 'not_found', status_code: 404, message: 'Publisher model not found.' }) })
    renderPage('?kind=vertex_openai')
    const user = userEvent.setup()

    await testVertex(user)
    await user.type(await screen.findByRole('textbox', { name: 'Model ID' }), 'google/gemini-9')
    await user.click(addButton())
    expect(await screen.findByText('Test this model first, or add it anyway.')).toBeInTheDocument()
    expect(sent).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Test google/gemini-9' }))
    expect(await screen.findByText('Vertex AI has no model by this ID')).toBeInTheDocument()
    expect(screen.getByText('Publisher model not found.')).toBeInTheDocument()
    await user.click(addButton())
    expect(await screen.findByText('This model did not pass its test. Fix it and test again, or add it anyway.')).toBeInTheDocument()
    expect(sent).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Add anyway' }))
    await user.click(addButton())
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].models).toEqual(['gemini-9'])
  })

  test.each([
    ['no_access', 'These credentials may not call it'],
    ['unreachable', 'Nothing answered'],
    ['other', 'Vertex AI answered 400'],
  ] as const)('a %s test says what went wrong', async (outcome, word) => {
    serve({ check: VERTEX_CHECK, answer: () => ({ outcome, status_code: outcome === 'other' ? 400 : null, message: 'From the provider.' }) })
    renderPage('?kind=vertex_openai')
    const user = userEvent.setup()

    await testVertex(user)
    await user.type(await screen.findByRole('textbox', { name: 'Model ID' }), 'google/x')
    await user.click(screen.getByRole('button', { name: 'Test google/x' }))
    expect(await screen.findByText(word)).toBeInTheDocument()
    expect(screen.getByText('From the provider.')).toBeInTheDocument()
  })

  test('credentials refused by a model test are said under them, and never added anyway', async () => {
    const { sent } = serve({
      check: { ...VERTEX_CHECK, credentials: 'not_checked' },
      answer: () => ({ outcome: 'bad_credentials', status_code: 401, message: 'Access denied due to invalid subscription key.' }),
    })
    renderPage('?kind=azure_openai')
    const user = userEvent.setup()

    await user.type(await screen.findByRole('textbox', { name: 'Endpoint' }), 'https://acme.openai.azure.com/openai/v1')
    await user.click(testButton())
    expect(await screen.findByText('Not checked yet')).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Deployment name' }), 'acme-gpt5')
    await user.click(screen.getByRole('button', { name: 'Test acme-gpt5' }))

    expect(await screen.findByText('The credentials were refused')).toBeInTheDocument()
    // The server's own identity has no key: the refusal shows under the method it signed with.
    expect(screen.getByRole('combobox', { name: /authentication/i })).toHaveAccessibleDescription(
      /refused these credentials when a model was tested\. Check them and test again\./,
    )
    expect(screen.queryByRole('button', { name: 'Add anyway' })).not.toBeInTheDocument()
    await user.click(addButton())
    expect(sent).toHaveLength(0)
  })

  test('Azure asks for each deployment by its name', async () => {
    serve({ check: { ...VERTEX_CHECK, detail: null } })
    renderPage('?kind=azure_openai')
    const user = userEvent.setup()

    await user.type(await screen.findByRole('textbox', { name: 'Endpoint' }), 'https://acme.openai.azure.com/openai/v1')
    await user.click(testButton())
    expect(await screen.findByRole('textbox', { name: 'Deployment name' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Model ID' })).not.toBeInTheDocument()
  })

  test('two models of one name are refused at the row', async () => {
    const { sent } = serve({ check: VERTEX_CHECK })
    renderPage('?kind=vertex_openai')
    const user = userEvent.setup()

    await testVertex(user)
    await user.type(await screen.findByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.5-pro')
    await user.click(screen.getByRole('button', { name: 'Test google/gemini-2.5-pro' }))
    await screen.findByText('Answers · 410 ms')
    await user.click(screen.getByRole('button', { name: 'Add another model' }))
    await user.type(screen.getAllByRole('textbox', { name: 'Model ID' })[1], 'publishers/gemini-2.5-pro')
    await user.click(screen.getByRole('button', { name: 'Test publishers/gemini-2.5-pro' }))
    await user.click(addButton())

    expect(await screen.findAllByText('Another model here is already called gemini-2.5-pro. Give this one a different name.')).not.toHaveLength(0)
    expect(sent).toHaveLength(0)
  })
})

describe('Who signs in, and for whom', () => {
  const WITH_IDENTITY: BackendKindInfo[] = AUTH_METHODS.map((row) => ({
    ...row,
    methods: row.methods.map((m: AuthMethodInfo) => ({ ...m, server_identity: ['ambient', 'managed_identity', 'impersonate', 'assume_role'].includes(m.method) })),
  }))

  test("an organisation admin is offered no method that signs as the server", async () => {
    server.use(http.get('/v1/portal/inference/auth-methods', () => HttpResponse.json(WITH_IDENTITY)))
    renderPage('?kind=bedrock')

    expect(await screen.findByRole('textbox', { name: 'Access key ID' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: /authentication/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/own identity|Role ARN/i)).not.toBeInTheDocument()
  })

  test("a missing setting or secret is said under its own field", async () => {
    server.use(http.get('/v1/portal/inference/auth-methods', () => HttpResponse.json(WITH_IDENTITY)))
    const { drafts } = serve()
    renderPage('?kind=bedrock')
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Test connection' }))
    expect(screen.getByRole('textbox', { name: 'Region' })).toHaveAccessibleDescription('Enter the region.')
    expect(screen.getByRole('textbox', { name: 'Access key ID' })).toHaveAccessibleDescription('Enter the access key ID.')
    expect(screen.getByLabelText('Secret access key')).toHaveAccessibleDescription(/Enter the secret access key\./)
    expect(drafts).toHaveLength(0)
  })

  test('OpenAI needs its key, and is sent at its own address', async () => {
    const { drafts } = serve({ check: { ...ANTHROPIC_CHECK, models: [{ id: 'gpt-5', display_name: null }] } })
    renderPage('?kind=openai')
    const user = userEvent.setup()

    expect(screen.queryByRole('textbox', { name: 'Address' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Test connection' }))
    expect(screen.getByLabelText('API key')).toHaveAccessibleDescription(/Enter the API key\./)
    await user.type(screen.getByLabelText('API key'), 'sk-proj-1')
    await user.click(testButton())
    await waitFor(() => expect(drafts).toEqual([{ kind: 'openai', base_url: 'https://api.openai.com/v1', auth: 'api_key', api_key: 'sk-proj-1' }]))
    expect(await screen.findByRole('checkbox', { name: /gpt-5/ })).not.toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('openai')
  })

  test("a super admin's connection for another organisation is added there, and opens there", async () => {
    signedInAs({ is_super_admin: true })
    const { sent } = serve()
    renderPage('?kind=own&org=org-b')
    const user = userEvent.setup()

    await testOwnServer(user)
    await user.click(await screen.findByRole('button', { name: 'Add connection' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].org_id).toBe('org-b')
    expect(await screen.findByTestId('landed')).toHaveTextContent('/inference/nodes/gpu-01-3f9a/edit?tab=models&org=org-b')
  })
})
