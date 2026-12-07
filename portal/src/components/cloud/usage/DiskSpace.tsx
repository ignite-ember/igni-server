/**
 * Cloud workspaces · Usage · Disk used: how full each workspace's own disks
 * are now, one meter per disk, and for a super admin each node's
 * filesystems. Fleet measures them every 30 seconds while a workspace is on
 * a node (awake or paused); an older Fleet measures nothing, and the section
 * says which Fleet it needs.
 */

import { Callout } from '../../../ui/Callout'
import { Meter } from '../../../ui/Meter'
import type { CloudLive, LiveDisk, LiveNode, LiveNodeDisk, LiveProducer } from '../live/types'
import { formatBytes, reportsDiskSpace } from './diskModel'

export const DISK_SPACE_NOTE = 'Not reported yet: needs Fleet 0.1.16. From then on Fleet measures how much of each workspace’s disks is used, every 30 seconds.'
export const NODE_DISK_NOTE = 'Not reported yet: needs Fleet 0.1.16 on this node.'
export const NO_VOLUME_USE = 'Its guest image does not report the space its files use yet: this is what the node holds for it.'

/** A workspace's own disks by name, in the order they are shown. */
const OWN: Record<string, string> = { volume: 'Workspace volume', memory: 'Memory state' }
/** A shared disk's word in the shared line. */
const SHARED: Record<string, string> = { image: 'image', layer: 'packages layer', base: 'warm base' }
const NODE_DISK: Record<string, string> = { data: 'Node data', volumes: 'Volume storage' }

function ratio(part: number, whole: number | null): number {
  return whole ? part / whole : 0
}

/** One of the workspace's own disks as a meter: used against its size, and what the node holds when that says more. */
function OwnDisk({ disk, owner }: { disk: LiveDisk; owner: string }) {
  const label = OWN[disk.disk] ?? disk.disk
  const size = disk.size_bytes
  const of = size ? ` of ${formatBytes(size)}` : ''
  if (disk.used_bytes === null && disk.allocated_bytes === null) return <Meter label={label} spokenLabel={`${owner} · ${label}`} readout="Not measured" ratio={0} />
  if (disk.used_bytes === null) {
    const held = disk.allocated_bytes ?? 0
    return <Meter label={label} spokenLabel={`${owner} · ${label}`} readout={`${formatBytes(held)} held${of}`} ratio={ratio(held, size)} caption={NO_VOLUME_USE} />
  }
  const held = disk.allocated_bytes
  const caption = disk.disk === 'volume' && held !== null && held !== disk.used_bytes ? `The node holds ${formatBytes(held)} for it.` : undefined
  return <Meter label={label} spokenLabel={`${owner} · ${label}`} readout={`${formatBytes(disk.used_bytes)}${of}`} ratio={ratio(disk.used_bytes, size)} caption={caption} />
}

/** The read-only disks a workspace shares with others on its node: named once, never counted as its own. */
function SharedLine({ disks }: { disks: LiveDisk[] }) {
  if (disks.length === 0) return null
  const parts = disks.map((d) => `${SHARED[d.disk] ?? d.disk} ${formatBytes(d.used_bytes ?? d.size_bytes ?? 0)}`)
  return <p className="usage-disk-shared">Shared read-only with other workspaces: {parts.join(' · ')}</p>
}

function Workspace({ producer: p }: { producer: LiveProducer }) {
  const disks = p.disks ?? []
  const own = disks.filter((d) => !d.shared).sort((a, b) => (a.disk === 'volume' ? -1 : b.disk === 'volume' ? 1 : a.disk.localeCompare(b.disk)))
  return (
    <li className="usage-disk-row">
      <div className="usage-disk-who">
        <span className="usage-disk-name">{p.name}</span>
        <span className="usage-muted">{p.node_id ? `on ${p.node_id}` : 'not on a node'}</span>
      </div>
      <div className="usage-disk-meters">
        {own.map((d) => (
          <OwnDisk key={d.disk} disk={d} owner={p.name} />
        ))}
        <SharedLine disks={disks.filter((d) => d.shared)} />
      </div>
    </li>
  )
}

function NodeDisks({ node }: { node: LiveNode }) {
  if (!node.disks) {
    return (
      <li className="usage-disk-row">
        <div className="usage-disk-who">
          <span className="usage-disk-name">{node.node_id}</span>
        </div>
        <p className="usage-muted">{NODE_DISK_NOTE}</p>
      </li>
    )
  }
  return (
    <li className="usage-disk-row">
      <div className="usage-disk-who">
        <span className="usage-disk-name">{node.node_id}</span>
      </div>
      <div className="usage-disk-meters">
        {node.disks.map((d: LiveNodeDisk) => {
          const label = NODE_DISK[d.disk] ?? d.disk
          if (d.used_bytes === null || !d.size_bytes) return <Meter key={d.disk} label={label} spokenLabel={`${node.node_id} · ${label}`} readout="Not measured" ratio={0} />
          return (
            <Meter
              key={d.disk}
              label={label}
              spokenLabel={`${node.node_id} · ${label}`}
              readout={`${formatBytes(d.used_bytes)} of ${formatBytes(d.size_bytes)}`}
              ratio={d.used_bytes / d.size_bytes}
              caption={d.available_bytes !== null ? `${formatBytes(d.available_bytes)} free` : undefined}
            />
          )
        })}
      </div>
    </li>
  )
}

export function DiskSpace({ live, nodeId }: { live: CloudLive | undefined; nodeId: string | null }) {
  if (!live) return null
  const measured = live.producers.filter((p) => p.disks && p.disks.length > 0 && (!nodeId || p.node_id === nodeId))
  const nodes = (live.nodes ?? []).filter((n) => !nodeId || n.node_id === nodeId)
  let body
  if (!reportsDiskSpace(live)) body = <Callout>{DISK_SPACE_NOTE}</Callout>
  else if (measured.length === 0) body = <p className="usage-side-empty">{nodeId ? `No workspace is on ${nodeId} now.` : 'No workspace is on a node now. A workspace’s disks are measured while it is awake or paused.'}</p>
  else
    body = (
      <ul className="usage-disk-list" aria-label="Disk used by workspace">
        {measured.map((p) => (
          <Workspace key={`${p.kind}:${p.producer_id}`} producer={p} />
        ))}
      </ul>
    )
  return (
    <section className="usage-chart" aria-labelledby="usage-disk-space">
      <header className="usage-chart-head">
        <h2 id="usage-disk-space">Disk used</h2>
        <span className="usage-chart-key">Each workspace’s own disks now, against their size</span>
      </header>
      {body}
      {nodes.length > 0 && (
        <>
          <h3 className="usage-disk-subtitle">Node disks</h3>
          <ul className="usage-disk-list" aria-label="Disk used by node">
            {nodes.map((n) => (
              <NodeDisks key={n.node_id} node={n} />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
