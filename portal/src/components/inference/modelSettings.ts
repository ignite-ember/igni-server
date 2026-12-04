import type { PinnedNode } from '../../types'
import { INHERITED, type ModelSettingsDraft, modelSettingsDraftOf } from './nodeDraft'

/** A served model's own settings on *node*, as typed; every one the connection's when none were set. */
export function ownSettingsOf(node: PinnedNode, model: string): ModelSettingsDraft {
  return modelSettingsDraftOf(node.model_settings ?? [])[model] ?? INHERITED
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
