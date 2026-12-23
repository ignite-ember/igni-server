/** Cloud workspaces · Usage · Now: who is awake right now, one tile per producer, and who waits for room; polled while visible. */

import { useEffect, useMemo, useState } from 'react'

import { Callout } from '../../../ui/Callout'
import { Icon } from '../../../ui/Icon'
import { Meter } from '../../../ui/Meter'
import { PageLoading } from '../../../ui/PageShell'
import { Switch } from '../../../ui/Switch'
import type { KeepAwakeView } from '../keepawake/types'
import { HeldBack } from './HeldBack'
import { LiveCard } from './LiveCard'
import { LiveGrid } from './LiveGrid'
import { formatDuration, formatMib, nextOrder } from './liveModel'
import type { CloudLiveRead } from './useCloudLive'
import type { LiveNode, LiveProducer, VmKilledEvent, VmRefusedWake } from './types'
import { latestFor } from './useVmEvents'
import { Waiting } from './Waiting'
import './live.css'

export const SAMPLE_NOTE = 'Sample data — this server does not report live workspaces yet'

/** Producers in display order: first-seen positions are kept across updates. */
function useStableProducers(producers: LiveProducer[] | undefined): LiveProducer[] {
  const [seen, setSeen] = useState<{ from: LiveProducer[] | undefined; order: string[] }>(() => ({ from: producers, order: producers ? nextOrder([], producers) : [] }))
  let order = seen.order
  if (seen.from !== producers) {
    order = producers ? nextOrder(seen.order, producers) : seen.order
    setSeen({ from: producers, order })
  }
  return useMemo(() => {
    if (!producers) return []
    const byId = new Map(producers.map((p) => [p.producer_id, p]))
    return order.map((id) => byId.get(id)).filter((p): p is LiveProducer => !!p)
  }, [producers, order])
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(t)
  }, [])
  return now
}

function Stat({ value, label, hint }: { value: string; label: string; hint?: string }) {
  return (
    <div className="live-stat">
      <span className="live-stat-value">{value}</span>
      <span className="live-stat-label">{label}</span>
      {hint && <span className="live-stat-hint">{hint}</span>}
    </div>
  )
}

function Legend() {
  return (
    <ul className="live-legend" aria-label="Legend">
      <li>
        <span className="live-swatch live-swatch--working" aria-hidden="true" /> working
      </li>
      <li>
        <span className="live-swatch live-swatch--idle" aria-hidden="true" /> awake, idle
      </li>
      <li>
        <span className="live-swatch live-swatch--asleep" aria-hidden="true" /> asleep: paused or on disk (awake means running)
      </li>
      <li>
        <Icon name="grid" size={14} /> an app
      </li>
      <li>
        <Icon name="person" size={14} /> a person
      </li>
    </ul>
  )
}

function NodeHead({ node, count }: { node: LiveNode | null; count: number }) {
  if (!node) return <h3 className="live-node-title">Asleep · not on a node · {count}</h3>
  return (
    <div className="live-node-head">
      <h3 className="live-node-title">
        {node.node_id} · {node.vms} {node.vms === 1 ? 'VM' : 'VMs'}
      </h3>
      {node.memory_capacity_mib ? (
        <Meter label="Memory" readout={`${formatMib(node.memory_used_mib)} of ${formatMib(node.memory_capacity_mib)}`} ratio={node.memory_used_mib / node.memory_capacity_mib} />
      ) : (
        <span className="live-stat-hint">{formatMib(node.memory_used_mib)} in use</span>
      )}
    </div>
  )
}

/** The live view's read, as the page's one poll of it holds it. */
export interface LiveRead {
  data: CloudLiveRead | undefined
  isError: boolean
}

/** The workspaces the cloud lost without saving them, newest first, each in its own sentence. */
function Stopped({ events, producers }: { events: VmKilledEvent[]; producers: LiveProducer[] }) {
  const name = (e: VmKilledEvent) => producers.find((p) => p.kind === e.producer.kind && p.producer_id === e.producer.id)?.name ?? e.producer.id
  return (
    <section className="live-waiting" aria-labelledby="live-stopped-head">
      <h3 id="live-stopped-head">Stopped unexpectedly</h3>
      <ul>
        {events.map((e) => (
          <li key={e.event_id}>
            <strong>{name(e)}</strong>
            <span className="live-waiting-why">{e.summary}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function LiveNow({ query: q, killed, refusedWakes, keepAwake }: { query: LiveRead; killed?: VmKilledEvent[]; refusedWakes?: VmRefusedWake[]; keepAwake?: KeepAwakeView }) {
  const now = useNow()
  const producers = useStableProducers(q.data?.live.producers)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [byNode, setByNode] = useState(false)

  const live = q.data?.live
  const nodes = live?.nodes ?? null
  const selected = producers.find((p) => p.producer_id === selectedId) ?? null

  if (!live) {
    return q.isError ? <Callout tone="attention">Could not read the live view. It retries every few seconds.</Callout> : <PageLoading />
  }
  const s = live.summary
  const groups: { node: LiveNode | null; items: LiveProducer[] }[] = byNode && nodes
    ? [
        ...nodes.map((n) => ({ node: n, items: producers.filter((p) => p.node_id === n.node_id) })),
        { node: null, items: producers.filter((p) => !p.node_id || !nodes.some((n) => n.node_id === p.node_id)) },
      ].filter((g) => g.items.length > 0)
    : [{ node: null, items: producers }]
  return (
    <div className="live">
      {q.data?.sample && <Callout>{SAMPLE_NOTE}</Callout>}
      <div className="live-stats">
        <Stat value={`${s.awake} / ${s.producers_total}`} label="Awake now" />
        <Stat
          value={s.memory_capacity_mib ? `${formatMib(s.memory_used_mib)} / ${formatMib(s.memory_capacity_mib)}` : formatMib(s.memory_used_mib)}
          label="Memory in use"
        />
        <Stat value={formatDuration(s.awake_seconds_today)} label="Awake time today" />
        {live.waiting && <Stat value={live.stale ? '—' : String(s.waiting ?? live.waiting.length)} label="Waiting" />}
        {live.stale && live.reported_at && <Stat value={`${formatDuration((now - Date.parse(live.reported_at)) / 1000)} ago`} label="Last seen" hint="The cloud has not reported since" />}
      </div>
      <section className="live-board" aria-label="Workspaces now">
        {nodes && (
          <div className="live-board-tools">
            <Switch checked={byNode} onChange={setByNode} label="By node" showLabel />
          </div>
        )}
        {groups.map((g) => (
          <div className="live-group" key={g.node?.node_id ?? 'all'}>
            {byNode && <NodeHead node={g.node} count={g.items.length} />}
            <LiveGrid producers={g.items} label={g.node ? `Workspaces on ${g.node.node_id}` : 'Workspaces'} now={now} selectedId={selectedId} onSelect={(id) => setSelectedId((cur) => (cur === id ? null : id))} keepAwake={keepAwake} />
          </div>
        ))}
        <Legend />
      </section>
      {selected && (
        <section className="live-detail" aria-label={`${selected.name} details`}>
          <LiveCard producer={selected} now={now} keepAwake={keepAwake} />
          {latestFor(killed, selected) && <p className="live-detail-note">{latestFor(killed, selected)?.summary}</p>}
        </section>
      )}
      {live.waiting && <Waiting waiting={live.waiting} now={now} />}
      {refusedWakes && refusedWakes.length > 0 && <HeldBack wakes={refusedWakes} producers={producers} />}
      {killed && killed.length > 0 && <Stopped events={killed} producers={producers} />}
    </div>
  )
}
