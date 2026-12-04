/**
 * nodeDraft — the add and edit forms' one rule set.
 *
 * Both forms say why a draft cannot be sent before the API would, in the same
 * words, and nothing an admin typed is dropped on the way to the request.
 */
import { describe, expect, test } from 'vitest'

import type { AuthMethodInfo, NodeProbeResult } from '../../../types'
import {
  addressOf,
  draftOf,
  draftProblem,
  EMPTY_DRAFT,
  type NodeDraft,
  parseModelIds,
  parseModelMaxOutput,
  pinnedNodeOf,
  pinnedNodeUpdateOf,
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

describe('pinnedNodeOf', () => {
  test('sends the provider names that parsed', () => {
    expect(pinnedNodeOf({ ...AZURE, modelIdsText: 'gpt-5 = acme-gpt5' }, AMBIENT).model_ids).toEqual({
      'gpt-5': 'acme-gpt5',
    })
  })
})

describe('the maximum output', () => {
  test('a number typed is sent when adding, and blank is left out for the family default', () => {
    expect(pinnedNodeOf({ ...AZURE, maxOutputTokens: '32000' }, AMBIENT).max_output_tokens).toBe(32000)
    expect('max_output_tokens' in pinnedNodeOf(AZURE, AMBIENT)).toBe(false)
  })

  test('an edit sends the number, or null when blank so the family default comes back', () => {
    expect(pinnedNodeUpdateOf({ ...AZURE, maxOutputTokens: ' 16000 ' }, AMBIENT).max_output_tokens).toBe(16000)
    expect(pinnedNodeUpdateOf(AZURE, AMBIENT).max_output_tokens).toBeNull()
  })

  test('anything but a whole number of at least 1 is refused before the round trip', () => {
    for (const typed of ['0', '-5', '1.5', 'lots']) {
      expect(draftProblem({ ...AZURE, maxOutputTokens: typed }, AMBIENT, { adding: false })).toBe(
        'Max output tokens is a whole number of at least 1, or blank.',
      )
    }
    expect(draftProblem({ ...AZURE, maxOutputTokens: '8192' }, AMBIENT, { adding: false })).toBeNull()
  })

  test('the edit form starts from the stored number, or blank when there is none', () => {
    const stored = {
      node_id: 'n', base_url: 'http://n/v1', models: ['m'], max_concurrent: 4, multimodal: false, enabled: true,
      has_api_key: false, kind: 'openai' as const, region: null, project: null, model_ids: {}, auth: 'none' as const,
      auth_settings: {}, has_credential: false,
    }
    expect(draftOf({ ...stored, max_output_tokens: 20000 }).maxOutputTokens).toBe('20000')
    expect(draftOf({ ...stored, max_output_tokens: null }).maxOutputTokens).toBe('')
    expect(draftOf(stored).maxOutputTokens).toBe('')
  })
})

describe('each model\'s own maximum output', () => {
  const LINES = 'gpt-5-chat-latest = 16384\n\n  gpt-5=128000  '

  test('reads each model = tokens line, and keeps every other non-blank line as rejected', () => {
    expect(parseModelMaxOutput(`${LINES}\ngpt-4: 8192\n= 5\nm = 0\nm = 1.5\nm = 1000001\nm = lots`)).toEqual({
      limits: [
        { model: 'gpt-5-chat-latest', max_output_tokens: 16384 },
        { model: 'gpt-5', max_output_tokens: 128000 },
      ],
      rejected: ['gpt-4: 8192', '= 5', 'm = 0', 'm = 1.5', 'm = 1000001', 'm = lots'],
    })
    expect(parseModelMaxOutput('m = 1000000').limits).toEqual([{ model: 'm', max_output_tokens: 1_000_000 }])
  })

  test('adding sends the lines typed, and leaves the field out when there are none', () => {
    expect(pinnedNodeOf({ ...AZURE, modelMaxOutputText: LINES }, AMBIENT).model_max_output_tokens).toEqual([
      { model: 'gpt-5-chat-latest', max_output_tokens: 16384 },
      { model: 'gpt-5', max_output_tokens: 128000 },
    ])
    expect('model_max_output_tokens' in pinnedNodeOf(AZURE, AMBIENT)).toBe(false)
    const gpu = { ...EMPTY_DRAFT, nodeId: 'gpu', baseUrl: 'http://gpu/v1', models: ['m'], modelMaxOutputText: 'm = 4096' }
    expect(pinnedNodeOf(gpu, undefined).model_max_output_tokens).toEqual([{ model: 'm', max_output_tokens: 4096 }])
  })

  test('an edit always sends the whole list, empty when the field is blank so they are cleared', () => {
    expect(pinnedNodeUpdateOf({ ...AZURE, modelMaxOutputText: 'gpt-5 = 64000' }, AMBIENT).model_max_output_tokens).toEqual([
      { model: 'gpt-5', max_output_tokens: 64000 },
    ])
    expect(pinnedNodeUpdateOf(AZURE, AMBIENT).model_max_output_tokens).toEqual([])
  })

  test('a line that is not one is refused before the round trip, naming it', () => {
    expect(draftProblem({ ...AZURE, modelMaxOutputText: 'gpt-5 = 64000\ngpt-5 64000' }, AMBIENT, { adding: false })).toBe(
      'Each model\'s maximum is a line "model = tokens", a whole number from 1 to 1,000,000, and this is not: gpt-5 64000',
    )
    expect(draftProblem({ ...AZURE, modelMaxOutputText: LINES }, AMBIENT, { adding: false })).toBeNull()
  })

  test('the edit form starts from the stored maximums, one line each, or blank', () => {
    const stored = {
      node_id: 'n', base_url: 'http://n/v1', models: ['a', 'b'], max_concurrent: 4, multimodal: false, enabled: true,
      has_api_key: false, kind: 'openai' as const, region: null, project: null, model_ids: {}, auth: 'none' as const,
      auth_settings: {}, has_credential: false,
    }
    const limits = [
      { model: 'a', max_output_tokens: 100 },
      { model: 'b', max_output_tokens: 200 },
    ]
    expect(draftOf({ ...stored, model_max_output_tokens: limits }).modelMaxOutputText).toBe('a = 100\nb = 200')
    expect(draftOf(stored).modelMaxOutputText).toBe('')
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
