import type { InferenceStatus } from '../../types'
import type { Status } from '../../ui/StatusDot'

export interface TeamAiStatus {
  status: Status
  /** The word beside the dot. */
  word: string
  /** One plain sentence under it, if there is more to say. */
  detail: string | null
  /** The models the working connections serve. */
  models: string[]
}

/** Whether the team's AI works, read from every model connection. */
export function teamAiStatus(inference: InferenceStatus): TeamAiStatus {
  const nodes = inference.nodes
  if (nodes.length === 0) {
    return { status: 'off', word: 'Not set up', detail: 'No model is connected yet, so nobody can use igni.', models: [] }
  }
  const working = nodes.filter((n) => n.health.state === 'healthy')
  const models = [...new Set(working.flatMap((n) => n.models))].sort()
  if (working.length === nodes.length) return { status: 'ok', word: 'Working', detail: null, models }
  const failing = nodes.filter((n) => n.health.state !== 'healthy')
  const cause = failing.find((n) => n.health.detail)?.health.detail ?? null
  if (working.length === 0) {
    return { status: 'broken', word: 'Not responding', detail: cause, models }
  }
  return {
    status: 'attention',
    word: 'Working',
    detail: `${failing.length} of ${nodes.length} connections ${failing.length === 1 ? 'is' : 'are'} not responding${cause ? `: ${cause}` : ''}.`,
    models,
  }
}
