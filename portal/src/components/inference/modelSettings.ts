/**
 * Each model a connection has: the models it serves, those its server
 * listed beside them, and each one's own settings over the connection's
 * defaults. A model is on when it is served and not switched off.
 */

import type { PinnedNode, PinnedNodeUpdate } from '../../types'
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

function figure(value: number | string): string {
  return Number(value).toLocaleString('en')
}

/** Whether the model takes images: its own setting, else the connection's. */
export function acceptsImages(node: PinnedNode, own: ModelSettingsDraft): boolean {
  return own.multimodal ?? node.multimodal
}

/** The model's longest reply as a card says it, "(default)" when it is the connection's. */
export function maxOutputWords(node: PinnedNode, own: ModelSettingsDraft): string {
  if (own.maxOutputTokens) return figure(own.maxOutputTokens)
  return node.max_output_tokens == null ? 'family default' : `${figure(node.max_output_tokens)} (default)`
}

/** The model's requests at a time as a card says it, "(default)" when it is the connection's. */
export function concurrencyWords(node: PinnedNode, own: ModelSettingsDraft): string {
  return own.maxConcurrent ? figure(own.maxConcurrent) : `${figure(node.max_concurrent)} (default)`
}

/** What an empty max output field takes, as its hint says it. */
export function inheritedMaxOutputWords(node: PinnedNode): string {
  return node.max_output_tokens == null ? 'the family default (the connection sets none)' : `the connection's ${figure(node.max_output_tokens)}`
}

/** What an empty max output field shows. */
export function maxOutputPlaceholder(node: PinnedNode): string {
  return node.max_output_tokens == null ? 'family default' : String(node.max_output_tokens)
}

/** What an empty requests-at-a-time field takes, as its hint says it. */
export function inheritedConcurrencyWords(node: PinnedNode): string {
  return `the connection's ${figure(node.max_concurrent)}`
}
