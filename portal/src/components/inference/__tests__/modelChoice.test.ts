/**
 * The add page's rules for models and for where a problem shows: what
 * starts ticked, what igni calls a model added by its ID, when a row may be
 * added, and which field a refusal belongs under.
 */
import { describe, expect, test } from 'vitest'

import type { ListedModel } from '../../../types'
import { suggestedName, providerOf } from '../connect/providers'
import {
  type AddedModel,
  chosenModels,
  defaultSelection,
  modelIdsOf,
  nameFromId,
  newRow,
  orderedListing,
  rowProblem,
  selectionAfter,
  withProviderId,
} from '../connect/modelChoice'
import { credentialsField, refusalField } from '../fieldErrors'
import { EMPTY_DRAFT } from '../nodeDraft'

const LISTED: ListedModel[] = [
  { id: 'a', display_name: null },
  { id: 'b', display_name: null },
]

describe('what starts ticked', () => {
  test('everything on your own server, nothing on a cloud’s long list', () => {
    expect(defaultSelection('own', LISTED)).toEqual(['a', 'b'])
    for (const provider of ['openai', 'anthropic', 'bedrock'] as const) expect(defaultSelection(provider, LISTED)).toEqual([])
  })

  test('a second test keeps what was ticked and still listed', () => {
    expect(selectionAfter(['b', 'gone'], 'own', LISTED)).toEqual(['b'])
    expect(selectionAfter([], 'own', LISTED)).toEqual(['a', 'b'])
  })

  test("Bedrock's inference profiles come first, in their order", () => {
    const models = ['anthropic.claude-x-v1:0', 'eu.anthropic.claude-y-v1:0', 'arn:aws:bedrock:eu-central-1:1:application-inference-profile/abc', 'global.anthropic.z']
    expect(orderedListing('bedrock', models.map((id) => ({ id, display_name: null }))).map((m) => m.id)).toEqual([
      'eu.anthropic.claude-y-v1:0',
      'arn:aws:bedrock:eu-central-1:1:application-inference-profile/abc',
      'global.anthropic.z',
      'anthropic.claude-x-v1:0',
    ])
    expect(orderedListing('anthropic', LISTED)).toBe(LISTED)
  })
})

describe('the name igni gives a model added by its ID', () => {
  test.each([
    ['google/gemini-2.5-pro', 'gemini-2.5-pro'],
    ['claude-opus-5-5@20261101', 'claude-opus-5-5'],
    ['eu.anthropic.claude-opus-5-5-v1:0', 'claude-opus-5-5'],
    ['anthropic.claude-3-5-haiku-20241022-v1:0', 'claude-3-5-haiku-20241022'],
    ['my-gpt5-deployment', 'my-gpt5-deployment'],
    ['  qwen3  ', 'qwen3'],
  ])('%s is %s', (id, name) => {
    expect(nameFromId(id)).toBe(name)
  })

  test('follows the ID until it is typed, and a new ID forgets the old test', () => {
    const tested: AddedModel = { ...withProviderId(newRow(), 'google/a'), test: { model: 'google/a', outcome: 'ok', latency_ms: 1, status_code: 200, message: null } }
    expect(withProviderId(tested, 'google/b')).toMatchObject({ name: 'b', test: null })
    expect(withProviderId({ ...tested, name: 'mine', nameEdited: true }, 'google/b').name).toBe('mine')
  })

  test('the provider’s ID is sent only for a model named differently', () => {
    const rows = [withProviderId(newRow(), 'google/gemini-2.5-pro'), withProviderId(newRow(), 'plain'), newRow()]
    const models = chosenModels(LISTED, ['b'], rows)
    expect(models).toEqual([
      { name: 'b', providerId: 'b' },
      { name: 'gemini-2.5-pro', providerId: 'google/gemini-2.5-pro' },
      { name: 'plain', providerId: 'plain' },
    ])
    expect(modelIdsOf(models)).toEqual({ 'gemini-2.5-pro': 'google/gemini-2.5-pro' })
  })
})

describe('when a row may be added', () => {
  const free = () => false
  const row = withProviderId(newRow(), 'm')
  const result = (outcome: 'ok' | 'not_found' | 'bad_credentials') => ({ model: 'm', outcome, latency_ms: 1, status_code: null, message: null })

  test('after a passing test, or when added anyway; refused credentials never', () => {
    expect(rowProblem({ ...row, test: result('ok') }, free)).toBeNull()
    expect(rowProblem({ ...row, addAnyway: true }, free)).toBeNull()
    expect(rowProblem(row, free)).toEqual({ message: 'Test this model first, or add it anyway.', anyway: true })
    expect(rowProblem({ ...row, test: result('not_found') }, free)?.anyway).toBe(true)
    expect(rowProblem({ ...row, test: result('bad_credentials'), addAnyway: true }, free)?.anyway).toBe(false)
  })

  test('a blank row is not a model, and a taken name is never added anyway', () => {
    expect(rowProblem(newRow(), free)).toBeNull()
    expect(rowProblem({ ...row, addAnyway: true }, () => true)).toEqual({
      message: 'Another model here is already called m. Give this one a different name.',
      anyway: false,
    })
  })
})

describe('where a problem shows', () => {
  test('a refusal about the address goes under it, one about signing as the server under the method', () => {
    expect(refusalField('http://localhost is the server itself, which an organisation cannot connect to', 'openai')).toBe('address')
    expect(refusalField('x is the server itself or its cloud metadata service', 'bedrock')).toBe('region')
    expect(refusalField("Connection 'new connection': The server's own identity is the install's, not this organisation's.", 'bedrock')).toBe('auth')
    expect(refusalField('Something else', 'openai')).toBeNull()
    expect(refusalField('x is the server itself', 'openai', false)).toBeNull()
  })

  test('refused credentials go under the secret, else the first setting, else the method', () => {
    expect(credentialsField('openai', undefined)).toBe('secret')
    expect(credentialsField('bedrock', { method: 'access_keys', settings: ['access_key_id'], optional: [], secret: 'credential' })).toBe('secret')
    expect(credentialsField('bedrock', { method: 'assume_role', settings: ['role_arn'], optional: [], secret: null })).toBe('role_arn')
    expect(credentialsField('bedrock', { method: 'ambient', settings: [], optional: [], secret: null })).toBe('auth')
  })
})

describe('the name suggested for a connection', () => {
  test.each([
    ['own', { baseUrl: 'http://GPU-01.internal:8000/v1' }, 'gpu-01'],
    ['own', { baseUrl: 'not a url' }, 'my-server'],
    ['own', { baseUrl: 'http://host.docker.internal:8111/v1' }, 'docker'],
    ['own', { baseUrl: 'http://localhost:8000/v1' }, 'localhost-8000'],
    ['own', { baseUrl: 'https://api.minimax.io/v1' }, 'minimax'],
    ['openai', {}, 'openai'],
    ['anthropic', {}, 'anthropic'],
    ['anthropic', { baseUrl: 'https://llm-gw.acme.io' }, 'llm-gw'],
    ['bedrock', { region: 'eu-central-1' }, 'bedrock-eu-central-1'],
    ['vertex_anthropic', { region: 'us-east5' }, 'vertex-us-east5'],
    ['azure_openai', { baseUrl: 'https://acme.openai.azure.com/openai/v1' }, 'acme'],
  ] as const)('%s with %o is %s', (id, change, name) => {
    expect(suggestedName(providerOf(id)!, { ...EMPTY_DRAFT, ...change })).toBe(name)
  })
})
