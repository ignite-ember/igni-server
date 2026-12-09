/**
 * Adding a model to a saved connection from its Models tab: a model the
 * provider's listing does not show (or a provider that does not list at
 * all), added by its ID, tested with the connection's stored credentials,
 * and added only when the test passed or the person said to add it anyway.
 */
import { http, HttpResponse } from 'msw'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, test } from 'vitest'

import type { ModelTestResult, PinnedNode, PinnedNodeUpdate } from '../../types'
import { EditNodePage } from '../EditNodePage'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'

const VERTEX: PinnedNode = {
  node_id: 'vertex-1',
  name: 'vertex-eu',
  base_url: 'https://europe-west4-aiplatform.googleapis.com/v1/projects/acme/locations/europe-west4/endpoints/openapi',
  models: ['gemini-2.5-pro'],
  discovered_models: null,
  max_concurrent: 16,
  multimodal: false,
  model_settings: [{ model: 'gemini-2.5-pro', enabled: null, multimodal: true, max_output_tokens: null, max_concurrent: null, prompt_cache_ttl: null }],
  enabled: true,
  has_api_key: false,
  kind: 'vertex_openai',
  region: 'europe-west4',
  project: 'acme',
  model_ids: { 'gemini-2.5-pro': 'google/gemini-2.5-pro' },
  auth: 'service_account_key',
  auth_settings: {},
  has_credential: true,
  scope: 'organization',
  owner_org_id: 'org-a',
}

function renderPage(query = '') {
  return renderWithProviders(
    <Routes>
      <Route path="/inference/nodes/:nodeId/edit" element={<EditNodePage />} />
    </Routes>,
    { route: `/inference/nodes/vertex-1/edit${query}` },
  )
}

function signedInAs(me: Record<string, unknown>) {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u', role: 'admin', org_id: 'org-a', org_display_name: 'Acme', organizations: [{ id: 'org-a' }], ...me }),
    ),
  )
}

/** Every model test asked (with its query), every PATCH sent, and the stored connection as each PATCH left it. */
function serve(answer: (model: string) => Partial<ModelTestResult>) {
  const tested: { model: string; orgId: string | null }[] = []
  const sent: PinnedNodeUpdate[] = []
  let stored: PinnedNode = VERTEX
  server.use(
    http.get('/v1/portal/inference/nodes/vertex-1', () => HttpResponse.json(stored)),
    http.post('/v1/portal/inference/nodes/vertex-1/models/test', async ({ request }) => {
      const { model } = (await request.json()) as { model: string }
      tested.push({ model, orgId: new URL(request.url).searchParams.get('org_id') })
      return HttpResponse.json({ model, outcome: 'ok', latency_ms: 300, status_code: 200, message: null, ...answer(model) })
    }),
    http.patch('/v1/portal/inference/nodes/vertex-1', async ({ request }) => {
      const body = (await request.json()) as PinnedNodeUpdate
      sent.push(body)
      stored = { ...stored, ...body }
      return HttpResponse.json(stored)
    }),
  )
  return { tested, sent, stored: () => stored }
}

async function openAddModel() {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Add model' }))
  return user
}

describe('Add model on a saved connection', () => {
  beforeEach(() => signedInAs({ is_super_admin: false }))

  test('a model that answers its test is added by its name, mapped to its ID, and nothing else changes', async () => {
    const { tested, sent } = serve(() => ({}))
    renderPage()
    const user = await openAddModel()

    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.5-flash')
    expect(screen.getByRole('textbox', { name: 'Name in igni' })).toHaveValue('gemini-2.5-flash')
    await user.click(screen.getByRole('button', { name: 'Test google/gemini-2.5-flash' }))
    expect(await screen.findByText('Answers · 300 ms')).toBeInTheDocument()
    expect(tested).toEqual([{ model: 'google/gemini-2.5-flash', orgId: null }])

    await user.click(screen.getAllByRole('button', { name: 'Add model' }).at(-1)!)
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      models: ['gemini-2.5-pro', 'gemini-2.5-flash'],
      model_settings: VERTEX.model_settings,
      model_ids: { 'gemini-2.5-pro': 'google/gemini-2.5-pro', 'gemini-2.5-flash': 'google/gemini-2.5-flash' },
    })
    expect(await screen.findByText('gemini-2.5-flash added')).toBeInTheDocument()
  })

  test('a model added here is still served after the connection itself is saved', async () => {
    const { sent, stored } = serve(() => ({}))
    renderPage()
    const user = await openAddModel()

    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.5-flash')
    await user.click(screen.getByRole('button', { name: 'Test google/gemini-2.5-flash' }))
    expect(await screen.findByText('Answers · 300 ms')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Add model' }).at(-1)!)
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(stored().models).toEqual(['gemini-2.5-pro', 'gemini-2.5-flash'])

    // The connection's own settings are saved from the Connection tab. That save
    // knows nothing about its models, so it cannot undo what was just added.
    await user.click(screen.getByRole('button', { name: 'Connection' }))
    const region = await screen.findByRole('textbox', { name: /region/i })
    await user.clear(region)
    await user.type(region, 'us-central1')
    await user.click(screen.getByRole('heading', { level: 1 }))

    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toMatchObject({ region: 'us-central1' })
    expect(sent[1]).not.toHaveProperty('models')
    expect(sent[1]).not.toHaveProperty('model_settings')
    expect(sent[1]).not.toHaveProperty('model_ids')
    expect(stored().models).toEqual(['gemini-2.5-pro', 'gemini-2.5-flash'])
    expect(stored().model_ids).toEqual({ 'gemini-2.5-pro': 'google/gemini-2.5-pro', 'gemini-2.5-flash': 'google/gemini-2.5-flash' })
  })

  test('an untested model is not added until it is tested or added anyway', async () => {
    const { tested, sent } = serve(() => ({}))
    renderPage()
    const user = await openAddModel()

    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.0')
    await user.click(screen.getAllByRole('button', { name: 'Add model' }).at(-1)!)
    expect(await screen.findByText('Test this model first, or add it anyway.')).toBeInTheDocument()
    expect(sent).toHaveLength(0)
    expect(tested).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Add anyway' }))
    expect(screen.getByText('Added without a passing test.')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Add model' }).at(-1)!)
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].models).toEqual(['gemini-2.5-pro', 'gemini-2.0'])
  })

  test.each([
    ['not_found', 404, 'Vertex AI has no model by this ID', 'Check the ID, and that the model is enabled for the project in Model Garden.'],
    ['no_access', 403, 'These credentials may not call it', 'Give the identity the Vertex AI User role, and enable the model for the project.'],
  ] as const)('a %s test says what went wrong, the provider’s own words and the fix, and may be added anyway', async (outcome, code, word, fix) => {
    serve(() => ({ outcome, status_code: code, message: 'Publisher model was not found or your project does not have access to it.' }))
    renderPage()
    const user = await openAddModel()

    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/nope')
    await user.click(screen.getByRole('button', { name: 'Test google/nope' }))
    expect(await screen.findByText(word)).toBeInTheDocument()
    expect(screen.getByText('Publisher model was not found or your project does not have access to it.')).toBeInTheDocument()
    expect(screen.getByText(fix)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add anyway' })).toBeInTheDocument()
  })

  test('refused credentials are never added anyway', async () => {
    const { sent } = serve(() => ({ outcome: 'bad_credentials', status_code: 401, message: 'Invalid JWT signature.' }))
    renderPage()
    const user = await openAddModel()

    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.5-flash')
    await user.click(screen.getByRole('button', { name: 'Test google/gemini-2.5-flash' }))
    expect(await screen.findByText('The credentials were refused')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add anyway' })).not.toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Add model' }).at(-1)!)
    expect(await screen.findByText(/refused the credentials, so this model cannot be added/)).toBeInTheDocument()
    expect(sent).toHaveLength(0)
  })

  test('a model already on the connection is not added twice', async () => {
    const { sent } = serve(() => ({}))
    renderPage()
    const user = await openAddModel()

    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.5-pro')
    await user.click(screen.getAllByRole('button', { name: 'Add model' }).at(-1)!)
    expect(await screen.findByText('gemini-2.5-pro is already on this connection.')).toBeInTheDocument()
    expect(sent).toHaveLength(0)
  })

  test("a super admin's test of another organisation's connection names that organisation", async () => {
    signedInAs({ is_super_admin: true, org_id: 'org-z' })
    const { tested } = serve(() => ({}))
    renderPage('?org=org-a')
    const user = await openAddModel()

    await user.type(screen.getByRole('textbox', { name: 'Model ID' }), 'google/gemini-2.5-flash')
    await user.click(screen.getByRole('button', { name: 'Test google/gemini-2.5-flash' }))
    await waitFor(() => expect(tested).toEqual([{ model: 'google/gemini-2.5-flash', orgId: 'org-a' }]))
  })
})
