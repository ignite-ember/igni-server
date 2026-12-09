/**
 * modelSettings — what saving one model sends.
 *
 * This is the only path that writes a connection's models, each model's
 * settings and its provider name: the Models tab's switches and Add model,
 * and each model's own page. Every other model's stored settings go back
 * beside it, pruned to the models still served, so nothing about a model
 * nobody touched changes.
 */
import { describe, expect, test } from 'vitest'

import type { ModelSettings, PinnedNode } from '../../../types'
import { addedModelUpdate, modelUpdate, ownSettingsOf } from '../modelSettings'
import { INHERITED, modelSettingsDraftOf } from '../nodeDraft'

const NULLS = { enabled: null, multimodal: null, max_output_tokens: null, max_concurrent: null, prompt_cache_ttl: null }

const NODE: PinnedNode = {
  node_id: 'azure-1',
  base_url: 'https://acme.openai.azure.com/openai/v1',
  models: [],
  max_concurrent: 64,
  multimodal: false,
  enabled: true,
  has_api_key: false,
  kind: 'azure_openai',
  region: null,
  project: null,
  model_ids: {},
  auth: 'ambient',
  auth_settings: {},
  has_credential: false,
}

function setting(model: string, own: Partial<ModelSettings> = {}): ModelSettings {
  return { model, ...NULLS, ...own }
}

describe('saving one model', () => {
  test("each model's stored settings go back with it, pruned to the models still served", () => {
    const node: PinnedNode = {
      ...NODE,
      models: ['gpt-5', 'mini'],
      model_settings: [
        setting('mini', { enabled: false }),
        // A model the connection no longer serves keeps nothing.
        setting('gone', { max_concurrent: 2 }),
        // A model that sets nothing has no entry, before or after.
        setting('gpt-5'),
      ],
    }

    expect(modelUpdate(node, 'mini', ownSettingsOf(node, 'mini'))).toEqual({
      models: ['gpt-5', 'mini'],
      model_settings: [setting('mini', { enabled: false })],
    })
  })

  test("a Claude model's hour-long prompt cache goes back with it, and alone keeps its entry", () => {
    const node: PinnedNode = { ...NODE, kind: 'anthropic', models: ['claude-opus-5-5'], model_settings: [] }

    expect(modelUpdate(node, 'claude-opus-5-5', { ...INHERITED, promptCacheTtl: '1h' })).toEqual({
      models: ['claude-opus-5-5'],
      model_settings: [setting('claude-opus-5-5', { prompt_cache_ttl: '1h' })],
    })
  })

  test("changing one model's settings leaves every other model's as stored", () => {
    const node: PinnedNode = {
      ...NODE,
      models: ['a', 'b'],
      model_settings: [setting('a', { max_concurrent: 3 }), setting('b', { prompt_cache_ttl: '5m' })],
    }

    expect(modelUpdate(node, 'a', { ...INHERITED, maxConcurrent: '4' })).toEqual({
      models: ['a', 'b'],
      model_settings: [setting('a', { max_concurrent: 4 }), setting('b', { prompt_cache_ttl: '5m' })],
    })
  })

  test('a model found on the server but not served is added to the models served, switched as the row says', () => {
    const node: PinnedNode = {
      ...NODE,
      models: ['a'],
      discovered_models: ['a', 'found-later'],
      model_settings: [setting('a', { max_concurrent: 2 })],
    }

    expect(modelUpdate(node, 'found-later', { ...INHERITED, enabled: null })).toEqual({
      models: ['a', 'found-later'],
      model_settings: [setting('a', { max_concurrent: 2 })],
    })
    expect(ownSettingsOf(node, 'found-later')).toEqual({ ...INHERITED, enabled: false })
  })
})

describe('adding a model by its ID', () => {
  const node: PinnedNode = {
    ...NODE,
    models: ['gemini-2.5-pro'],
    model_ids: { 'gemini-2.5-pro': 'google/gemini-2.5-pro' },
    model_settings: [setting('gemini-2.5-pro', { multimodal: true })],
  }

  test('it is served and switched on beside the others, with its provider name when that differs', () => {
    expect(addedModelUpdate(node, 'gemini-2.5-flash', 'google/gemini-2.5-flash')).toEqual({
      models: ['gemini-2.5-pro', 'gemini-2.5-flash'],
      model_settings: [setting('gemini-2.5-pro', { multimodal: true })],
      model_ids: { 'gemini-2.5-pro': 'google/gemini-2.5-pro', 'gemini-2.5-flash': 'google/gemini-2.5-flash' },
    })
  })

  test("a model added under the provider's own name sends no provider names at all", () => {
    const own: PinnedNode = { ...node, models: ['qwen'], model_ids: {}, model_settings: [] }

    expect(addedModelUpdate(own, 'qwen-lora', 'qwen-lora')).toEqual({ models: ['qwen', 'qwen-lora'], model_settings: [] })
  })
})

describe('stored settings, as typed', () => {
  test("a stored hour or five minutes reads back as set; none takes the connection's", () => {
    const stored = modelSettingsDraftOf([
      setting('a', { prompt_cache_ttl: '1h' }),
      setting('b', { enabled: false, prompt_cache_ttl: '5m' }),
      setting('c', { enabled: false }),
    ])
    expect([stored.a.promptCacheTtl, stored.b.promptCacheTtl, stored.c.promptCacheTtl]).toEqual(['1h', '5m', null])
  })
})
