/**
 * Cloud workspaces · Usage · Package caches: what each node's pull-through
 * package cache holds now, against the bounds it keeps to. The nodes are a
 * super admin's, and so is this; a node running a Fleet before 0.1.20
 * reports no cache, and its row says which Fleet it needs.
 */

import { Meter } from '../../../ui/Meter'
import type { CloudLive, LiveNode, LiveNodePackageCache } from '../live/types'
import { formatBytes } from './diskModel'

export const PACKAGE_CACHE_NOTE = 'Not reported yet: needs Fleet 0.1.20 on this node.'

/** How a cache stands, in the words of whoever runs the node. */
function standing(cache: LiveNodePackageCache): string {
  if (!cache.configured) return 'Not set up on this node.'
  if (!cache.enabled) return 'Switched off.'
  return cache.listening ? 'On.' : 'On, but not answering.'
}

/** How many of a cache's requests it served itself; null when it has had none. */
function served(cache: LiveNodePackageCache): string | null {
  const asked = cache.hits + cache.misses
  if (asked === 0) return null
  return `Served from the cache ${cache.hits.toLocaleString()} of ${asked.toLocaleString()} requests.`
}

function NodeCache({ node }: { node: LiveNode }) {
  const cache = node.package_cache
  if (!cache) {
    return (
      <li className="usage-disk-row">
        <div className="usage-disk-who">
          <span className="usage-disk-name">{node.node_id}</span>
        </div>
        <p className="usage-muted">{PACKAGE_CACHE_NOTE}</p>
      </li>
    )
  }
  const requests = served(cache)
  return (
    <li className="usage-disk-row">
      <div className="usage-disk-who">
        <span className="usage-disk-name">{node.node_id}</span>
        <span className="usage-muted">{standing(cache)}</span>
      </div>
      <div className="usage-disk-meters">
        {cache.enabled && (
          <Meter
            label="Stored"
            spokenLabel={`${node.node_id} · package cache`}
            readout={`${formatBytes(cache.bytes)} of ${formatBytes(cache.max_bytes)}`}
            ratio={cache.max_bytes ? cache.bytes / cache.max_bytes : 0}
            caption={`${cache.objects.toLocaleString()} of ${cache.max_objects.toLocaleString()} files`}
          />
        )}
        {requests && <p className="usage-disk-shared">{requests}</p>}
        {cache.last_error && <p className="usage-disk-shared">Last error: {cache.last_error}</p>}
      </div>
    </li>
  )
}

export function PackageCaches({ live, nodeId }: { live: CloudLive | undefined; nodeId: string | null }) {
  if (!live) return null
  const nodes = (live.nodes ?? []).filter((n) => !nodeId || n.node_id === nodeId)
  if (nodes.length === 0) return null
  return (
    <section className="usage-chart" aria-labelledby="usage-package-caches">
      <header className="usage-chart-head">
        <h2 id="usage-package-caches">Package caches</h2>
        <span className="usage-chart-key">What each node’s cache of packages holds now, against its limits</span>
      </header>
      <ul className="usage-disk-list" aria-label="Package cache by node">
        {nodes.map((n) => (
          <NodeCache key={n.node_id} node={n} />
        ))}
      </ul>
    </section>
  )
}
