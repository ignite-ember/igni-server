/**
 * Model connections: where igni sends requests, for every organisation.
 *
 * Every connection is probed whatever its source, and one that cannot be
 * reached stays listed with a "Failed" chip and the reason on its card:
 * "it is down" beats "it is gone". Admin-only, because addresses describe
 * a private network. A super admin manages the shared connections here and
 * sees each organisation's own, under its name; an organisation admin
 * manages its own on the Models page.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { ConnectionCard } from '../components/inference/ConnectionCard'
import { INFERENCE_STATUS_KEY, nodesOf } from '../components/inference/fleet'
import { NodeDialog } from '../components/inference/NodeDialog'
import { scopeOf } from '../components/inference/scope'
import { useConnectionActions } from '../components/inference/useConnectionActions'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { DeploymentOrg, InferenceStatus, NodeStatus } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { CardGrid } from '../ui/CardGrid'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell, type PageFrame } from '../ui/PageShell'
import { countOf } from '../utils/plural'

/** Running counts change constantly, and this page is about "is it answering right now". */
const REFRESH_MS = 10_000

const fetchStatus = () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data)

/** The Model connections tab of Models & limits. */
export function InferencePage({ frame }: { frame?: PageFrame }) {
  useDocumentTitle(frame?.title ?? 'Model connections')
  const [adding, setAdding] = useState(false)
  const actions = useConnectionActions()

  const statusQuery = useQuery({ queryKey: INFERENCE_STATUS_KEY, queryFn: fetchStatus, refetchInterval: REFRESH_MS })
  const forbidden = isAxiosError(statusQuery.error) && statusQuery.error.response?.status === 403

  const meQuery = useMe()
  const canManage = meQuery.data?.is_super_admin === true
  const orgsQuery = useQuery({
    queryKey: ['deployment-organizations'],
    queryFn: () => client.get<DeploymentOrg[]>('/portal/deployment/organizations').then((r) => r.data),
    enabled: canManage,
  })

  const status = statusQuery.data
  const nodes = status ? nodesOf(status) : []
  const groups = groupsOf(nodes, orgsQuery.data)
  const unwell = nodes.filter((n) => n.health.state !== 'healthy').length

  return (
    <PageShell
      title={frame?.title ?? 'Model connections'}
      tabs={frame?.tabs}
      subtitle="Where igni sends requests. At least one connection must be working."
      serverScope
      tools={
        !forbidden && (
          <Button
            variant="icon"
            label="Refresh"
            icon={<Icon name="refresh" />}
            busy={statusQuery.isFetching && !statusQuery.isPending}
            onClick={() => void statusQuery.refetch()}
          />
        )
      }
      actions={
        !forbidden &&
        canManage && (
          <Button variant="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>
            Add connection
          </Button>
        )
      }
    >
      {!forbidden && meQuery.data && !canManage && (
        <p className="help-line">
          Only a super admin can add or change shared connections: they serve every organisation, or the ones the super admin
          chose. Your organisation&apos;s own are on the Models page.
        </p>
      )}

      {forbidden && (
        <PageEmpty
          icon="lock"
          title="Admins only"
          hint="Model connections describe the internal network your GPUs sit on. Ask a server admin if you need them."
        />
      )}

      {statusQuery.isError && !forbidden && <Banner title="Could not load the connections">{refusalOf(statusQuery.error)}</Banner>}

      {statusQuery.isPending && <PageLoading label="Checking the connections…" />}

      {status && nodes.length === 0 && (
        <PageEmpty
          icon="plug"
          title="No model connections"
          hint="Nothing answers requests on this server, so chat and indexing both fail. Add a connection to a GPU server or a cloud model service."
        />
      )}

      {status && nodes.length > 0 && (
        <>
          <p className="help-line" data-testid="connections-summary">
            {countOf(nodes.length, 'connection')} · {status.total_in_flight} of {status.total_capacity} request slots busy
            {unwell > 0 && (
              <>
                {' · '}
                <span style={{ color: 'var(--warning-text)' }}>
                  {unwell} {unwell === 1 ? 'needs' : 'need'} attention
                </span>
              </>
            )}
          </p>
          {groups.map((group) => (
            <section key={group.key} aria-label={group.title}>
              {(groups.length > 1 || group.key !== 'shared') && <h2 className="panel-group-title">{group.title}</h2>}
              <CardGrid label={group.title}>
                {group.nodes.map((node) => (
                  <ConnectionCard
                    key={node.id}
                    node={node}
                    canManage={canManage}
                    scopeLabel={group.chip}
                    testing={actions.testing === node.id}
                    onTest={() => void actions.test(node)}
                    onRemove={() => actions.askToRemove(node)}
                  />
                ))}
              </CardGrid>
            </section>
          ))}
        </>
      )}

      {status && <RegistrationNote status={status} />}

      {adding && <NodeDialog onClose={() => setAdding(false)} />}
      {actions.dialog}
    </PageShell>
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

interface ConnectionGroup {
  key: string
  title: string
  /** The chip each card carries: none for shared, the owner's name otherwise. */
  chip?: string
  nodes: NodeStatus[]
}

/**
 * The connections shared with every organisation, then those shared with chosen ones by how many, then each
 * organisation's own under its name; one group when every connection is shared with every organisation.
 */
function groupsOf(nodes: NodeStatus[], orgs: DeploymentOrg[] | undefined): ConnectionGroup[] {
  const everyone = nodes.filter((n) => scopeOf(n) === 'shared' && n.available_to !== 'chosen')
  const chosen = nodes.filter((n) => scopeOf(n) === 'shared' && n.available_to === 'chosen')
  const counts = [...new Set(chosen.map((n) => n.available_org_ids?.length ?? 0))].sort((a, b) => a - b)
  const narrowed = counts.map((count) => ({
    key: `chosen:${count}`,
    title: `Shared with ${countOf(count, 'organisation')}`,
    nodes: chosen.filter((n) => (n.available_org_ids?.length ?? 0) === count),
  }))
  const owners = [...new Set(nodes.filter((n) => scopeOf(n) === 'organization').map((n) => n.owner_org_id ?? ''))]
  const nameOf = (id: string) => orgs?.find((o) => o.id === id)?.display_name ?? 'An organisation'
  const owned = owners
    .map((id) => ({
      key: `org:${id}`,
      title: `${nameOf(id)}'s own`,
      chip: nameOf(id),
      nodes: nodes.filter((n) => scopeOf(n) === 'organization' && (n.owner_org_id ?? '') === id),
    }))
    .sort((a, b) => a.title.localeCompare(b.title))
  if (owned.length === 0 && narrowed.length === 0) return [{ key: 'shared', title: 'Model connections', nodes: everyone }]
  return [
    ...(everyone.length ? [{ key: 'shared', title: 'Shared with every organisation', nodes: everyone }] : []),
    ...narrowed,
    ...owned,
  ]
}
