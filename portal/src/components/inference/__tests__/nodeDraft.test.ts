/**
 * nodeDraft — what a connection's own fields are, and when they can be sent.
 *
 * The add page and a saved connection's page say why a draft cannot be sent
 * before the API would, in the same words, and nothing an admin typed is
 * dropped on the way to the request. No model is part of a draft: the add
 * page tests the connection as `connectionDraftOf` and picks its models in
 * the table beside them, and a saved connection's models are on its Models tab.
 */
import { describe, expect, test } from 'vitest'

import type { AuthMethodInfo, PinnedNode } from '../../../types'
import {
  addressOf,
  connectionDraftOf,
  draftOf,
  draftProblem,
  EMPTY_DRAFT,
  type NodeDraft,
  INHERITED,
  modelRowProblem,
  pinnedNodeUpdateOf,
  withModelSetting,
} from '../nodeDraft'

const AMBIENT: AuthMethodInfo = { method: 'ambient', settings: [], optional: [], secret: null }

const AZURE: NodeDraft = {
  ...EMPTY_DRAFT,
  kind: 'azure_openai',
  baseUrl: 'https://acme.openai.azure.com/openai/v1',
  auth: { method: 'ambient', settings: {}, secret: '' },
}

describe('draftProblem', () => {
  test('a complete cloud backend has none', () => {
    expect(draftProblem(AZURE, AMBIENT)).toBeNull()
  })

  test.each([
    [{ baseUrl: 'acme.openai.azure.com' }, 'The address has to start with http:// or https://'],
    [{ maxConcurrent: 0 }, 'Concurrency has to be at least 1.'],
  ])('%o is refused, saying why', (change, sentence) => {
    expect(draftProblem({ ...AZURE, ...change }, AMBIENT)).toBe(sentence)
  })

  test('a cloud method whose table has not loaded cannot be sent', () => {
    expect(draftProblem(AZURE, undefined)).toBe('The chosen authentication needs every field filled in.')
  })

  test('a stored secret counts as given; one that is not stored has to be typed', () => {
    const key: AuthMethodInfo = { method: 'api_key', settings: [], optional: [], secret: 'api_key' }
    const draft: NodeDraft = { ...AZURE, auth: { method: 'api_key', settings: {}, secret: '' } }
    expect(draftProblem(draft, key, true)).toBeNull()
    expect(draftProblem(draft, key)).toBe('The chosen authentication needs every field filled in.')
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
    expect(draftProblem(EMPTY_DRAFT, undefined)).toBe('Enter the address.')
  })
})

describe('the edit request', () => {
  test("carries the connection's own fields, not its defaults, which are saved on their own", () => {
    expect(pinnedNodeUpdateOf({ ...AZURE, maxOutputTokens: '16000', maxConcurrent: 8 }, AMBIENT)).toEqual({
      enabled: true,
      base_url: 'https://acme.openai.azure.com/openai/v1',
      auth: 'ambient',
      auth_settings: {},
    })
  })

  test('carries no models, no settings and no provider names, whatever the connection serves', () => {
    // Models are saved on the Models tab and on each model's page. A save from the
    // connection tab that carried any of these would undo what those did since the
    // page last loaded the connection.
    const stored: PinnedNode = {
      node_id: 'azure-eu',
      base_url: 'https://acme.openai.azure.com/openai/v1',
      models: ['gpt-5', 'mini'],
      model_settings: [
        { model: 'mini', enabled: false, multimodal: null, max_output_tokens: null, max_concurrent: null, prompt_cache_ttl: null },
      ],
      max_concurrent: 64,
      multimodal: false,
      enabled: true,
      has_api_key: false,
      kind: 'azure_openai',
      region: null,
      project: null,
      model_ids: { 'gpt-5': 'acme-gpt5' },
      auth: 'ambient',
      auth_settings: {},
      has_credential: false,
    }
    const own: PinnedNode = { ...stored, kind: 'openai', base_url: 'http://gpu-1:8000/v1', auth: 'api_key', model_ids: {} }

    for (const [node, method] of [[stored, AMBIENT], [own, undefined]] as const) {
      const update = pinnedNodeUpdateOf(draftOf(node), method)
      expect(update).not.toHaveProperty('models')
      expect(update).not.toHaveProperty('model_settings')
      expect(update).not.toHaveProperty('model_ids')
    }
  })

  test('a maximum output that is not a whole number of at least 1 is refused', () => {
    for (const typed of ['0', '-5', '1.5', 'lots']) {
      expect(draftProblem({ ...AZURE, maxOutputTokens: typed }, AMBIENT)).toBe(
        'Max output tokens is a whole number of at least 1, or blank.',
      )
    }
    expect(draftProblem({ ...AZURE, maxOutputTokens: '8192' }, AMBIENT)).toBeNull()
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
    expect(draftProblem({ ...AZURE, kind: 'bedrock', region: '' }, AMBIENT)).toBe('AWS Bedrock (Claude) needs its region.')
  })
})
