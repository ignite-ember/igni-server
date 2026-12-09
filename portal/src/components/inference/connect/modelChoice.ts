/**
 * The models a connection is added with: those ticked in what its provider
 * listed, and those added one at a time by their ID, each with the name
 * igni's users ask for and whether a one-token test said it answers.
 */

import type { BackendKind, DetectedLimits, ListedModel, ModelTestResult } from '../../../types'
import type { Status } from '../../../ui/StatusDot'
import type { ModelSettingsDraft } from '../nodeDraft'
import type { ProviderId } from './providers'

/** One model added by its ID: what the provider calls it, what igni calls it, and how its test went. */
export interface AddedModel {
  key: string
  /** The provider's own ID: a model ID, an Azure deployment's name, a Bedrock profile. */
  providerId: string
  /** What igni's users ask for; follows the ID until it is typed. */
  name: string
  nameEdited: boolean
  test: ModelTestResult | null
  testing: boolean
  /** Added without a test that passed, because the person said so. */
  addAnyway: boolean
}

/** A model the connection will serve: igni's name and the provider's ID. */
export interface ChosenModel {
  name: string
  providerId: string
}

let rows = 0

/** An empty row, ready for an ID. */
export function newRow(): AddedModel {
  rows += 1
  return { key: `row-${rows}`, providerId: '', name: '', nameEdited: false, test: null, testing: false, addAnyway: false }
}

/** *row* with its ID changed: the name follows unless typed, and a test of another ID no longer counts. */
export function withProviderId(row: AddedModel, providerId: string): AddedModel {
  return {
    ...row,
    providerId,
    name: row.nameEdited ? row.name : nameFromId(providerId),
    test: null,
    addAnyway: false,
  }
}

/** *row* as it was before any test, for credentials that changed under it. */
export function untested(row: AddedModel): AddedModel {
  return { ...row, test: null, testing: false, addAnyway: false }
}

/**
 * The name igni's users ask for, from the provider's ID: without a
 * publisher (`google/gemini-2.5-pro`), a version (`claude-opus-5-5@20261101`)
 * or Bedrock's region and version (`eu.anthropic.claude-opus-5-5-v1:0`).
 */
export function nameFromId(id: string): string {
  let name = id.trim()
  const bedrock = /^(?:[a-z-]+\.)?anthropic\.(.+?)(?:-v\d+(?::\d+)?)?$/.exec(name)
  if (bedrock) name = bedrock[1]
  if (name.includes('/')) name = name.slice(name.lastIndexOf('/') + 1)
  const at = name.indexOf('@')
  if (at > 0) name = name.slice(0, at)
  return name
}

/** The name igni's users ask for, as the row has it: what was typed, else from the ID. */
export function nameOf(row: AddedModel): string {
  return row.name.trim() || nameFromId(row.providerId)
}

/** *settings* with *from*'s entry moved to *to*, when a model's name in igni changed under it. */
export function renamedSettings(
  settings: Record<string, ModelSettingsDraft>,
  from: string,
  to: string,
): Record<string, ModelSettingsDraft> {
  if (from === to || settings[from] === undefined) return settings
  const { [from]: moved, ...others } = settings
  return { ...others, [to]: others[to] ?? moved }
}

/** A Bedrock inference profile: a geography's prefix (`eu.`, `global.`) or an application profile's ARN. */
export function isBedrockProfile(id: string): boolean {
  return /^(?:global|us|us-gov|eu|apac|jp|au|ca)\./.test(id) || /:(?:application-)?inference-profile\//.test(id)
}

/** The listing in the order to offer it: Bedrock's inference profiles first, which most Claude models need. */
export function orderedListing(kind: BackendKind, models: ListedModel[]): ListedModel[] {
  if (kind !== 'bedrock') return models
  return [...models.filter((m) => isBedrockProfile(m.id)), ...models.filter((m) => !isBedrockProfile(m.id))]
}

/**
 * What starts ticked: everything on an own server, which serves what it was
 * started with; nothing on a cloud's listing, which is long and mostly not
 * wanted.
 */
export function defaultSelection(provider: ProviderId, models: ListedModel[]): string[] {
  return provider === 'own' ? models.map((m) => m.id) : []
}

/** The ticked models a new listing still has, or its defaults when nothing was ticked before. */
export function selectionAfter(previous: string[], provider: ProviderId, models: ListedModel[]): string[] {
  if (previous.length === 0) return defaultSelection(provider, models)
  const listed = new Set(models.map((m) => m.id))
  return previous.filter((id) => listed.has(id))
}

/** Whether *query* matches a listed model's ID or the provider's name for it, ignoring case. */
export function matches(model: ListedModel, query: string): boolean {
  const q = query.trim().toLowerCase()
  return !q || model.id.toLowerCase().includes(q) || (model.display_name ?? '').toLowerCase().includes(q)
}

/** Every model to add: the ticked ones in the listing's order, each by its ID, then the rows with an ID. */
export function chosenModels(listed: ListedModel[], selected: string[], added: AddedModel[]): ChosenModel[] {
  const ticked = listed.filter((m) => selected.includes(m.id)).map((m) => ({ name: m.id, providerId: m.id }))
  const typed = added.filter((row) => row.providerId.trim()).map((row) => ({ name: nameOf(row), providerId: row.providerId.trim() }))
  return [...ticked, ...typed]
}

/** The provider's ID for each model whose name differs from it: the connection's `model_ids`. */
export function modelIdsOf(models: ChosenModel[]): Record<string, string> {
  return Object.fromEntries(models.filter((m) => m.name !== m.providerId).map((m) => [m.name, m.providerId]))
}

/** Why a row cannot be added yet, and whether adding it anyway would answer that. */
export interface RowProblem {
  message: string
  /** The problem is only that no test passed, which the person may overrule. */
  anyway: boolean
}

/** Why *row* cannot be added yet, or null when it can: it needs a passing test, or to be added anyway. */
export function rowProblem(row: AddedModel, taken: (name: string) => boolean): RowProblem | null {
  if (!row.providerId.trim()) return null
  const name = nameOf(row)
  if (taken(name)) return { message: `Another model here is already called ${name}. Give this one a different name.`, anyway: false }
  if (row.test?.outcome === 'bad_credentials') {
    return { message: 'The provider refused the credentials, so this model cannot be added with them.', anyway: false }
  }
  if (row.test?.outcome === 'ok' || row.addAnyway) return null
  return {
    message: row.test ? 'This model did not pass its test. Fix it and test again, or add it anyway.' : 'Test this model first, or add it anyway.',
    anyway: true,
  }
}

/** What a model test came to, as a row says it: a state, a short word, and what to do about it. */
export interface TestWords {
  status: Status
  word: string
  fix: string | null
}

const PROVIDER_WORD: Record<BackendKind, string> = {
  openai: 'The server',
  azure_openai: 'Azure',
  vertex_openai: 'Vertex AI',
  anthropic: 'Anthropic',
  bedrock: 'Bedrock',
  vertex_anthropic: 'Vertex AI',
  azure_anthropic: 'Foundry',
}

const NOT_FOUND_FIX: Record<BackendKind, string> = {
  openai: 'Check the ID against the models the server lists.',
  azure_openai: 'Check the deployment’s name in Azure AI Foundry: it is the name you gave it, not the model’s.',
  vertex_openai: 'Check the ID, and that the model is enabled for the project in Model Garden.',
  anthropic: 'Check the ID against Anthropic’s models, or your gateway’s.',
  bedrock: 'Check the ID. Most Claude models are called through an inference profile, such as eu.anthropic…',
  vertex_anthropic: 'Check the ID and its version, and that the model is enabled for the project in Model Garden.',
  azure_anthropic: 'Check the deployment’s name in Microsoft Foundry.',
}

const NO_ACCESS_FIX: Record<BackendKind, string> = {
  openai: 'Check what the key is allowed to call.',
  azure_openai: 'Give the identity the Cognitive Services OpenAI User role on the resource.',
  vertex_openai: 'Give the identity the Vertex AI User role, and enable the model for the project.',
  anthropic: 'Check what the key is allowed to call.',
  bedrock: 'Request access to the model in the Bedrock console, and allow bedrock:InvokeModel on it.',
  vertex_anthropic: 'Give the identity the Vertex AI User role, and enable the model for the project.',
  azure_anthropic: 'Give the identity access to the deployment.',
}

/** How a test reads in a row. */
export function testWords(result: ModelTestResult, kind: BackendKind): TestWords {
  const latency = result.latency_ms == null ? '' : ` · ${Math.round(result.latency_ms)} ms`
  switch (result.outcome) {
    case 'ok':
      return { status: 'ok', word: `Answers${latency}`, fix: null }
    case 'not_found':
      return { status: 'broken', word: `${PROVIDER_WORD[kind]} has no model by this ID`, fix: NOT_FOUND_FIX[kind] }
    case 'no_access':
      return { status: 'broken', word: 'These credentials may not call it', fix: NO_ACCESS_FIX[kind] }
    case 'bad_credentials':
      return { status: 'broken', word: 'The credentials were refused', fix: 'Fix them above and test again.' }
    case 'unreachable':
      return { status: 'broken', word: 'Nothing answered', fix: 'Check the address, and that the server is running.' }
    case 'other':
      return {
        status: 'attention',
        word: result.status_code ? `${PROVIDER_WORD[kind]} answered ${result.status_code}` : `${PROVIDER_WORD[kind]} refused it`,
        fix: null,
      }
  }
}

/** A token count in thousands, "128k"; below a thousand as it is. */
function compact(tokens: number): string {
  return tokens < 1000 ? String(tokens) : `${Number((tokens / 1000).toFixed(1))}k`
}

/** What the listing reported of a model's limits, as a short line: "max output 128k · context 200k". */
export function limitsWords(limits: DetectedLimits | undefined): string | null {
  if (!limits) return null
  const parts = [
    limits.max_output_tokens != null ? `max output ${compact(limits.max_output_tokens)}` : null,
    limits.context_length != null ? `context ${compact(limits.context_length)}` : null,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}
