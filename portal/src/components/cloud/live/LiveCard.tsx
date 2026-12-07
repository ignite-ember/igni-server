/** A producer's card: name, profile, how long it has been awake, CPU and memory, and whether it is held awake. */

import { useState } from 'react'

import { Button } from '../../../ui/Button'
import { Meter } from '../../../ui/Meter'
import { StatusChip } from '../../../ui/StatusChip'
import type { Status } from '../../../ui/StatusDot'
import { formatUntil } from '../keepawake/keepAwakeModel'
import type { KeepAwakeView } from '../keepawake/types'
import { awakeFor, formatMib, STATE_WORD } from './liveModel'
import type { LiveProducer, LiveState } from './types'

const CHIP: Record<LiveState, Status> = { working: 'live', idle: 'ok', waking: 'attention', suspending: 'attention', asleep: 'off' }
const KIND_WORD = { person: 'Person', app: 'App', space: 'Space' } as const

export function LiveCard({ producer: p, now, compact = false, keepAwake }: { producer: LiveProducer; now: number; compact?: boolean; keepAwake?: KeepAwakeView }) {
  const awake = awakeFor(p, now)
  const ceiling = p.memory_ceiling_mib
  const [error, setError] = useState<string | null>(null)
  const held = keepAwake?.held(p.kind, p.producer_id)
  const clear = () => {
    if (!keepAwake || !held) return
    setError(null)
    keepAwake.release({ kind: held.kind, id: held.id, name: held.name }).catch((e: unknown) => setError(e instanceof Error ? e.message : 'That did not work. Try again.'))
  }
  return (
    <div className={`live-card${compact ? ' live-card--compact' : ''}`}>
      <div className="live-card-head">
        <span className="live-card-name">{p.name}</span>
        <StatusChip status={CHIP[p.state]}>{STATE_WORD[p.state]}</StatusChip>
      </div>
      <p className="live-card-meta">
        {[KIND_WORD[p.kind], p.profile ?? 'No profile', awake ? `awake ${awake}` : p.paused ? 'paused in memory' : 'using no memory', !compact && p.node_id ? `on ${p.node_id}` : null, held ? `held awake until ${formatUntil(held.keep_awake_until)}` : null]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {held && !compact && (
        <p className="live-card-hold">
          <Button variant="secondary" size="sm" label={`Clear the hold on ${p.name}`} onClick={clear}>
            Clear the hold
          </Button>
          {error && (
            <span className="ui-error" role="alert">
              {error}
            </span>
          )}
        </p>
      )}
      {p.state !== 'asleep' && (
        <div className="live-card-meters">
          {p.cpu_pct !== null && <Meter label="CPU" readout={`${Math.round(p.cpu_pct)}%`} ratio={p.cpu_pct / 100} />}
          {p.memory_used_mib !== null && (
            <Meter
              label="Memory"
              readout={ceiling ? `${formatMib(p.memory_used_mib)} of ${formatMib(ceiling)}` : formatMib(p.memory_used_mib)}
              ratio={ceiling ? p.memory_used_mib / ceiling : 0}
            />
          )}
        </div>
      )}
    </div>
  )
}
