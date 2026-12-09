/**
 * Each model a connection has: the models it serves, those its server
 * listed beside them, and each one's own settings over the connection's
 * defaults. A model is on when it is served and not switched off.
 */

import type { BackendKind, DetectedLimits, PinnedNode, PinnedNodeUpdate } from '../../types'
import { INHERITED, type ModelSettingsDraft, modelSettingsDraftOf, modelSettingsFor, withModelSetting } from './nodeDraft'

/** The connection's query key; a super admin's view of another organisation's carries that organisation. */
export function nodeKey(nodeId: string, orgId: string | null = null): string[] {
  return orgId ? ['inference-node', nodeId, orgId] : ['inference-node', nodeId]
}

/** The connection's address. */
export function nodePath(nodeId: string): string {
  return `/portal/inference/nodes/${encodeURIComponent(nodeId)}`
}

/** Every model found on the connection: those it serves, then those its server listed beside them. */
export function foundModels(node: PinnedNode): string[] {
  return [...new Set([...node.models, ...(node.discovered_models ?? [])])]
}

/** A model's own settings, as typed; a model the connection does not serve is off. */
export function ownSettingsOf(node: PinnedNode, model: string): ModelSettingsDraft {
  if (!node.models.includes(model)) return { ...INHERITED, enabled: false }
  return modelSettingsDraftOf(node.model_settings ?? [])[model] ?? INHERITED
}

/** Whether *model* is switched on: served, and not switched off. */
export function isEnabled(node: PinnedNode, model: string): boolean {
  return ownSettingsOf(node, model).enabled !== false
}

/**
 * What saving one model sends: the models served, *model* added when it is
 * not yet served, and every served model's settings as stored with only
 * *model*'s replaced by *row*. Nothing about any other model changes.
 */
export function modelUpdate(node: PinnedNode, model: string, row: ModelSettingsDraft): Required<Pick<PinnedNodeUpdate, 'models' | 'model_settings'>> {
  const models = node.models.includes(model) ? node.models : [...node.models, model]
  const rows = withModelSetting(modelSettingsDraftOf(node.model_settings ?? []), model, row)
  return { models, model_settings: modelSettingsFor(models, rows) }
}

/** What adding *name*, the provider's *providerId*, to a saved connection sends: it served and switched on, beside the others. */
export function addedModelUpdate(node: PinnedNode, name: string, providerId: string): PinnedNodeUpdate {
  const update: PinnedNodeUpdate = modelUpdate(node, name, INHERITED)
  return name === providerId ? update : { ...update, model_ids: { ...node.model_ids, [name]: providerId } }
}

function figure(value: number | string): string {
  return Number(value).toLocaleString('en')
}

/** Whether the model takes images: its own setting, else the connection's. */
export function acceptsImages(node: PinnedNode, own: ModelSettingsDraft): boolean {
  return own.multimodal ?? node.multimodal
}

/** Who decided a model's longest reply: set on the model, the connection's default, or what its server reported. */
export type MaxOutputSource = 'set' | 'connection' | 'detected'

/** A model's longest reply on a connection and where it came from; both null when nothing sets or reports one. */
export interface MaxOutput {
  tokens: number | null
  source: MaxOutputSource | null
}

/** The kinds on Anthropic's Messages API, which requires a max output on every request. */
const MESSAGES_API_KINDS: ReadonlySet<BackendKind> = new Set<BackendKind>(['anthropic', 'bedrock', 'vertex_anthropic', 'azure_anthropic'])

/** Whether the connection serves Claude on the Messages API, where a prompt cache's lifetime can be set. */
export function servesClaude(node: PinnedNode): boolean {
  return servesClaudeKind(node.kind)
}

/** Whether *kind* is on the Messages API, where a prompt cache's lifetime can be set — asked before the connection exists. */
export function servesClaudeKind(kind: BackendKind): boolean {
  return MESSAGES_API_KINDS.has(kind)
}

/** What igni sends on the Messages API when nothing sets or reports a max output (igni-core's fallback). */
export const MESSAGES_API_FALLBACK_TOKENS = 8192

/** The note a Messages API model with no max output from any source shows. */
export const MAX_OUTPUT_REQUIRED = `Set a max output: this API requires one (igni uses ${figure(MESSAGES_API_FALLBACK_TOKENS)} until you do)`

const SOURCE_WORDS: Record<MaxOutputSource, string> = {
  set: 'set here',
  connection: "the connection's default",
  detected: 'reported by the server',
}

const CHIP_WORDS: Record<MaxOutputSource, string> = {
  set: 'set here',
  connection: 'connection default',
  detected: 'detected',
}

/** What the connection's server listing reported of *model*, by the name the server knows it by. */
export function detectedOf(node: PinnedNode, model: string): DetectedLimits | undefined {
  const listed = node.model_ids?.[model] ?? model
  return (node.detected_limits ?? []).find((found) => found.model === listed)
}

/** The model's longest reply: its own, else the connection's default, else what its server reported, else none. */
export function maxOutputOf(node: PinnedNode, own: ModelSettingsDraft, model: string): MaxOutput {
  if (own.maxOutputTokens) return { tokens: Number(own.maxOutputTokens), source: 'set' }
  if (node.max_output_tokens != null) return { tokens: node.max_output_tokens, source: 'connection' }
  const detected = detectedOf(node, model)?.max_output_tokens
  return detected != null ? { tokens: detected, source: 'detected' } : { tokens: null, source: null }
}

/** What the model's max output is with nothing set on it: what an empty field takes. */
export function inheritedMaxOutputOf(node: PinnedNode, model: string): MaxOutput {
  return maxOutputOf(node, INHERITED, model)
}

/** A max output and its source, as the model's page says it. */
export function maxOutputWords(limit: MaxOutput): string {
  if (limit.source === null || limit.tokens === null) return "Not reported — the provider's default applies, which can be lower than the model allows; set one to be sure"
  return `${figure(limit.tokens)} — ${SOURCE_WORDS[limit.source]}`
}

/** A max output and its source, as a model's card chip says it: "max output 128k · detected". */
export function maxOutputChip(limit: MaxOutput): string {
  if (limit.source === null || limit.tokens === null) return "max output · provider default"
  return `max output ${compact(limit.tokens)} · ${CHIP_WORDS[limit.source]}`
}

/** Whether the model must be given a max output: on the Messages API, with none from any source. */
export function needsMaxOutput(node: PinnedNode, limit: MaxOutput): boolean {
  return MESSAGES_API_KINDS.has(node.kind) && limit.source === null
}

/** What an empty max output field shows. */
export function maxOutputPlaceholder(node: PinnedNode, model: string): string {
  const inherited = inheritedMaxOutputOf(node, model)
  return inherited.tokens === null ? "not set" : String(inherited.tokens)
}

/** The context length the server reported for *model*, as the page says it; null when it reported none. */
export function contextLengthWords(node: PinnedNode, model: string): string | null {
  const context = detectedOf(node, model)?.context_length
  return context == null ? null : `${figure(context)} — reported by the server`
}

/** A token count in thousands, "128k" or "32.8k"; below a thousand as it is. */
function compact(tokens: number): string {
  if (tokens < 1000) return String(tokens)
  return `${Number((tokens / 1000).toFixed(1))}k`
}

/** The model's requests at a time as a card says it, "(default)" when it is the connection's. */
export function concurrencyWords(node: PinnedNode, own: ModelSettingsDraft): string {
  return own.maxConcurrent ? figure(own.maxConcurrent) : `${figure(node.max_concurrent)} (default)`
}

/** What an empty requests-at-a-time field takes, as its hint says it. */
export function inheritedConcurrencyWords(node: PinnedNode): string {
  return `the connection's ${figure(node.max_concurrent)}`
}
