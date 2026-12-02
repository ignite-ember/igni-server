/** A producer's card: name, profile, how long it has been awake, CPU and memory. */

import { Meter } from '../../../ui/Meter'
import { StatusChip } from '../../../ui/StatusChip'
import type { Status } from '../../../ui/StatusDot'
import { awakeFor, formatMib, STATE_WORD } from './liveModel'
import type { LiveProducer, LiveState } from './types'

const CHIP: Record<LiveState, Status> = { working: 'live', idle: 'ok', waking: 'attention', suspending: 'attention', asleep: 'off' }
const KIND_WORD = { person: 'Person', app: 'App', space: 'Space' } as const

export function LiveCard({ producer: p, now, compact = false }: { producer: LiveProducer; now: number; compact?: boolean }) {
  const awake = awakeFor(p, now)
  const ceiling = p.memory_ceiling_mib
  return (
    <div className={`live-card${compact ? ' live-card--compact' : ''}`}>
      <div className="live-card-head">
        <span className="live-card-name">{p.name}</span>
        <StatusChip status={CHIP[p.state]}>{STATE_WORD[p.state]}</StatusChip>
      </div>
      <p className="live-card-meta">
        {[KIND_WORD[p.kind], p.profile ?? 'No profile', awake ? `awake ${awake}` : p.paused ? 'paused in memory' : 'using no memory', !compact && p.node_id ? `on ${p.node_id}` : null]
          .filter(Boolean)
          .join(' · ')}
      </p>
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
