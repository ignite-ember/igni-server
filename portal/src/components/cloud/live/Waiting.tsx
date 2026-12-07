/** Cloud workspaces · Usage · Now: the starts waiting for room, each with why, how long, its place and, when known, about when. */

import { useMemo } from 'react'

import { NOTHING_WAITING, waitFacts, whyWaiting } from '../../capacity/capacityText'
import type { OrgWaiter } from '../../capacity/types'

export function Waiting({ waiting, now }: { waiting: OrgWaiter[]; now: number }) {
  const rows = useMemo(() => [...waiting].sort((a, b) => Date.parse(a.since) - Date.parse(b.since) || a.position - b.position), [waiting])
  return (
    <section className="live-waiting" aria-labelledby="live-waiting-head">
      <h3 id="live-waiting-head">Waiting for room</h3>
      {rows.length === 0 ? (
        <p className="live-waiting-empty">{NOTHING_WAITING}</p>
      ) : (
        <ul>
          {rows.map((w) => (
            <li key={`${w.kind}:${w.producer_id}`} aria-label={w.name}>
              <strong>{w.name}</strong>
              <span className="live-waiting-why">{whyWaiting(w)}</span>
              <span className="live-waiting-facts">
                {waitFacts(w, now).map((fact) => (
                  <span key={fact}>{fact}</span>
                ))}
              </span>
              {w.detail?.message && (
                <details className="disclosure">
                  <summary>Details</summary>
                  <pre>{w.detail.node ? `${w.detail.node}: ${w.detail.message}` : w.detail.message}</pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
