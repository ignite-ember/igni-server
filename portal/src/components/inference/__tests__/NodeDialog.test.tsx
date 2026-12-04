/**
 * NodeDialog — adding a cloud backend.
 *
 * A cloud has no node to ask what it serves, and signs in its own way: the
 * dialog offers the methods the server's own table lists for the kind, asks
 * for exactly what the chosen one needs, and sends exactly that — no setting
 * of another method, no secret that was not typed.
 */
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import type { PinnedNodeInput } from '../../../types'
import { NodeDialog } from '../NodeDialog'
import { chooseOption, optionsOf } from '../../../test/chooseOption'

function captureAdd(): PinnedNodeInput[] {
  const sent: PinnedNodeInput[] = []
  server.use(
    http.post('/v1/portal/inference/nodes', async ({ request }) => {
      sent.push((await request.json()) as PinnedNodeInput)
      return HttpResponse.json({}, { status: 201 })
    }),
  )
  return sent
}

async function openAs(kind: RegExp) {
  const user = userEvent.setup()
  renderWithProviders(<NodeDialog onClose={vi.fn()} />)
  await chooseOption(
    screen.getByRole('combobox', { name: /provider$/i }), kind)
  return user
}

/** Add is never greyed out: pressing it too early says what is missing, and sends nothing. */
async function refusedAt(user: ReturnType<typeof userEvent.setup>) {
  await user.click(submit())
  expect(await screen.findByRole('alert')).toBeInTheDocument()
}

function submit() {
  return screen.getByRole('button', { name: /add connection/i })
}

describe('Adding a cloud backend', () => {
  test('an Azure backend with a user-assigned managed identity sends its client ID and no secret', async () => {
    const sent = captureAdd()
    const user = await openAs(/azure openai/i)

    await user.type(screen.getByRole('textbox', { name: /endpoint/i }), 'https://acme.openai.azure.com/openai/v1')
    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'gpt-5')
    await user.type(screen.getByRole('textbox', { name: /provider/i }), 'gpt-5 = acme-gpt5')
    await chooseOption(
      screen.getByRole('combobox', { name: /authentication/i }), /user-assigned managed identity/i)
    await refusedAt(user)
    await user.type(screen.getByRole('textbox', { name: /client id/i }), 'uami-1')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'azure-eu')
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      node_id: 'azure-eu',
      kind: 'azure_openai',
      base_url: 'https://acme.openai.azure.com/openai/v1',
      models: ['gpt-5'],
      model_ids: { 'gpt-5': 'acme-gpt5' },
      max_concurrent: 64,
      multimodal: false,
      auth: 'managed_identity',
      auth_settings: { client_id: 'uami-1' },
    } satisfies PinnedNodeInput)
  })

  test('Add says what is missing, and a provider-name line it cannot read keeps it refused', async () => {
    const sent = captureAdd()
    const user = await openAs(/azure openai/i)

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.click(submit())
    expect(screen.getByText('The address has to start with http:// or https://')).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: /endpoint/i }), 'https://acme.openai.azure.com/openai/v1')
    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'gpt-5')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'azure-eu')
    await user.type(screen.getByRole('textbox', { name: /provider/i }), 'gpt-5: acme-gpt5')

    expect(
      screen.getByText('Each provider name is a line "name = provider-name", and this is not: gpt-5: acme-gpt5'),
    ).toBeInTheDocument()
    await refusedAt(user)
    expect(sent).toHaveLength(0)
  })

  test("Azure offers every method the server lists, the server's own identity first", async () => {
    await openAs(/azure openai/i)

    const options = await optionsOf(screen.getByRole('combobox', { name: /authentication/i }))
    expect(options.map((o) => o.textContent)).toEqual([
      "The server's own identity",
      'User-assigned managed identity',
      'App registration (client secret)',
      'API key',
    ])
  })

  test('a Vertex backend asks for its project and region, and its key goes as the credential', async () => {
    const sent = captureAdd()
    const user = await openAs(/^google vertex ai$/i)

    expect(screen.queryByRole('textbox', { name: /endpoint/i })).not.toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: /project/i }), 'acme-ai')
    await user.type(screen.getByRole('textbox', { name: /region/i }), 'europe-west4')
    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'gemini-pro')
    await chooseOption(
      screen.getByRole('combobox', { name: /authentication/i }), /service-account key/i)
    await refusedAt(user)
    await user.click(screen.getByRole('textbox', { name: /service-account key/i }))
    await user.paste('{"type": "service_account"}')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'vertex-eu')
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      node_id: 'vertex-eu',
      kind: 'vertex_openai',
      project: 'acme-ai',
      region: 'europe-west4',
      models: ['gemini-pro'],
      model_ids: {},
      max_concurrent: 64,
      multimodal: false,
      auth: 'service_account_key',
      auth_settings: {},
      credential: '{"type": "service_account"}',
    } satisfies PinnedNodeInput)
  })

  test("the server's own identity needs nothing more, and sends no secret", async () => {
    const sent = captureAdd()
    const user = await openAs(/^google vertex ai$/i)

    await user.type(screen.getByRole('textbox', { name: /project/i }), 'acme-ai')
    await user.type(screen.getByRole('textbox', { name: /region/i }), 'global')
    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'gemini-pro')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'vertex-global')
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      node_id: 'vertex-global',
      kind: 'vertex_openai',
      project: 'acme-ai',
      region: 'global',
      models: ['gemini-pro'],
      model_ids: {},
      max_concurrent: 64,
      multimodal: false,
      auth: 'ambient',
      auth_settings: {},
    } satisfies PinnedNodeInput)
  })

  test('a methods table that fails to load is said, and only a GPU node is offered', async () => {
    server.use(http.get('/v1/portal/inference/auth-methods', () => HttpResponse.json({}, { status: 500 })))
    renderWithProviders(<NodeDialog onClose={vi.fn()} />)

    expect(await screen.findByText(/cloud providers are unavailable/i)).toBeInTheDocument()
    const kinds = await optionsOf(screen.getByRole('combobox', { name: /provider$/i }))
    expect(kinds.map((o) => o.textContent)).toEqual(['Your own GPU server or an OpenAI-compatible API'])
  })
})

describe('Adding Claude', () => {
  test('Bedrock with an assumed role sends its region and role ARN, and no secret', async () => {
    const sent = captureAdd()
    const user = await openAs(/aws bedrock/i)

    expect(screen.queryByRole('textbox', { name: /endpoint/i })).not.toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: /region/i }), 'eu-central-1')
    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude-opus-5-5')
    await user.type(
      screen.getByRole('textbox', { name: /provider/i }),
      'claude-opus-5-5 = eu.anthropic.claude-opus-5-5-v1:0',
    )
    await chooseOption(
      screen.getByRole('combobox', { name: /authentication/i }), /assume an iam role/i)
    await refusedAt(user)
    await user.type(screen.getByRole('textbox', { name: /role arn/i }), 'arn:aws:iam::123456789012:role/igni')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'bedrock-eu')
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      node_id: 'bedrock-eu',
      kind: 'bedrock',
      region: 'eu-central-1',
      models: ['claude-opus-5-5'],
      model_ids: { 'claude-opus-5-5': 'eu.anthropic.claude-opus-5-5-v1:0' },
      max_concurrent: 64,
      multimodal: false,
      auth: 'assume_role',
      auth_settings: { role_arn: 'arn:aws:iam::123456789012:role/igni' },
    } satisfies PinnedNodeInput)
  })

  test("an assumed role's external ID is sent when the trust policy asks for one", async () => {
    const sent = captureAdd()
    const user = await openAs(/aws bedrock/i)

    await user.type(screen.getByRole('textbox', { name: /region/i }), 'us-east-1')
    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude')
    await chooseOption(
      screen.getByRole('combobox', { name: /authentication/i }), /assume an iam role/i)
    await user.type(screen.getByRole('textbox', { name: /role arn/i }), 'arn:aws:iam::1:role/r')
    await user.type(screen.getByRole('textbox', { name: /external id/i }), 'shared-ext-id')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'bedrock-us')
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].auth_settings).toEqual({ role_arn: 'arn:aws:iam::1:role/r', external_id: 'shared-ext-id' })
  })

  test("Anthropic's own API needs no address, only its key", async () => {
    const sent = captureAdd()
    const user = await openAs(/^anthropic/i)

    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude-opus-5-5')
    await refusedAt(user)
    await user.type(screen.getByLabelText(/api key/i), 'sk-ant-KEY')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'anthropic')
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      node_id: 'anthropic',
      kind: 'anthropic',
      models: ['claude-opus-5-5'],
      model_ids: {},
      max_concurrent: 64,
      multimodal: false,
      auth: 'api_key',
      auth_settings: {},
      api_key: 'sk-ant-KEY',
    } satisfies PinnedNodeInput)
  })

  test('the Models table has a row per model typed, each blank cell saying what it takes', async () => {
    const user = await openAs(/^anthropic/i)

    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude-sonnet-5-5, claude-haiku-5')
    await user.type(screen.getByRole('spinbutton', { name: 'Max output tokens' }), '64000')

    const table = screen.getByRole('table', { name: 'Models' })
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Model',
      'Enabled',
      'Accepts images',
      'Max output tokens',
      'Requests at a time',
    ])
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    const haiku = screen.getByRole('spinbutton', { name: 'Max output tokens for claude-haiku-5' })
    expect(haiku).toHaveAttribute('placeholder', '64000 (default)')
    expect(screen.getByRole('spinbutton', { name: 'Requests at a time for claude-haiku-5' })).toHaveAttribute(
      'placeholder',
      'default (64)',
    )
    expect(screen.getByRole('switch', { name: 'claude-haiku-5 enabled' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'claude-haiku-5 accepts images' })).not.toBeChecked()
  })

  test("each model's own settings are sent with the connection, and untouched rows are not", async () => {
    const sent = captureAdd()
    const user = await openAs(/^anthropic/i)

    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude-sonnet-5-5, claude-haiku-5, claude-opus-5-5')
    await user.type(screen.getByLabelText(/api key/i), 'sk-ant-KEY')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'anthropic')
    await user.type(screen.getByRole('spinbutton', { name: 'Max output tokens for claude-sonnet-5-5' }), '32000')
    await user.type(screen.getByRole('spinbutton', { name: 'Requests at a time for claude-sonnet-5-5' }), '4')
    await user.click(screen.getByRole('switch', { name: 'claude-haiku-5 enabled' }))
    await user.click(screen.getByRole('switch', { name: 'claude-haiku-5 accepts images' }))
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    const nulls = { enabled: null, multimodal: null, max_output_tokens: null, max_concurrent: null }
    expect(sent[0].model_settings).toEqual([
      { ...nulls, model: 'claude-sonnet-5-5', max_output_tokens: 32000, max_concurrent: 4 },
      { ...nulls, model: 'claude-haiku-5', enabled: false, multimodal: true },
    ])
  })

  test("a model's requests at a time above the connection's are refused before anything is sent", async () => {
    const sent = captureAdd()
    const user = await openAs(/^anthropic/i)

    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude-haiku-5')
    await user.type(screen.getByLabelText(/api key/i), 'sk-ant-KEY')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'anthropic')
    await user.type(screen.getByRole('spinbutton', { name: 'Requests at a time for claude-haiku-5' }), '65')
    await user.click(submit())

    expect(await screen.findByRole('alert')).toHaveTextContent('Requests at a time for claude-haiku-5 is a whole number from 1 to 64')
    expect(sent).toHaveLength(0)
  })

  test('a maximum output typed is sent with the connection, and its hint names the family default', async () => {
    const sent = captureAdd()
    const user = await openAs(/^anthropic/i)

    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude-sonnet-5-5')
    await user.type(screen.getByLabelText(/api key/i), 'sk-ant-KEY')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'anthropic')
    const maxOutput = screen.getByRole('spinbutton', { name: 'Max output tokens' })
    expect(maxOutput).toHaveAccessibleDescription(/128,000 for current Claude models/)
    await user.type(maxOutput, '32000')
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0].max_output_tokens).toBe(32000)
  })

  test('Claude on Vertex is addressed by its project and region, as Gemini there is', async () => {
    const sent = captureAdd()
    const user = await openAs(/vertex ai \(claude\)/i)

    await user.type(screen.getByRole('textbox', { name: /project/i }), 'acme-ai')
    await user.type(screen.getByRole('textbox', { name: /region/i }), 'us-east5')
    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude-opus-5-5')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'vertex-claude')
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ kind: 'vertex_anthropic', project: 'acme-ai', region: 'us-east5', auth: 'ambient' })
    expect(sent[0]).not.toHaveProperty('base_url')
  })
})

describe('Choosing who a shared connection serves', () => {
  test('a shared connection is sent with the chosen organisations', async () => {
    const sent = captureAdd()
    server.use(
      http.get('/v1/portal/deployment/organizations', () =>
        HttpResponse.json([{ id: 'org-a', slug: 'a', display_name: 'Acme', domains: [], members: 1 }]),
      ),
    )
    const user = await openAs(/^anthropic/i)
    await user.type(screen.getByRole('textbox', { name: /^models/i }), 'claude-opus-5-5')
    await user.type(screen.getByLabelText(/api key/i), 'sk-ant')
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'anthropic')
    await user.click(screen.getByRole('radio', { name: /Chosen organisations/ }))
    await user.click(await screen.findByRole('checkbox', { name: 'Acme' }))
    await user.click(submit())

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ node_id: 'anthropic', available_to: 'chosen', org_ids: ['org-a'] })
  })

  test("an organisation's own connection offers no choice", async () => {
    renderWithProviders(<NodeDialog onClose={vi.fn()} forOrganisation />)

    expect(await screen.findByRole('combobox', { name: /provider$/i })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /Chosen organisations/ })).toBeNull()
  })
})
