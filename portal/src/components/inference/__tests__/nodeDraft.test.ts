/**
 * nodeDraft — the add and edit forms' one rule set.
 *
 * Both forms say why a draft cannot be sent before the API would, in the same
 * words, and nothing an admin typed is dropped on the way to the request. The
 * add page's models are not typed here: it tests the connection as
 * `connectionDraftOf` and picks its models in the table beside them.
 */
import { describe, expect, test } from 'vitest'

import type { AuthMethodInfo, NodeProbeResult } from '../../../types'
import {
  addressOf,
  connectionDraftOf,
  draftProblem,
  EMPTY_DRAFT,
  type NodeDraft,
  INHERITED,
  modelRowProblem,
  modelSettingsDraftOf,
  parseModelIds,
  pinnedNodeOf,
  pinnedNodeUpdateOf,
  withModelSetting,
} from '../nodeDraft'

const AMBIENT: AuthMethodInfo = { method: 'ambient', settings: [], optional: [], secret: null }
const PROBED: NodeProbeResult = {
  reachable: true,
  models: ['qwen'],
  detail: null,
  latency_ms: 12,
  needs_credentials: false,
}

const AZURE: NodeDraft = {
  ...EMPTY_DRAFT,
  kind: 'azure_openai',
  nodeId: 'azure-eu',
  baseUrl: 'https://acme.openai.azure.com/openai/v1',
  modelsText: 'gpt-5',
  auth: { method: 'ambient', settings: {}, secret: '' },
}

describe('parseModelIds', () => {
  test('reads each name = provider-name line, and keeps every other non-blank line as rejected', () => {
    expect(parseModelIds('gpt-5 = acme-gpt5\n\n  claude=eu.anthropic.claude-v1:0  \ngpt-4: acme-gpt4\n= x')).toEqual({
      pairs: { 'gpt-5': 'acme-gpt5', claude: 'eu.anthropic.claude-v1:0' },
      rejected: ['gpt-4: acme-gpt4', '= x'],
    })
  })
})

describe('draftProblem', () => {
  test('a complete cloud backend has none, adding or editing', () => {
    expect(draftProblem(AZURE, AMBIENT, { adding: true })).toBeNull()
    expect(draftProblem(AZURE, AMBIENT, { adding: false })).toBeNull()
  })

  test.each([
    [{ baseUrl: 'acme.openai.azure.com' }, 'The address has to start with http:// or https://'],
    [{ modelsText: ' , ' }, 'A node needs at least one model, or nothing will ever be routed to it.'],
    [
      { modelIdsText: 'gpt-5 = acme-gpt5\ngpt-5: typo' },
      'Each provider name is a line "name = provider-name", and this is not: gpt-5: typo',
    ],
    [{ maxConcurrent: 0 }, 'Concurrency has to be at least 1.'],
    [{ nodeId: '  ' }, 'Give the node a name.'],
  ])('%o is refused, saying why', (change, sentence) => {
    expect(draftProblem({ ...AZURE, ...change }, AMBIENT, { adding: true })).toBe(sentence)
  })

  test('an edit keeps its name, so a blank one is not asked for', () => {
    expect(draftProblem({ ...AZURE, nodeId: '' }, AMBIENT, { adding: false })).toBeNull()
  })

  test('a cloud method whose table has not loaded cannot be sent', () => {
    expect(draftProblem(AZURE, undefined, { adding: true })).toBe(
      'The chosen authentication needs every field filled in.',
    )
  })

  test('a stored secret counts as given on edit, and not on add', () => {
    const key: AuthMethodInfo = { method: 'api_key', settings: [], optional: [], secret: 'api_key' }
    const draft: NodeDraft = { ...AZURE, auth: { method: 'api_key', settings: {}, secret: '' } }
    expect(draftProblem(draft, key, { adding: false, secretStored: true })).toBeNull()
    expect(draftProblem(draft, key, { adding: true })).toBe('The chosen authentication needs every field filled in.')
  })

  test('adding a GPU node needs it checked and a model picked; editing one needs its address and models typed', () => {
    const gpu: NodeDraft = { ...EMPTY_DRAFT, nodeId: 'gpu-1', baseUrl: 'http://gpu-1:8000/v1' }
    expect(draftProblem(gpu, undefined, { adding: true, probe: null })).toBe(
      'Check the node first, to see which models it serves.',
    )
    expect(draftProblem(gpu, undefined, { adding: true, probe: PROBED })).toBe('Pick at least one model to route here.')
    expect(draftProblem({ ...gpu, models: ['qwen'] }, undefined, { adding: true, probe: PROBED })).toBeNull()
    expect(draftProblem(gpu, undefined, { adding: false })).toBe(
      'A node needs at least one model, or nothing will ever be routed to it.',
    )
    expect(draftProblem({ ...gpu, modelsText: 'qwen' }, undefined, { adding: false })).toBeNull()
  })
})

describe('connectionDraftOf', () => {
  test('an own server signs with its key when one was typed, and with nothing otherwise', () => {
    const gpu: NodeDraft = { ...EMPTY_DRAFT, baseUrl: ' http://gpu-1:8000/v1 ' }
    expect(connectionDraftOf(gpu, undefined)).toEqual({ kind: 'openai', base_url: 'http://gpu-1:8000/v1', auth: 'none' })
    expect(connectionDraftOf({ ...gpu, apiKey: ' sk-1 ' }, undefined)).toEqual({
      kind: 'openai',
      base_url: 'http://gpu-1:8000/v1',
      auth: 'api_key',
      api_key: 'sk-1',
    })
  })

  test("a cloud sends its address and its method's own fields", () => {
    expect(connectionDraftOf(AZURE, AMBIENT)).toEqual({
      kind: 'azure_openai',
      base_url: 'https://acme.openai.azure.com/openai/v1',
      auth: 'ambient',
      auth_settings: {},
    })
  })
})

describe('addressOf', () => {
  test('a blank address that has to be there is asked for, rather than called a scheme', () => {
    expect(draftProblem({ ...EMPTY_DRAFT, modelsText: 'qwen' }, undefined, { adding: false })).toBe('Enter the address.')
  })
})

const SHARED = {}

describe('pinnedNodeOf', () => {
  test('sends the provider names that parsed', () => {
    expect(pinnedNodeOf({ ...AZURE, modelIdsText: 'gpt-5 = acme-gpt5' }, AMBIENT, SHARED).model_ids).toEqual({
      'gpt-5': 'acme-gpt5',
    })
  })

  test("the connection's defaults for its models are sent, a blank maximum left out", () => {
    expect(pinnedNodeOf({ ...AZURE, maxConcurrent: 8, multimodal: true, maxOutputTokens: '32000' }, AMBIENT, {})).toMatchObject({
      max_concurrent: 8,
      multimodal: true,
      max_output_tokens: 32000,
    })
    expect('max_output_tokens' in pinnedNodeOf(AZURE, AMBIENT, {})).toBe(false)
  })

  test("an own server sends everything its probe listed, beside the models picked", () => {
    const gpu: NodeDraft = { ...EMPTY_DRAFT, nodeId: 'gpu', baseUrl: 'http://gpu/v1', models: ['qwen'] }
    expect(pinnedNodeOf(gpu, undefined, { discovered: ['qwen', 'qwen-lora'] })).toMatchObject({
      models: ['qwen'],
      discovered_models: ['qwen', 'qwen-lora'],
    })
    expect('discovered_models' in pinnedNodeOf(gpu, undefined, SHARED)).toBe(false)
  })
})

describe('the edit request', () => {
  test("carries the connection's own fields, not its defaults, which are saved on their own", () => {
    expect(pinnedNodeUpdateOf({ ...AZURE, maxOutputTokens: '16000', maxConcurrent: 8 }, AMBIENT)).toEqual({
      models: ['gpt-5'],
      model_settings: [],
      enabled: true,
      base_url: 'https://acme.openai.azure.com/openai/v1',
      model_ids: {},
      auth: 'ambient',
      auth_settings: {},
    })
  })

  test("each model's stored settings go back with it, pruned to the models still served", () => {
    const draft: NodeDraft = {
      ...AZURE,
      modelsText: 'gpt-5, mini',
      modelSettings: { mini: { ...INHERITED, enabled: false }, gone: { ...INHERITED, maxConcurrent: '2' }, 'gpt-5': INHERITED },
    }
    expect(pinnedNodeUpdateOf(draft, AMBIENT).model_settings).toEqual([
      { model: 'mini', enabled: false, multimodal: null, max_output_tokens: null, max_concurrent: null, prompt_cache_ttl: null },
    ])
  })

  test("a Claude model's hour-long prompt cache goes back with it, and alone keeps its entry", () => {
    const draft: NodeDraft = { ...AZURE, modelsText: 'gpt-5', modelSettings: { 'gpt-5': { ...INHERITED, promptCacheTtl: '1h' } } }
    expect(pinnedNodeUpdateOf(draft, AMBIENT).model_settings).toEqual([
      { model: 'gpt-5', enabled: null, multimodal: null, max_output_tokens: null, max_concurrent: null, prompt_cache_ttl: '1h' },
    ])
  })

  test("a stored hour or five minutes reads back as set; none takes the connection's", () => {
    const stored = modelSettingsDraftOf([
      { model: 'a', enabled: null, multimodal: null, max_output_tokens: null, max_concurrent: null, prompt_cache_ttl: '1h' },
      { model: 'b', enabled: false, multimodal: null, max_output_tokens: null, max_concurrent: null, prompt_cache_ttl: '5m' },
      { model: 'c', enabled: false, multimodal: null, max_output_tokens: null, max_concurrent: null },
    ])
    expect([stored.a.promptCacheTtl, stored.b.promptCacheTtl, stored.c.promptCacheTtl]).toEqual(['1h', '5m', null])
  })

  test('the add form refuses a maximum output that is not a whole number of at least 1', () => {
    for (const typed of ['0', '-5', '1.5', 'lots']) {
      expect(draftProblem({ ...AZURE, maxOutputTokens: typed }, AMBIENT, { adding: true })).toBe(
        'Max output tokens is a whole number of at least 1, or blank.',
      )
    }
    expect(draftProblem({ ...AZURE, maxOutputTokens: '8192' }, AMBIENT, { adding: true })).toBeNull()
  })
})

describe("one model's settings", () => {
  test("its problem names it, and its requests at a time stop at the connection's", () => {
    expect(modelRowProblem('m', { ...INHERITED, maxConcurrent: '4' }, 4)).toBeNull()
    expect(modelRowProblem('m', { ...INHERITED, maxConcurrent: '5' }, 4)).toBe(
      "Requests at a time for m is a whole number from 1 to 4 (the connection's), or blank.",
    )
    expect(modelRowProblem('m', { ...INHERITED, maxOutputTokens: 'x' }, 4)).toBe(
      'Max output tokens for m is a whole number from 1 to 1,000,000, or blank.',
    )
  })

  test('changing one leaves the others', () => {
    const before = { a: { ...INHERITED, enabled: false } }

    expect(withModelSetting(before, 'b', { maxConcurrent: '3' })).toEqual({
      a: { ...INHERITED, enabled: false },
      b: { ...INHERITED, maxConcurrent: '3' },
    })
  })
})

describe('addressOf', () => {
  const anthropic: NodeDraft = { ...EMPTY_DRAFT, kind: 'anthropic', baseUrl: '  ' }

  test('a blank optional address is left out when adding, and sent empty when editing', () => {
    expect(addressOf(anthropic, true)).toEqual({})
    expect(addressOf(anthropic, false)).toEqual({ base_url: '' })
  })

  test('a region-addressed kind sends its region and no address', () => {
    expect(addressOf({ ...EMPTY_DRAFT, kind: 'bedrock', baseUrl: 'x', region: ' eu-central-1 ' }, true)).toEqual({
      region: 'eu-central-1',
    })
  })

  test('a missing region is named by the kind it belongs to', () => {
    expect(draftProblem({ ...AZURE, kind: 'bedrock', region: '' }, AMBIENT, { adding: true })).toBe(
      'AWS Bedrock (Claude) needs its region.',
    )
  })
})
