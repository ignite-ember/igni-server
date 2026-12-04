/**
 * EditNodePage — one connection's page, opened from its card.
 *
 * Settings save as they are left, with no Save button, but always whole:
 * the connection section saves only when focus leaves it and what it holds
 * would be accepted, so an address and its key never land half-applied.
 * A connection that cannot be saved from here says so rather than
 * offering a form that fails.
 */
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, test } from 'vitest'

import type { PinnedNode, PinnedNodeUpdate } from '../../types'
import { EditNodePage } from '../EditNodePage'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { chooseOption } from '../../test/chooseOption'

const STORED: PinnedNode = {
  node_id: 'gpu-01',
  base_url: 'http://gpu-01.internal:8000/v1',
  models: ['igni-1.0-27b', 'legal-review'],
  max_concurrent: 64,
  multimodal: false,
  enabled: true,
  has_api_key: true,
  kind: 'openai',
  region: null,
  project: null,
  model_ids: {},
  auth: 'api_key',
  auth_settings: {},
  has_credential: false,
}

const VERTEX: PinnedNode = {
  ...STORED,
  base_url:
    'https://europe-west4-aiplatform.googleapis.com/v1/projects/acme-ai/locations/europe-west4/endpoints/openapi',
  models: ['gemini-pro'],
  has_api_key: false,
  kind: 'vertex_openai',
  region: 'europe-west4',
  project: 'acme-ai',
  model_ids: { 'gemini-pro': 'google/gemini-2.5-pro' },
  auth: 'ambient',
  auth_settings: {},
  has_credential: false,
}

const BEDROCK: PinnedNode = {
  ...STORED,
  base_url: 'https://bedrock-runtime.eu-central-1.amazonaws.com',
  models: ['claude-opus-5-5'],
  has_api_key: false,
  kind: 'bedrock',
  region: 'eu-central-1',
  model_ids: {},
  auth: 'assume_role',
  auth_settings: { role_arn: 'arn:aws:iam::1:role/r' },
  has_credential: false,
}

const ANTHROPIC_GATEWAY: PinnedNode = {
  ...STORED,
  base_url: 'https://gateway.acme.internal',
  models: ['claude-opus-5-5'],
  has_api_key: true,
  kind: 'anthropic',
  region: null,
  model_ids: {},
  auth: 'api_key',
  auth_settings: {},
  has_credential: false,
}

const AZURE: PinnedNode = {
  ...STORED,
  base_url: 'https://acme.openai.azure.com/openai/v1',
  models: ['gpt-5'],
  has_api_key: false,
  kind: 'azure_openai',
  model_ids: { 'gpt-5': 'acme-gpt5' },
  auth: 'client_secret',
  auth_settings: { tenant_id: 'tenant-1', client_id: 'client-1' },
  has_credential: true,
}

function renderPage(nodeId = 'gpu-01') {
  return renderWithProviders(
    <Routes>
      <Route path="/inference/nodes/:nodeId/edit" element={<EditNodePage />} />
    </Routes>,
    { route: `/inference/nodes/${nodeId}/edit` },
  )
}

/** Leaves the connection section, which is when it saves. */
async function leave(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('heading', { level: 1 }))
}

function serveStored(overrides: Partial<PinnedNode> = {}) {
  server.use(http.get('/v1/portal/inference/nodes/gpu-01', () => HttpResponse.json({ ...STORED, ...overrides })))
}

/** Every PATCH the page sends, as the update it is. */
function capturePatch(answer: PinnedNode = STORED): PinnedNodeUpdate[] {
  const sent: PinnedNodeUpdate[] = []
  server.use(
    http.patch('/v1/portal/inference/nodes/gpu-01', async ({ request }) => {
      sent.push((await request.json()) as PinnedNodeUpdate)
      return HttpResponse.json(answer)
    }),
  )
  return sent
}

/** The signed-in account: a super admin unless a test says otherwise. */
function signedInAs(me: Record<string, unknown>) {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u', role: 'admin', org_id: 'org-a', organizations: [{ id: 'org-a' }], ...me }),
    ),
  )
}

describe('The node edit page', () => {
  beforeEach(() => signedInAs({ is_super_admin: true }))

  test('it loads the stored definition, not the live status', async () => {
    // `GET /inference` reports what the fleet is *doing* and carries no
    // `enabled` at all, so a form built from it would silently drop a
    // field on every save.
    serveStored()

    renderPage()

    expect(await screen.findByDisplayValue('http://gpu-01.internal:8000/v1')).toBeInTheDocument()
    expect(screen.getByDisplayValue('igni-1.0-27b, legal-review')).toBeInTheDocument()
    expect(screen.getByDisplayValue('64')).toBeInTheDocument()
  })

  test('nothing is written while typing; leaving the field saves it', async () => {
    serveStored()
    let patched = false
    server.use(
      http.patch('/v1/portal/inference/nodes/gpu-01', () => {
        patched = true
        return HttpResponse.json({})
      }),
    )

    renderPage()
    const user = userEvent.setup()

    await user.clear(await screen.findByDisplayValue('64'))
    await user.type(screen.getByRole('spinbutton', { name: 'Requests at a time' }), '8')

    expect(patched).toBe(false)
    await user.tab()
    await waitFor(() => expect(patched).toBe(true))
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('a switch saves at once, and every field goes with it', async () => {
    serveStored()
    const sent = capturePatch()

    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: 'Accepts images' }))

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      base_url: 'http://gpu-01.internal:8000/v1',
      models: ['igni-1.0-27b', 'legal-review'],
      max_concurrent: 64,
      multimodal: true,
      max_output_tokens: null,
      model_settings: [],
      enabled: true,
    })
  })

  test('a maximum output saves when left, and clearing it sends null for the family default', async () => {
    serveStored({ max_output_tokens: 20000 })
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    const field = await screen.findByRole('spinbutton', { name: 'Max output tokens' })
    expect(field).toHaveValue(20000)
    await user.clear(field)
    await user.type(field, '8000')
    await user.tab()
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].max_output_tokens).toBe(8000)

    await user.clear(field)
    await user.tab()
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1].max_output_tokens).toBeNull()
  })

  test('the Models table shows a row per model, its own values, and what each blank cell takes', async () => {
    serveStored({
      max_output_tokens: 64000,
      model_settings: [{ model: 'igni-1.0-27b', enabled: null, multimodal: null, max_output_tokens: 32000, max_concurrent: null }],
    })
    renderPage()

    const table = await screen.findByRole('table', { name: 'Models' })
    expect(within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual([
      'igni-1.0-27b',
      'legal-review',
    ])
    expect(screen.getByRole('spinbutton', { name: 'Max output tokens for igni-1.0-27b' })).toHaveValue(32000)
    const inherited = screen.getByRole('spinbutton', { name: 'Max output tokens for legal-review' })
    expect(inherited).toHaveValue(null)
    expect(inherited).toHaveAttribute('placeholder', '64000 (default)')
    expect(screen.getByRole('spinbutton', { name: 'Requests at a time for legal-review' })).toHaveAttribute(
      'placeholder',
      'default (64)',
    )
  })

  test("a model's number saves when left, and clearing it goes back to the connection's", async () => {
    serveStored({
      model_settings: [{ model: 'igni-1.0-27b', enabled: null, multimodal: null, max_output_tokens: 32000, max_concurrent: null }],
    })
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()
    const nulls = { enabled: null, multimodal: null, max_output_tokens: null, max_concurrent: null }

    await user.type(await screen.findByRole('spinbutton', { name: 'Requests at a time for legal-review' }), '4')
    expect(sent).toHaveLength(0)
    await user.tab()
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].model_settings).toEqual([
      { ...nulls, model: 'igni-1.0-27b', max_output_tokens: 32000 },
      { ...nulls, model: 'legal-review', max_concurrent: 4 },
    ])

    await user.clear(screen.getByRole('spinbutton', { name: 'Max output tokens for igni-1.0-27b' }))
    await user.tab()
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1].model_settings).toEqual([{ ...nulls, model: 'legal-review', max_concurrent: 4 }])
  })

  test("a model's switches save at once, and one set back to the connection's follows it again", async () => {
    serveStored({ multimodal: true })
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()
    const nulls = { enabled: null, multimodal: null, max_output_tokens: null, max_concurrent: null }

    const enabled = await screen.findByRole('switch', { name: 'legal-review enabled' })
    const images = screen.getByRole('switch', { name: 'legal-review accepts images' })
    expect(images).toBeChecked()
    await user.click(enabled)
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].model_settings).toEqual([{ ...nulls, model: 'legal-review', enabled: false }])

    await user.click(images)
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1].model_settings).toEqual([{ ...nulls, model: 'legal-review', enabled: false, multimodal: false }])

    await user.click(enabled)
    await user.click(images)
    await waitFor(() => expect(sent).toHaveLength(4))
    expect(sent[3].model_settings).toEqual([])
  })

  test("a model's number past the connection's is refused, naming the model, and not sent", async () => {
    serveStored({ max_concurrent: 8 })
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.type(await screen.findByRole('spinbutton', { name: 'Requests at a time for legal-review' }), '9')
    await user.tab()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Requests at a time for legal-review is a whole number from 1 to 8 (the connection's), or blank.",
    )
    expect(sent).toHaveLength(0)
  })

  test('a blank API key leaves the stored one alone', async () => {
    // The API treats an empty string as "clear it", and this page never
    // receives the key back — so sending it unconditionally would wipe
    // the credential on every edit of anything else.
    serveStored()
    const sent = capturePatch()

    renderPage()
    const user = userEvent.setup()

    await user.type(await screen.findByRole('textbox', { name: /^models/i }), ', third')
    await leave(user)

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).not.toHaveProperty('api_key')
  })

  test('a key that was typed is sent', async () => {
    serveStored()
    const sent = capturePatch()

    renderPage()
    const user = userEvent.setup()

    await user.type(await screen.findByLabelText('API key'), 'a-new-key')
    await leave(user)

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].api_key).toBe('a-new-key')
    // Sent once: the field empties, and leaving again sends nothing.
    await waitFor(() => expect(screen.getByLabelText('API key')).toHaveValue(''))
    await user.click(screen.getByLabelText('API key'))
    await leave(user)
    expect(sent).toHaveLength(1)
  })

  test('an address without a scheme is refused before the round trip', async () => {
    serveStored()

    renderPage()
    const user = userEvent.setup()

    const address = await screen.findByDisplayValue('http://gpu-01.internal:8000/v1')
    await user.clear(address)
    await user.type(address, 'gpu-01.internal:8000')
    await leave(user)

    expect(await screen.findByText(/http:\/\/ or https:\/\//i)).toBeInTheDocument()
  })

  test('a refused save says why, with the reason the server gave', async () => {
    serveStored()
    server.use(
      http.patch('/v1/portal/inference/nodes/gpu-01', () =>
        HttpResponse.json({ detail: 'That address is already taken by a configured node' }, { status: 409 }),
      ),
    )

    renderPage()
    const user = userEvent.setup()

    await user.type(await screen.findByRole('textbox', { name: /^models/i }), ', third')
    await leave(user)

    expect(await screen.findByText(/already taken by a configured node/i)).toBeInTheDocument()
  })

  test('a node defined elsewhere says so instead of showing a form', async () => {
    // The API answers 404 for a registered or statically-configured
    // node, because its definition lives in the cluster or the config
    // file. A form that cannot save is worse than no form.
    server.use(
      http.get('/v1/portal/inference/nodes/gpu-registered', () =>
        HttpResponse.json({ detail: 'not added here' }, { status: 404 }),
      ),
    )

    renderPage('gpu-registered')

    expect(await screen.findByText(/cannot be changed here/i)).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /address/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
  })

  test('the breadcrumb leads back to the connections, and the h1 is its name', async () => {
    serveStored()

    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'gpu-01' })).toBeInTheDocument()
    const crumb = await screen.findByRole('link', { name: 'Model connections' })
    expect(crumb).toHaveAttribute('href', '/inference')
  })

  test('a connection added under a name is titled, labelled and removed by the name, never its generated id', async () => {
    const id = 'gpu-01-3f9a1c2e'
    server.use(http.get(`/v1/portal/inference/nodes/${id}`, () => HttpResponse.json({ ...STORED, node_id: id, name: 'gpu-01' })))
    let removed = false
    server.use(http.delete(`/v1/portal/inference/nodes/${id}`, () => { removed = true; return new HttpResponse(null, { status: 204 }) }))
    renderPage(id)
    const user = userEvent.setup()

    expect(await screen.findByRole('heading', { level: 1, name: 'gpu-01' })).toBeInTheDocument()
    expect(screen.queryByText(/3f9a1c2e/)).toBeNull()
    await waitFor(() => expect(document.title).toContain('gpu-01'))
    expect(document.title).not.toContain('3f9a1c2e')
    await user.click(await screen.findByRole('button', { name: 'Remove gpu-01' }))
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName('Remove gpu-01?')
    await user.click(screen.getByRole('button', { name: 'Remove connection' }))
    await waitFor(() => expect(removed).toBe(true))
  })

  test('a super admin chooses the organisations a shared connection serves', async () => {
    serveStored({ scope: 'shared', owner_org_id: null, available_to: 'all', available_org_ids: [] })
    server.use(
      http.get('/v1/portal/deployment/organizations', () =>
        HttpResponse.json([
          { id: 'org-a', slug: 'a', display_name: 'Acme', domains: [], members: 1 },
          { id: 'org-b', slug: 'b', display_name: 'Beta', domains: [], members: 1 },
        ]),
      ),
    )
    const sent = capturePatch({ ...STORED, available_to: 'chosen', available_org_ids: ['org-b'] })
    const user = userEvent.setup()
    renderPage()

    const section = await screen.findByRole('region', { name: 'Available to' })
    await user.click(within(section).getByRole('radio', { name: /Chosen organisations/ }))
    await user.click(await within(section).findByRole('checkbox', { name: 'Beta' }))
    await user.click(within(section).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(sent).toEqual([{ available_to: 'chosen', org_ids: ['org-b'] }]))
  })

  test("an organisation's own connection has no organisation choice", async () => {
    serveStored({ scope: 'organization', owner_org_id: 'org-a' })
    renderPage()

    expect(await screen.findByRole('region', { name: 'Capacity' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Available to' })).toBeNull()
  })

  test('an org admin is told a narrowed shared connection is shared with chosen organisations', async () => {
    signedInAs({ is_super_admin: false })
    serveStored({ scope: 'shared', owner_org_id: null, available_to: 'chosen', available_org_ids: [] })
    renderPage()

    expect(await screen.findByText(/Shared with your organisation and others the super admin chose/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Available to' })).toBeNull()
  })

  describe('a cloud backend', () => {
    test('shows its method and settings, and says the secret is stored without showing it', async () => {
      serveStored(AZURE)
      renderPage()

      expect(await screen.findByDisplayValue('tenant-1')).toBeInTheDocument()
      expect(screen.getByDisplayValue('client-1')).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: /authentication/i })).toHaveTextContent('App registration (client secret)')
      expect(screen.getByPlaceholderText(/stored — leave blank to keep it/i)).toHaveValue('')
      expect(screen.getByDisplayValue('gpt-5 = acme-gpt5')).toBeInTheDocument()
    })

    test('saving without a new secret keeps the stored one', async () => {
      serveStored(AZURE)
      const sent = capturePatch(AZURE)
      renderPage()
      const user = userEvent.setup()

      await user.type(await screen.findByRole('textbox', { name: /^models/i }), ', gpt-5-mini')
      await leave(user)

      await waitFor(() => expect(sent).toHaveLength(1))
      expect(sent[0]).toMatchObject({
        auth: 'client_secret',
        auth_settings: { tenant_id: 'tenant-1', client_id: 'client-1' },
        model_ids: { 'gpt-5': 'acme-gpt5' },
      })
      expect(sent[0]).not.toHaveProperty('credential')
    })

    test('switching to a managed identity sends it with only its own setting', async () => {
      serveStored(AZURE)
      const sent = capturePatch(AZURE)
      renderPage()
      const user = userEvent.setup()

      await chooseOption(
        await screen.findByRole('combobox', { name: /authentication/i }), /user-assigned managed identity/i)
      await user.type(screen.getByRole('textbox', { name: /client id/i }), 'uami-1')
      await leave(user)

      await waitFor(() => expect(sent).toHaveLength(1))
      expect(sent[0]).toMatchObject({ auth: 'managed_identity', auth_settings: { client_id: 'uami-1' } })
    })

    test('a method whose secret is not stored yet is not saved without it', async () => {
      serveStored({ ...AZURE, auth: 'ambient', auth_settings: {}, has_credential: false })
      const sent = capturePatch(AZURE)
      renderPage()
      const user = userEvent.setup()

      await chooseOption(
        await screen.findByRole('combobox', { name: /authentication/i }), /client secret/i)
      await user.type(screen.getByRole('textbox', { name: /tenant id/i }), 't')
      await user.type(screen.getByRole('textbox', { name: /client id/i }), 'c')
      await leave(user)

      expect(await screen.findByText(/needs every field/i)).toBeInTheDocument()
      expect(sent).toHaveLength(0)
    })
    test('a Vertex backend edits its project and region, and sends no address', async () => {
      serveStored(VERTEX)
      const sent = capturePatch(VERTEX)
      renderPage()
      const user = userEvent.setup()

      const region = await screen.findByRole('textbox', { name: /region/i })
      expect(screen.getByRole('textbox', { name: /project/i })).toHaveValue('acme-ai')
      await user.clear(region)
      await user.type(region, 'us-central1')
      await leave(user)

      await waitFor(() => expect(sent).toHaveLength(1))
      expect(sent[0]).toEqual({
        project: 'acme-ai',
        region: 'us-central1',
        models: ['gemini-pro'],
        model_ids: { 'gemini-pro': 'google/gemini-2.5-pro' },
        max_concurrent: 64,
        multimodal: false,
        max_output_tokens: null,
        model_settings: [],
        enabled: true,
        auth: 'ambient',
        auth_settings: {},
      } satisfies PinnedNodeUpdate)
    })

    test('a Vertex backend without its region is refused before the round trip', async () => {
      serveStored(VERTEX)
      const sent = capturePatch(VERTEX)
      renderPage()
      const user = userEvent.setup()

      await user.clear(await screen.findByRole('textbox', { name: /region/i }))
      await leave(user)

      expect(await screen.findByText('Google Vertex AI needs its project and region.')).toBeInTheDocument()
      expect(sent).toHaveLength(0)
    })
  })

  test("clearing an Anthropic gateway's address sends it empty, for Anthropic's own API", async () => {
    serveStored(ANTHROPIC_GATEWAY)
    const sent = capturePatch(ANTHROPIC_GATEWAY)
    renderPage()
    const user = userEvent.setup()

    await user.clear(await screen.findByRole('textbox', { name: /endpoint/i }))
    await leave(user)

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      base_url: '',
      models: ['claude-opus-5-5'],
      model_ids: {},
      max_concurrent: 64,
      multimodal: false,
      max_output_tokens: null,
      model_settings: [],
      enabled: true,
      auth: 'api_key',
      auth_settings: {},
    } satisfies PinnedNodeUpdate)
  })

  test('a Bedrock backend edits its region and its role, and sends no address', async () => {
    serveStored(BEDROCK)
    const sent = capturePatch(BEDROCK)
    renderPage()
    const user = userEvent.setup()

    const region = await screen.findByRole('textbox', { name: /region/i })
    await user.clear(region)
    await user.type(region, 'us-east-1')
    await user.type(screen.getByRole('textbox', { name: /external id/i }), 'ext-1')
    await leave(user)

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      region: 'us-east-1',
      models: ['claude-opus-5-5'],
      model_ids: {},
      max_concurrent: 64,
      multimodal: false,
      max_output_tokens: null,
      model_settings: [],
      enabled: true,
      auth: 'assume_role',
      auth_settings: { role_arn: 'arn:aws:iam::1:role/r', external_id: 'ext-1' },
    } satisfies PinnedNodeUpdate)
  })

  test('a node that will not load for another reason says so, not that it is defined elsewhere', async () => {
    server.use(
      http.get('/v1/portal/inference/nodes/gpu-01', () =>
        HttpResponse.json({ detail: 'The database is not answering.' }, { status: 500 }),
      ),
    )

    renderPage()

    expect(await screen.findByText('The connection could not be loaded')).toBeInTheDocument()
    expect(screen.getByText('The database is not answering.')).toBeInTheDocument()
    expect(screen.queryByText(/cannot be changed here/i)).not.toBeInTheDocument()
  })

  describe('what it is doing now', () => {
    function serveLive(overrides: Record<string, unknown> = {}, me = { is_super_admin: true }) {
      server.use(
        http.get('/v1/portal/inference', () =>
          HttpResponse.json({
            nodes: [
              {
                id: 'gpu-01', base_url: 'http://gpu-01.internal:8000/v1', kind: 'openai', models: ['igni-1.0-27b'],
                multimodal: false, source: 'pinned', in_flight: 3, max_concurrent: 4, utilization: 0.75,
                health: { state: 'unreachable', detail: 'No response within 3s', latency_ms: null },
                metrics: { running: 5, waiting: 2, kv_cache_percent: 40, prefix_cache_hit_percent: 60, preemptions: 1 },
                last_seen_seconds_ago: null, registered_at: null, drain: null, ...overrides,
              },
            ],
            total_in_flight: 3, total_capacity: 4, utilization: 0.75, registration_enabled: false, heartbeat_interval_seconds: 60,
          }),
        ),
        http.get('/v1/portal/me', () => HttpResponse.json({ user_id: 'u', organizations: [{ id: 'o' }], ...me })),
      )
    }

    test('the state is a chip, the failure says why, and the meters carry their numbers', async () => {
      serveStored()
      serveLive()
      renderPage()

      expect(await screen.findByText('Failed')).toBeInTheDocument()
      expect(screen.getByText('No response within 3s')).toBeInTheDocument()
      const bar = screen.getByRole('progressbar', { name: 'Sent by igni: 3 of 4' })
      expect(bar).toHaveAttribute('aria-valuenow', '75')
      expect(bar).toHaveClass('meter-fill--attention')
      // The server's own count disagrees with igni's, which is called out.
      expect(screen.getByRole('progressbar', { name: 'Running on the server: 5 of 4' })).toHaveClass('meter-fill--attention')
      expect(screen.getByText(/something else uses this server/)).toBeInTheDocument()
      expect(screen.getByText('2 requests, piling up where igni cannot balance them')).toBeInTheDocument()
    })

    test('stopping it serving asks first and names every organisation', async () => {
      serveStored()
      serveLive({ health: { state: 'healthy', detail: null, latency_ms: 5 } })
      let drained = false
      server.use(http.post('/v1/portal/inference/nodes/gpu-01/drain', () => { drained = true; return HttpResponse.json({}) }))
      renderPage()
      const user = userEvent.setup()

      await user.click(await screen.findByRole('switch', { name: 'Stop serving gpu-01' }))
      const dialog = screen.getByRole('alertdialog')
      expect(dialog).toHaveTextContent("Every organisation's requests go to the other connections instead.")
      expect(dialog).toHaveTextContent('3 requests running now will finish.')
      expect(drained).toBe(false)
      await user.click(within(dialog).getByRole('button', { name: 'Stop serving' }))
      await waitFor(() => expect(drained).toBe(true))
    })

    test('resuming does not ask, and says who stopped it', async () => {
      serveStored()
      serveLive({ drain: { by: 'u', by_email: 'admin@example.com', at: '2026-11-30T10:00:00Z', reason: 'firmware update' } })
      let resumed = false
      server.use(http.delete('/v1/portal/inference/nodes/gpu-01/drain', () => { resumed = true; return HttpResponse.json({}) }))
      renderPage()
      const user = userEvent.setup()

      expect(await screen.findByText(/admin@example.com.*firmware update/)).toBeInTheDocument()
      expect(screen.getByText('Not serving')).toBeInTheDocument()
      await user.click(screen.getByRole('switch', { name: 'Resume gpu-01' }))
      await waitFor(() => expect(resumed).toBe(true))
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    test('someone who is not a super admin sees whether it serves, not the switch', async () => {
      serveStored()
      serveLive({}, { is_super_admin: false })
      renderPage()

      expect(await screen.findByText('Send requests here')).toBeInTheDocument()
      expect(screen.queryByRole('switch', { name: /Stop serving/ })).not.toBeInTheDocument()
    })
  })

  test('turning it off asks first, and Cancel sends nothing', async () => {
    serveStored()
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('switch', { name: 'Enabled' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('No organisation on this server gets answers from it')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(sent).toHaveLength(0)

    await user.click(screen.getByRole('switch', { name: 'Enabled' }))
    await user.click(screen.getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].enabled).toBe(false)
  })

  test('a count that is not a whole number says so and is not sent', async () => {
    serveStored()
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.clear(await screen.findByRole('spinbutton', { name: 'Requests at a time' }))
    await user.type(screen.getByRole('spinbutton', { name: 'Requests at a time' }), '0')
    await user.tab()

    expect(screen.getByText('Enter a whole number of at least 1.')).toBeInTheDocument()
    expect(sent).toHaveLength(0)
  })

  test('leaving without a change sends nothing', async () => {
    serveStored()
    const sent = capturePatch()
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('textbox', { name: /^models/i }))
    await leave(user)
    expect(sent).toHaveLength(0)
  })

  test('removing asks first, names every organisation, then removes', async () => {
    serveStored()
    let removed = false
    server.use(http.delete('/v1/portal/inference/nodes/gpu-01', () => { removed = true; return new HttpResponse(null, { status: 204 }) }))
    renderPage()
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: 'Remove gpu-01' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Every organisation on this server stops getting answers from it')
    expect(removed).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Remove connection' }))
    await waitFor(() => expect(removed).toBe(true))
  })
})


describe('An organisation admin on a connection page', () => {
  function serveLiveOf(scope: 'shared' | 'organization') {
    server.use(
      http.get('/v1/portal/inference', () =>
        HttpResponse.json({
          nodes: [
            {
              id: 'gpu-01', base_url: 'http://gpu-01.internal:8000/v1', kind: 'openai', models: ['igni-1.0-27b'],
              multimodal: false, source: 'pinned', in_flight: 0, max_concurrent: 4, utilization: 0,
              health: { state: 'healthy', detail: null, latency_ms: 5 }, metrics: null, last_seen_seconds_ago: null,
              registered_at: null, drain: null, scope, owner_org_id: scope === 'organization' ? 'org-a' : null,
            },
          ],
          total_in_flight: 0, total_capacity: 4, utilization: 0, registration_enabled: false, heartbeat_interval_seconds: 60,
        }),
      ),
    )
  }

  beforeEach(() => signedInAs({ is_super_admin: false }))

  test('its own connection can be changed and stopped, and leads back to Models', async () => {
    serveStored({ scope: 'organization', owner_org_id: 'org-a' })
    serveLiveOf('organization')
    renderPage()
    const user = userEvent.setup()

    expect(await screen.findByDisplayValue('http://gpu-01.internal:8000/v1')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Models' })).toHaveAttribute('href', '/models')
    expect(screen.getByText('This organisation')).toBeInTheDocument()
    await user.click(await screen.findByRole('switch', { name: 'Stop serving gpu-01' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Your organisation’s requests go to its other connections')
  })

  test('a shared connection is shown, not offered for change', async () => {
    serveStored({ scope: 'shared', owner_org_id: null })
    serveLiveOf('shared')
    renderPage()

    expect(await screen.findByText(/only a super admin can change it/)).toBeInTheDocument()
    expect(screen.queryByDisplayValue('http://gpu-01.internal:8000/v1')).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /Stop serving/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument()
  })

  test("a shared connection's models are shown read-only, with what each takes", async () => {
    serveStored({
      scope: 'shared',
      owner_org_id: null,
      model_settings: [{ model: 'legal-review', enabled: false, multimodal: null, max_output_tokens: 4096, max_concurrent: null }],
    })
    serveLiveOf('shared')
    renderPage()

    const table = await screen.findByRole('table', { name: 'Models' })
    const [, first, second] = within(table).getAllByRole('row')
    expect(within(first).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'igni-1.0-27b',
      'On',
      'No',
      'family default',
      'default (64)',
    ])
    expect(within(second).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'legal-review',
      'Off',
      'No',
      '4096',
      'default (64)',
    ])
    expect(within(table).queryByRole('switch')).not.toBeInTheDocument()
    expect(within(table).queryByRole('spinbutton')).not.toBeInTheDocument()
  })
})
