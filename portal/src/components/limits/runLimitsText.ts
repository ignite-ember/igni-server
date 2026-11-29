import type { EffectiveRunLimits } from '../../types'

/** A set of limits as one sentence. */
export function describeRunLimits(limits: EffectiveRunLimits): string {
  const tokens = limits.max_turn_tokens === 0 ? 'no token ceiling' : `${limits.max_turn_tokens} tokens`
  const loops = limits.detect_loops ? 'a repeated call stops the turn' : 'repeated calls allowed'
  return `${limits.max_tool_calls} tool calls, ${limits.max_turn_seconds} s, ${tokens}, ${loops}`
}
