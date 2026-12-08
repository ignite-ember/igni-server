/** The keep-awake window: what an operator may ask for, and how a deadline reads. */

import { formatExact } from '../../../ui/dates'
import type { LiveKind } from '../live/types'
import type { KeepAwakeKind } from './types'

/** The windows an operator may ask for, from the shortest to the longest. */
export const HOLD_DURATIONS: { label: string; seconds: number }[] = [
  { label: '15 min', seconds: 900 },
  { label: '1 h', seconds: 3600 },
  { label: '4 h', seconds: 14400 },
]

/** The durations an operator may ask for that fit the cap the server names. */
export function holdDurations(maxSeconds: number): { label: string; seconds: number }[] {
  if (maxSeconds <= 0) return HOLD_DURATIONS
  const fitting = HOLD_DURATIONS.filter((d) => d.seconds <= maxSeconds)
  return fitting.length > 0 ? fitting : [HOLD_DURATIONS[0]]
}

/** "7 Dec 2026, 18:30": when a window ends, in the reader's own clock. */
export function formatUntil(until: string): string {
  return formatExact(until) ?? '—'
}

/** The kind a producer is held awake as: an app's own workspace, or a space's. A person's workspace is not held. */
export function keepAwakeKind(kind: LiveKind): KeepAwakeKind | null {
  return kind === 'app' || kind === 'space' ? kind : null
}
