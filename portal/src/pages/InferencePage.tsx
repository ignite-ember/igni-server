/**
 * Model connections, a super admin's read-only overview: each
 * organisation's own connections under its name, and the deployment's own
 * backends (static config and self-registered GPU nodes) that serve every
 * organisation.
 *
 * Every connection belongs to one organisation and is managed in it: the
 * super admin switches to that organisation in the organisation menu to
 * change one. Each is probed whatever its source, and one that cannot be
 * reached stays listed with a "Failed" chip and the reason on its card.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { ConnectionCard } from '../components/inference/ConnectionCard'
import { connectionPath, INFERENCE_STATUS_KEY } from '../components/inference/fleet'
import { NodeDialog } from '../components/inference/NodeDialog'
import { OVERVIEW_KEY } from '../components/inference/useOverviewOrgs'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { InferenceOverview, InferenceStatus, NodeStatus } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { CardGrid } from '../ui/CardGrid'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell, type PageFrame } from '../ui/PageShell'
import { countOf } from '../utils/plural'

/** Running counts change constantly, and this page is about "is it answering right now". */
const REFRESH_MS = 10_000

/** The Model connections tab of Models & limits. */
export function InferencePage({ frame }: { frame?: PageFrame }) {
  useDocumentTitle(frame?.title ?? 'Model connections')
  const overview = useQuery({
    queryKey: OVERVIEW_KEY,
    queryFn: () => client.get<InferenceOverview>('/portal/inference/overview').then((r) => r.data),
    refetchInterval: REFRESH_MS,
  })
  // Only for whether GPU clusters may connect themselves.
  const status = useQuery({
    queryKey: INFERENCE_STATUS_KEY,
    queryFn: () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data),
  })
  const forbidden = isAxiosError(overview.error) && overview.error.response?.status === 403
  const [addingTo, setAddingTo] = useState<{ id: string; name: string } | null>(null)

  const data = overview.data
  const organisations = data ? [...data.organisations].sort((a, b) => a.name.localeCompare(b.name)) : []
  const nodes = data ? [...data.deployment, ...organisations.flatMap((o) => o.connections)] : []
  const unwell = nodes.filter((n) => n.health.state !== 'healthy').length
  const busy = nodes.reduce((sum, n) => sum + n.in_flight, 0)
  const capacity = nodes.reduce((sum, n) => sum + n.max_concurrent, 0)

  return (
    <PageShell
      title={frame?.title ?? 'Model connections'}
      tabs={frame?.tabs}
      subtitle="Where igni sends requests, for every organisation. Each organisation manages its own connections."
      serverScope
      tools={
        !forbidden && (
          <Button
            variant="icon"
            label="Refresh"
            icon={<Icon name="refresh" />}
            busy={overview.isFetching && !overview.isPending}
            onClick={() => void overview.refetch()}
          />
        )
      }
    >
      {forbidden && (
        <PageEmpty
          icon="lock"
          title="Super admins only"
          hint="This is every organisation's connections. Your organisation's own are on its Models & limits page."
        />
      )}

      {overview.isError && !forbidden && <Banner title="Could not load the connections">{refusalOf(overview.error)}</Banner>}

      {overview.isPending && <PageLoading label="Checking the connections…" />}

      {data && nodes.length === 0 && (
        <PageEmpty
          icon="plug"
          title="No model connections"
          hint="Nothing answers requests on this server, so chat and indexing both fail. An organisation adds a connection on its Models & limits page."
        />
      )}

      {data && nodes.length > 0 && (
        <p className="help-line" data-testid="connections-summary">
          {countOf(nodes.length, 'connection')} · {busy} of {capacity} request slots busy
          {unwell > 0 && (
            <>
              {' · '}
              <span style={{ color: 'var(--warning-text)' }}>
                {unwell} {unwell === 1 ? 'needs' : 'need'} attention
              </span>
            </>
          )}
        </p>
      )}
      {data && data.deployment.length > 0 && (
        <Group
          title="Every organisation’s"
          hint="Set in the server’s configuration or connected by a GPU cluster itself; they serve every organisation."
          nodes={data.deployment}
        />
      )}
      {organisations.map((o) => (
        <Group
          key={o.org_id}
          title={o.name}
          hint={
            o.connections.length > 0
              ? `${o.name}'s own connections. Open one to manage it for ${o.name}.`
              : `${o.name} has no connections of its own.`
          }
          nodes={o.connections}
          hrefOf={(node) => `${connectionPath(node.id)}?org=${encodeURIComponent(o.org_id)}`}
          onAdd={() => setAddingTo({ id: o.org_id, name: o.name })}
          addLabel={`Add a connection to ${o.name}`}
        />
      ))}

      {status.data && <RegistrationNote status={status.data} />}
      {addingTo && <NodeDialog forOrganisation orgId={addingTo.id} onClose={() => setAddingTo(null)} />}
    </PageShell>
  )
}

/** One organisation's connections, each opening its page for that organisation, or the deployment's own. */
function Group({
  title,
  hint,
  nodes,
  hrefOf,
  onAdd,
  addLabel,
}: {
  title: string
  hint: string
  nodes: NodeStatus[]
  hrefOf?: (node: NodeStatus) => string
  onAdd?: () => void
  addLabel?: string
}) {
  return (
    <section aria-label={title}>
      <header className="panel-group-head">
        <h2 className="panel-group-title">{title}</h2>
        {onAdd && (
          <span className="panel-group-actions">
            <Button size="sm" icon={<Icon name="plus" />} onClick={onAdd} aria-label={addLabel}>
              Add connection
            </Button>
          </span>
        )}
      </header>
      <p className="help-line">{hint}</p>
      {nodes.length > 0 && (
        <CardGrid label={title}>
          {nodes.map((node) => (
            <ConnectionCard
              key={node.id}
              node={node}
              canManage={false}
              href={hrefOf?.(node)}
              testing={false}
              onTest={() => {}}
              onRemove={() => {}}
            />
          ))}
        </CardGrid>
      )}
    </section>
  )
}

/** "Nothing has connected itself" and "that is switched off" look identical, and need different fixes. */
function RegistrationNote({ status }: { status: InferenceStatus }) {
  return (
    <details className="disclosure">
      <summary>Advanced: let GPU clusters connect themselves</summary>
      <p className="help-line">
        {status.registration_enabled
          ? `On. A GPU cluster may connect itself when it starts, and must check in every ${status.heartbeat_interval_seconds} s. One that stops checking in is taken out of use on its own.`
          : 'Off. To let a GPU cluster announce itself when it starts, set node_registration_token in the server config.'}
      </p>
    </details>
  )
}
