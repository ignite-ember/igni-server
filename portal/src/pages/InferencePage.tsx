/**
 * Model connections: where igni sends requests, for every organisation.
 *
 * Every connection is probed whatever its source, and one that cannot be
 * reached stays listed with a "Failed" chip and the reason on its card:
 * "it is down" beats "it is gone". Admin-only, because addresses describe
 * a private network; changing them is a super admin's (SER-32).
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { ConnectionCard } from '../components/inference/ConnectionCard'
import { CONNECTION_STATE, problemOf } from '../components/inference/display'
import { INFERENCE_STATUS_KEY, nodesOf } from '../components/inference/fleet'
import { NodeDialog } from '../components/inference/NodeDialog'
import { RemoveConnectionDialog } from '../components/inference/RemoveConnectionDialog'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { InferenceStatus, NodeStatus } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { CardGrid } from '../ui/CardGrid'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell, type PageFrame } from '../ui/PageShell'
import { useToast } from '../ui/useToast'
import { countOf } from '../utils/plural'

/** Running counts change constantly, and this page is about "is it answering right now". */
const REFRESH_MS = 10_000

const fetchStatus = () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data)

/** The Model connections tab of Models & limits. */
export function InferencePage({ frame }: { frame?: PageFrame }) {
  useDocumentTitle(frame?.title ?? 'Model connections')
  const queryClient = useQueryClient()
  const toast = useToast()
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<NodeStatus | null>(null)
  const [testing, setTesting] = useState<string | null>(null)

  const statusQuery = useQuery({ queryKey: INFERENCE_STATUS_KEY, queryFn: fetchStatus, refetchInterval: REFRESH_MS })
  const forbidden = isAxiosError(statusQuery.error) && statusQuery.error.response?.status === 403

  const meQuery = useMe()
  const canManage = meQuery.data?.is_super_admin === true

  const remove = useMutation({
    mutationFn: (nodeId: string) => client.delete(`/portal/inference/nodes/${nodeId}`),
    onSuccess: (_, nodeId) => {
      setRemoving(null)
      void queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      toast({ title: `${nodeId} removed`, body: 'No organisation sends requests to it any more.' })
    },
  })

  /** Reading the status probes every connection, so a fresh read is the test. */
  async function test(node: NodeStatus) {
    setTesting(node.id)
    try {
      const fresh = await queryClient.fetchQuery({ queryKey: INFERENCE_STATUS_KEY, queryFn: fetchStatus, staleTime: 0 })
      const now = fresh.nodes.find((n) => n.id === node.id)
      if (!now) toast({ title: `${node.id} is gone`, body: 'It is no longer one of this server’s connections.' })
      else if (now.health.state === 'healthy')
        toast({ title: `${node.id} answered`, body: now.health.latency_ms != null ? `In ${Math.round(now.health.latency_ms)} ms.` : undefined })
      else toast({ title: `${node.id}: ${CONNECTION_STATE[now.health.state].word.toLowerCase()}`, body: problemOf(now) ?? undefined })
    } catch (err) {
      toast({ title: `Could not test ${node.id}`, body: refusalOf(err) })
    } finally {
      setTesting(null)
    }
  }

  const status = statusQuery.data
  const nodes = status ? nodesOf(status) : []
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
        <p className="help-line">Only a super admin can add or change connections: they serve every organisation.</p>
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
          <CardGrid label="Model connections">
            {nodes.map((node) => (
              <ConnectionCard
                key={node.id}
                node={node}
                canManage={canManage}
                testing={testing === node.id}
                onTest={() => void test(node)}
                onRemove={() => {
                  remove.reset()
                  setRemoving(node)
                }}
              />
            ))}
          </CardGrid>
        </>
      )}

      {status && <RegistrationNote status={status} />}

      {adding && <NodeDialog onClose={() => setAdding(false)} />}
      {removing && (
        <RemoveConnectionDialog
          id={removing.id}
          inFlight={removing.in_flight}
          busy={remove.isPending}
          error={remove.isError ? refusalOf(remove.error, 'Could not remove the connection.') : null}
          onConfirm={() => remove.mutate(removing.id)}
          onCancel={() => setRemoving(null)}
        />
      )}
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
