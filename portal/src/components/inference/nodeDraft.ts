import type {
  AuthMethodInfo,
  BackendKind,
  ConnectionDraft,
  DetectedLimits,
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
  /** The connection's longest reply, as typed; blank leaves each model to what its server reported. */
  maxOutputTokens: string
  /** Each served model's own settings, as stored: sent back, pruned to the models served, so a model taken off loses them. */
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

/** The help text of the maximum output field. */
export const MAX_OUTPUT_HINT =
  'The longest reply, in tokens, a request may ask of it; a request asking for more is held to this. Blank leaves each model to what its server reports, else the provider’s default, which can be lower than the model allows. The default for each of its models.'

/** The typed maximum output: a whole number, null when blank, undefined when it is not one. */
export function maxOutputOf(draft: NodeDraft): number | null | undefined {
  const text = draft.maxOutputTokens.trim()
  if (!text) return null
  const value = Number(text)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

/** The most a maximum output may be, as the server holds it. */
export const MAX_OUTPUT_TOKENS_BOUND = 1_000_000

/** The most requests at a time a model may be given, as the server holds it. */
export const MAX_CONCURRENT_BOUND = 10_000

/** One model's own settings, as typed: null and blank take the connection's default. */
export interface ModelSettingsDraft {
  enabled: boolean | null
  multimodal: boolean | null
  maxOutputTokens: string
  maxConcurrent: string
  /** Its own prompt cache lifetime; null takes the connection's. */
  promptCacheTtl: '5m' | '1h' | null
}

/** A model that sets nothing: every value the connection's default. */
export const INHERITED: ModelSettingsDraft = { enabled: null, multimodal: null, maxOutputTokens: '', maxConcurrent: '', promptCacheTtl: null }

/** Stored settings, by model, as typed. */
export function modelSettingsDraftOf(settings: ModelSettings[]): Record<string, ModelSettingsDraft> {
  return Object.fromEntries(
    settings.map((s) => [
      s.model,
      {
        enabled: s.enabled,
        multimodal: s.multimodal,
        maxOutputTokens: s.max_output_tokens == null ? '' : String(s.max_output_tokens),
        maxConcurrent: s.max_concurrent == null ? '' : String(s.max_concurrent),
        promptCacheTtl: s.prompt_cache_ttl ?? null,
      },
    ]),
  )
}

/** A typed whole number from 1 to *bound*; null when blank, undefined when it is not one. */
export function wholeUpTo(text: string, bound: number): number | null | undefined {
  const typed = text.trim()
  if (!typed) return null
  const value = Number(typed)
  return Number.isInteger(value) && value > 0 && value <= bound ? value : undefined
}

/** Why one model's settings cannot be saved, naming the model, or null when they can. */
export function modelRowProblem(model: string, row: ModelSettingsDraft, connectionMaxConcurrent: number): string | null {
  const most = Math.min(MAX_CONCURRENT_BOUND, connectionMaxConcurrent)
  if (wholeUpTo(row.maxOutputTokens, MAX_OUTPUT_TOKENS_BOUND) === undefined) {
    return `Max output tokens for ${model} is a whole number from 1 to 1,000,000, or blank.`
  }
  if (wholeUpTo(row.maxConcurrent, most) === undefined) {
    return `Requests at a time for ${model} is a whole number from 1 to ${most.toLocaleString('en')} (the connection's), or blank.`
  }
  return null
}

/** One model's settings to send, or null when it sets nothing. */
export function modelSettingOf(model: string, row: ModelSettingsDraft): ModelSettings | null {
  const setting: ModelSettings = {
    model,
    enabled: row.enabled,
    multimodal: row.multimodal,
    max_output_tokens: wholeUpTo(row.maxOutputTokens, MAX_OUTPUT_TOKENS_BOUND) ?? null,
    max_concurrent: wholeUpTo(row.maxConcurrent, MAX_CONCURRENT_BOUND) ?? null,
    prompt_cache_ttl: row.promptCacheTtl,
  }
  const setsSomething = [setting.enabled, setting.multimodal, setting.max_output_tokens, setting.max_concurrent, setting.prompt_cache_ttl].some(
    (value) => value !== null,
  )
  return setsSomething ? setting : null
}

/** The settings of each of *models*, in its order: only those that set something. */
export function modelSettingsFor(models: string[], rows: Record<string, ModelSettingsDraft>): ModelSettings[] {
  return models.flatMap((model) => {
    const setting = modelSettingOf(model, rows[model] ?? INHERITED)
    return setting ? [setting] : []
  })
}

/** *settings* with *model*'s own changed. */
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
      if (!url) return 'Enter the address.'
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
  if (isCloud(draft.kind) && !authComplete(method, draft.auth, check.secretStored ?? false)) {
    return 'The chosen authentication needs every field filled in.'
  }
  if (check.adding && !draft.nodeId.trim()) return 'Give the node a name.'
  return null
}

/**
 * Where the connection is and how it signs in, as the add page tests and
 * then sends it. An own server (or OpenAI) signs with its key when one was
 * typed and with nothing otherwise; a cloud with *method*, the chosen
 * method's row from the server.
 */
export function connectionDraftOf(draft: NodeDraft, method: AuthMethodInfo | undefined): ConnectionDraft {
  if (!isCloud(draft.kind)) {
    const key = draft.apiKey.trim()
    return { kind: draft.kind, base_url: draft.baseUrl.trim(), ...(key ? { auth: 'api_key', api_key: key } : { auth: 'none' }) }
  }
  if (!method) throw new Error('A cloud backend cannot be sent before its auth methods have loaded')
  return { kind: draft.kind, ...addressOf(draft, true), ...authFields(method, draft.auth) }
}

export function probeRequestOf(draft: NodeDraft): NodeProbeRequest {
  return { base_url: draft.baseUrl, api_key: draft.apiKey || undefined }
}

/** What the add form knows beyond the draft: what an own server listed. */
export interface AddContext {
  discovered?: string[]
  /** The limits that listing reported. */
  detected?: DetectedLimits[]
}

/** The add form's request. A cloud backend's needs *method*, the chosen method's row from the server. */
export function pinnedNodeOf(draft: NodeDraft, method: AuthMethodInfo | undefined, context: AddContext): PinnedNodeInput {
  if (!isCloud(draft.kind)) {
    return {
      node_id: draft.nodeId,
      base_url: draft.baseUrl,
      models: draft.models,
      api_key: draft.apiKey || undefined,
      ...(context.discovered ? { discovered_models: context.discovered } : {}),
      ...(context.detected?.length ? { detected_limits: context.detected } : {}),
      ...defaultsField(draft),
    }
  }
  if (!method) throw new Error('A cloud backend cannot be sent before its auth methods have loaded')
  return {
    node_id: draft.nodeId,
    kind: draft.kind,
    models: modelsIn(draft.modelsText),
    model_ids: parseModelIds(draft.modelIdsText).pairs,
    ...defaultsField(draft),
    ...addressOf(draft, true),
    ...authFields(method, draft.auth),
  }
}

/** The connection's defaults for its models, a blank maximum left out so each model's reported one applies. */
function defaultsField(draft: NodeDraft): Pick<PinnedNodeInput, 'max_concurrent' | 'multimodal' | 'max_output_tokens'> {
  const value = maxOutputOf(draft)
  return { max_concurrent: draft.maxConcurrent, multimodal: draft.multimodal, ...(value ? { max_output_tokens: value } : {}) }
}

/**
 * The connection's own fields, saved whole so nothing is half-applied: where it is, what it
 * serves, how it signs in. Its defaults are saved on their own, and each model's settings go
 * back as stored, pruned to the models served. A secret goes only when one was typed — absent
 * keeps the stored one.
 */
export function pinnedNodeUpdateOf(draft: NodeDraft, method: AuthMethodInfo | undefined): PinnedNodeUpdate {
  const update: PinnedNodeUpdate = {
    models: modelsIn(draft.modelsText),
    model_settings: modelSettingsFor(modelsIn(draft.modelsText), draft.modelSettings),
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
