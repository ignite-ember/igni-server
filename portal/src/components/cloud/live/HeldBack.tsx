/** Cloud workspaces · Usage · Now: the scheduled starts held back while the organisation's awake time is used up. */

import { formatMoment } from '../usage/usageModel'
import type { LiveProducer, VmRefusedWake } from './types'

export const HELD_BACK_WHY = "The organisation had used its month's awake time. Each workspace starts for its schedule once there is awake time again: at the start of the next month, or when the allowance is raised."

export function HeldBack({ wakes, producers }: { wakes: VmRefusedWake[]; producers: LiveProducer[] }) {
  const name = (w: VmRefusedWake) => producers.find((p) => p.kind === w.producer.kind && p.producer_id === w.producer.id)?.name ?? w.producer.id
  return (
    <section className="live-waiting" aria-labelledby="live-held-back-head">
      <h3 id="live-held-back-head">Scheduled starts held back</h3>
      <p className="live-waiting-empty live-held-back-why">{HELD_BACK_WHY}</p>
      <ul>
        {wakes.map((w) => (
          <li key={w.event_id}>
            <strong>{name(w)}</strong>
            <span className="live-waiting-facts">due {formatMoment(new Date(w.at))}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
