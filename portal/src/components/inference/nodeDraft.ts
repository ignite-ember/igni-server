import type {
  AuthMethodInfo,
  BackendKind,
  ModelSettings,
  NodeProbeRequest,
  NodeProbeResult,
  PinnedNode,
  PinnedNodeInput,
  PinnedNodeUpdate,
} from '../../types'
import { type AuthDraft, authComplete, authFields } from './auth'
import { isCloud, KINDS } from './kinds'

/** The add and edit forms, as one value. */
export interface NodeDraft {
  kind: BackendKind
  nodeId: string
  baseUrl: string
  region: string
  project: string
  /** A GPU node's models, as its probe offered and the admin picked them. */
  models: string[]
  /** Models typed rather than probed: a cloud's, and every node's on the edit page. */
  modelsText: string
  /** `name = provider-name` lines: an Azure deployment, a Vertex model name. */
  modelIdsText: string
  maxConcurrent: number
  multimodal: boolean
  /** The connection's longest reply, as typed; blank is the model family's default. */
  maxOutputTokens: string
  /** Each served model's own settings, by model; a model absent here takes the connection's. */
  modelSettings: Record<string, ModelSettingsDraft>
  enabled: boolean
  /** A GPU node's key, which is its only secret. */
  apiKey: string
  auth: AuthDraft
}

export const EMPTY_DRAFT: NodeDraft = {
  kind: 'openai',
  nodeId: '',
  baseUrl: '',
  region: '',
  project: '',
  models: [],
  modelsText: '',
  modelIdsText: '',
  maxConcurrent: 64,
  multimodal: false,
  maxOutputTokens: '',
  modelSettings: {},
  enabled: true,
  apiKey: '',
  auth: { method: 'none', settings: {}, secret: '' },
}

/** A stored node, as the edit form starts from it. Its secrets are never sent back, so none is filled in. */
export function draftOf(node: PinnedNode): NodeDraft {
  return {
    ...EMPTY_DRAFT,
    kind: node.kind,
    nodeId: node.node_id,
    baseUrl: node.base_url,
    region: node.region ?? '',
    project: node.project ?? '',
    models: node.models,
    modelsText: node.models.join(', '),
    modelIdsText: modelIdsText(node.model_ids),
    maxConcurrent: node.max_concurrent,
    multimodal: node.multimodal,
    maxOutputTokens: node.max_output_tokens == null ? '' : String(node.max_output_tokens),
    modelSettings: modelSettingsDraftOf(node.model_settings ?? []),
    enabled: node.enabled,
    auth: { method: node.auth, settings: node.auth_settings, secret: '' },
  }
}

/** Comma-separated model ids, trimmed, empties dropped. */
export function modelsIn(text: string): string[] {
  return text
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
}

/** The provider names typed, and every non-blank line that is not `name = provider-id`. */
export interface ModelIds {
  pairs: Record<string, string>
  rejected: string[]
}

/** `name = provider-id` lines, one model each. A line that is not one is kept as rejected, never dropped. */
export function parseModelIds(text: string): ModelIds {
  const pairs: Record<string, string> = {}
  const rejected: string[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const parts = line.split('=')
    if (parts.length === 2 && parts[0].trim() && parts[1].trim()) pairs[parts[0].trim()] = parts[1].trim()
    else rejected.push(line)
  }
  return { pairs, rejected }
}

export function modelIdsText(modelIds: Record<string, string>): string {
  return Object.entries(modelIds)
    .map(([name, id]) => `${name} = ${id}`)
    .join('\n')
}

/** The help text of the maximum output field, naming the family defaults the server uses. */
export const MAX_OUTPUT_HINT =
  'The longest reply, in tokens, a request may ask of it; a request asking for more is held to this. Blank uses the model family’s default, e.g. 128,000 for current Claude models and GPT-5. The default for each of its models.'

/** The typed maximum output: a whole number, null when blank, undefined when it is not one. */
export function maxOutputOf(draft: NodeDraft): number | null | undefined {
  const text = draft.maxOutputTokens.trim()
  if (!text) return null
  const value = Number(text)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

/** The most a maximum output may be, as the server holds it. */
export const MAX_OUTPUT_TOKENS_BOUND = 1_000_000

/** The help text of the Models table. */
export const MODELS_TABLE_HINT =
  'Each model it serves. A blank cell takes the connection’s value above; a model switched off is neither routed to nor listed here.'

/** The most requests at a time a model may be given, as the server holds it. */
export const MAX_CONCURRENT_BOUND = 10_000

/** One model's row of the Models table, as typed: null and blank take the connection's value. */
export interface ModelSettingsDraft {
  enabled: boolean | null
  multimodal: boolean | null
  maxOutputTokens: string
  maxConcurrent: string
}

/** A row that sets nothing: every value the connection's. */
export const INHERITED: ModelSettingsDraft = { enabled: null, multimodal: null, maxOutputTokens: '', maxConcurrent: '' }

/** Stored settings, as the Models table starts from them. */
export function modelSettingsDraftOf(settings: ModelSettings[]): Record<string, ModelSettingsDraft> {
  return Object.fromEntries(
    settings.map((s) => [
      s.model,
      {
        enabled: s.enabled,
        multimodal: s.multimodal,
        maxOutputTokens: s.max_output_tokens == null ? '' : String(s.max_output_tokens),
        maxConcurrent: s.max_concurrent == null ? '' : String(s.max_concurrent),
      },
    ]),
  )
}

/** The models the connection serves, in its order: what the Models table has a row for. */
export function servedModels(draft: NodeDraft, adding: boolean): string[] {
  return adding && !isCloud(draft.kind) ? draft.models : modelsIn(draft.modelsText)
}

/** A typed whole number from 1 to *bound*; null when blank, undefined when it is not one. */
function wholeUpTo(text: string, bound: number): number | null | undefined {
  const typed = text.trim()
  if (!typed) return null
  const value = Number(typed)
  return Number.isInteger(value) && value > 0 && value <= bound ? value : undefined
}

/** Each served model's settings to send: only those that set something, in the order it serves them. */
export function modelSettingsOf(draft: NodeDraft, adding: boolean): ModelSettings[] {
  return servedModels(draft, adding).flatMap((model) => {
    const row = draft.modelSettings[model] ?? INHERITED
    const setting: ModelSettings = {
      model,
      enabled: row.enabled,
      multimodal: row.multimodal,
      max_output_tokens: wholeUpTo(row.maxOutputTokens, MAX_OUTPUT_TOKENS_BOUND) ?? null,
      max_concurrent: wholeUpTo(row.maxConcurrent, MAX_CONCURRENT_BOUND) ?? null,
    }
    const setsSomething = [setting.enabled, setting.multimodal, setting.max_output_tokens, setting.max_concurrent].some(
      (value) => value !== null,
    )
    return setsSomething ? [setting] : []
  })
}

/** Why a model's row cannot be saved, naming the model, or null when every row can. */
export function modelSettingsProblem(draft: NodeDraft, adding: boolean): string | null {
  const most = Math.min(MAX_CONCURRENT_BOUND, draft.maxConcurrent)
  for (const model of servedModels(draft, adding)) {
    const row = draft.modelSettings[model] ?? INHERITED
    if (wholeUpTo(row.maxOutputTokens, MAX_OUTPUT_TOKENS_BOUND) === undefined) {
      return `Max output tokens for ${model} is a whole number from 1 to 1,000,000, or blank.`
    }
    if (wholeUpTo(row.maxConcurrent, most) === undefined) {
      return `Requests at a time for ${model} is a whole number from 1 to ${most.toLocaleString('en')} (the connection's), or blank.`
    }
  }
  return null
}

/** The connection's own values, which a model's blank cell takes. */
export interface ConnectionDefaults {
  multimodal: boolean
  /** As typed; blank is the model family's default. */
  maxOutputTokens: string
  maxConcurrent: number
}

/** The connection's values in *draft*, as its Models table inherits them. */
export function connectionDefaultsOf(draft: NodeDraft): ConnectionDefaults {
  return { multimodal: draft.multimodal, maxOutputTokens: draft.maxOutputTokens, maxConcurrent: draft.maxConcurrent }
}

/** What a blank max output cell takes, as its placeholder says it. */
export function inheritedMaxOutput(defaults: ConnectionDefaults): string {
  const own = defaults.maxOutputTokens.trim()
  return own ? `${own} (default)` : 'family default'
}

/** What a blank requests-at-a-time cell takes. */
export function inheritedConcurrency(defaults: ConnectionDefaults): string {
  return `default (${defaults.maxConcurrent})`
}

/** *settings* with *model*'s row changed. */
export function withModelSetting(
  settings: Record<string, ModelSettingsDraft>,
  model: string,
  change: Partial<ModelSettingsDraft>,
): Record<string, ModelSettingsDraft> {
  return { ...settings, [model]: { ...(settings[model] ?? INHERITED), ...change } }
}

/**
 * Where a backend is: a URL, or a cloud project and region the server builds the URL from. A
 * blank optional URL means the provider's own: left out when adding, sent empty when editing,
 * so that clearing a gateway goes back to the provider rather than keeping the old one.
 */
export function addressOf(draft: NodeDraft, adding: boolean): Pick<PinnedNodeInput, 'base_url' | 'region' | 'project'> {
  switch (KINDS[draft.kind].address) {
    case 'project-region':
      return { region: draft.region.trim(), project: draft.project.trim() }
    case 'region':
      return { region: draft.region.trim() }
    case 'url-optional':
      return draft.baseUrl.trim() || !adding ? { base_url: draft.baseUrl.trim() } : {}
    case 'url':
      return { base_url: draft.baseUrl.trim() }
  }
}

/** Why the address cannot be saved, or null when it can. */
export function addressProblem(draft: NodeDraft): string | null {
  const url = draft.baseUrl.trim()
  const absolute = url.startsWith('http://') || url.startsWith('https://')
  switch (KINDS[draft.kind].address) {
    case 'project-region':
      return draft.project.trim() && draft.region.trim()
        ? null
        : `${KINDS[draft.kind].label} needs its project and region.`
    case 'region':
      return draft.region.trim() ? null : `${KINDS[draft.kind].label} needs its region.`
    case 'url-optional':
      return !url || absolute ? null : 'The address has to start with http:// or https://'
    case 'url':
      return absolute ? null : 'The address has to start with http:// or https://'
  }
}

/** What the form checking a draft knows: whether it adds, the GPU node's probe, whether a secret is stored. */
export interface DraftCheck {
  adding: boolean
  probe?: NodeProbeResult | null
  secretStored?: boolean
}

/**
 * Why the draft cannot be sent yet, or null when it can — the one rule set the add
 * dialog and the edit page both say, before the API would. Adding a GPU node needs
 * its address checked and a model picked from what it offered; everything else
 * needs its address and models typed. A cloud backend needs whatever its auth
 * method asks for, which cannot be known until the server's table has loaded.
 */
export function draftProblem(draft: NodeDraft, method: AuthMethodInfo | undefined, check: DraftCheck): string | null {
  if (check.adding && !isCloud(draft.kind)) {
    if (!check.probe) return 'Check the node first, to see which models it serves.'
    if (draft.models.length === 0) return 'Pick at least one model to route here.'
  } else {
    const address = addressProblem(draft)
    if (address) return address
    if (modelsIn(draft.modelsText).length === 0) {
      return 'A node needs at least one model, or nothing will ever be routed to it.'
    }
  }
  const [rejected] = parseModelIds(draft.modelIdsText).rejected
  if (rejected !== undefined) return `Each provider name is a line "name = provider-name", and this is not: ${rejected}`
  if (!(draft.maxConcurrent > 0)) return 'Concurrency has to be at least 1.'
  if (maxOutputOf(draft) === undefined) return 'Max output tokens is a whole number of at least 1, or blank.'
  const modelProblem = modelSettingsProblem(draft, check.adding)
  if (modelProblem) return modelProblem
  if (isCloud(draft.kind) && !authComplete(method, draft.auth, check.secretStored ?? false)) {
    return 'The chosen authentication needs every field filled in.'
  }
  if (check.adding && !draft.nodeId.trim()) return 'Give the node a name.'
  return null
}

export function probeRequestOf(draft: NodeDraft): NodeProbeRequest {
  return { base_url: draft.baseUrl, api_key: draft.apiKey || undefined }
}

/** The add form's request. A cloud backend's needs *method*, the chosen method's row from the server. */
export function pinnedNodeOf(draft: NodeDraft, method: AuthMethodInfo | undefined): PinnedNodeInput {
  if (!isCloud(draft.kind)) {
    return {
      node_id: draft.nodeId,
      base_url: draft.baseUrl,
      models: draft.models,
      api_key: draft.apiKey || undefined,
      max_concurrent: draft.maxConcurrent,
      multimodal: draft.multimodal,
      ...maxOutputField(draft),
    }
  }
  if (!method) throw new Error('A cloud backend cannot be sent before its auth methods have loaded')
  return {
    node_id: draft.nodeId,
    kind: draft.kind,
    models: modelsIn(draft.modelsText),
    model_ids: parseModelIds(draft.modelIdsText).pairs,
    max_concurrent: draft.maxConcurrent,
    multimodal: draft.multimodal,
    ...maxOutputField(draft),
    ...addressOf(draft, true),
    ...authFields(method, draft.auth),
  }
}

/** The add form's maximum output and each model's settings, each left out when blank so the defaults apply. */
function maxOutputField(draft: NodeDraft): Pick<PinnedNodeInput, 'max_output_tokens' | 'model_settings'> {
  const value = maxOutputOf(draft)
  const settings = modelSettingsOf(draft, true)
  return { ...(value ? { max_output_tokens: value } : {}), ...(settings.length ? { model_settings: settings } : {}) }
}

/**
 * The edit page's request: every field the page shows, so nothing is half-applied.
 * A secret goes only when one was typed — absent keeps the stored one.
 */
export function pinnedNodeUpdateOf(draft: NodeDraft, method: AuthMethodInfo | undefined): PinnedNodeUpdate {
  const update: PinnedNodeUpdate = {
    models: modelsIn(draft.modelsText),
    max_concurrent: draft.maxConcurrent,
    multimodal: draft.multimodal,
    max_output_tokens: maxOutputOf(draft) ?? null,
    model_settings: modelSettingsOf(draft, false),
    enabled: draft.enabled,
    ...addressOf(draft, false),
  }
  if (!isCloud(draft.kind)) return draft.apiKey ? { ...update, api_key: draft.apiKey } : update
  if (!method) throw new Error('A cloud backend cannot be saved before its auth methods have loaded')
  return { ...update, model_ids: parseModelIds(draft.modelIdsText).pairs, ...authFields(method, draft.auth) }
}

/** A name suggested from the address's first host label, or none for an unparseable URL. */
export function suggestedNodeId(baseUrl: string): string | null {
  try {
    return new URL(baseUrl).hostname.split('.')[0]
  } catch {
    return null
  }
}

/** `models` with `name` flipped, refusing to empty it: a node routed for no model does nothing. */
export function toggledModels(models: string[], name: string): string[] {
  const next = models.includes(name) ? models.filter((m) => m !== name) : [...models, name]
  return next.length === 0 ? models : next
}
