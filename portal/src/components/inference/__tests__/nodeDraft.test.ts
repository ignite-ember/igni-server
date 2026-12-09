/**
 * nodeDraft — a connection's own fields, as the add page tests and sends them
 * and the connection page saves them: where it is and how it signs in. Its
 * models are not part of it.
 */
import { describe, expect, test } from 'vitest'

import type { AuthMethodInfo } from '../../../types'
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

const AZURE: NodeDraft = {
  ...EMPTY_DRAFT,
  kind: 'azure_openai',
  nodeId: 'azure-eu',
  baseUrl: 'https://acme.openai.azure.com/openai/v1',
  auth: { method: 'ambient', settings: {}, secret: '' },
}

describe('draftProblem', () => {
  test('a complete cloud backend has none', () => {
    expect(draftProblem(AZURE, AMBIENT)).toBeNull()
  })

  test('an address without a scheme is refused, saying why', () => {
    expect(draftProblem({ ...AZURE, baseUrl: 'acme.openai.azure.com' }, AMBIENT)).toBe('The address has to start with http:// or https://')
  })

  test('a cloud method whose table has not loaded cannot be sent', () => {
    expect(draftProblem(AZURE, undefined)).toBe('The chosen authentication needs every field filled in.')
  })

  test('a stored secret counts as given', () => {
    const key: AuthMethodInfo = { method: 'api_key', settings: [], optional: [], secret: 'api_key' }
    const draft: NodeDraft = { ...AZURE, auth: { method: 'api_key', settings: {}, secret: '' } }
    expect(draftProblem(draft, key, true)).toBeNull()
    expect(draftProblem(draft, key)).toBe('The chosen authentication needs every field filled in.')
  })

  test('an own server needs only its address', () => {
    const gpu: NodeDraft = { ...EMPTY_DRAFT, baseUrl: 'http://gpu-1:8000/v1' }
    expect(draftProblem(gpu, undefined)).toBeNull()
    expect(draftProblem({ ...gpu, baseUrl: '' }, undefined)).toBe('Enter the address.')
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

describe('the edit request', () => {
  test("carries the connection's own fields and never its models, which the Models tab saves", () => {
    expect(pinnedNodeUpdateOf(AZURE, AMBIENT)).toEqual({
      enabled: true,
      base_url: 'https://acme.openai.azure.com/openai/v1',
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

  test('an own server sends its key only when one was typed', () => {
    const gpu: NodeDraft = { ...EMPTY_DRAFT, baseUrl: 'http://gpu/v1' }
    expect(pinnedNodeUpdateOf(gpu, undefined)).toEqual({ enabled: true, base_url: 'http://gpu/v1' })
    expect(pinnedNodeUpdateOf({ ...gpu, apiKey: 'k' }, undefined)).toEqual({ enabled: true, base_url: 'http://gpu/v1', api_key: 'k' })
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
    expect(draftProblem({ ...AZURE, kind: 'bedrock', region: '' }, AMBIENT)).toBe(
      'AWS Bedrock (Claude) needs its region.',
    )
  })
})
