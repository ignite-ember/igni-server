import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { InferenceStatus, NodeStatus } from '../../types'
import { useToast } from '../../ui/useToast'
import { CONNECTION_STATE, problemOf } from './display'
import { connectionName, INFERENCE_STATUS_KEY } from './fleet'
import { RemoveConnectionDialog } from './RemoveConnectionDialog'
import { scopeOf } from './scope'

const fetchStatus = () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data)

/** Test and remove for connection cards, and the confirm dialog removing needs. */
export function useConnectionActions() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [removing, setRemoving] = useState<NodeStatus | null>(null)
  const [testing, setTesting] = useState<string | null>(null)

  const remove = useMutation({
    mutationFn: (node: NodeStatus) => client.delete(`/portal/inference/nodes/${encodeURIComponent(node.id)}`),
    onSuccess: (_, node) => {
      const own = scopeOf(node) === 'organization'
      setRemoving(null)
      void queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      toast({
        title: `${connectionName(node)} removed`,
        body: own ? 'Your organisation stops sending requests to it.' : 'No organisation sends requests to it any more.',
      })
    },
  })

  /** Reading the status probes every connection, so a fresh read is the test. */
  async function test(node: NodeStatus) {
    setTesting(node.id)
    const name = connectionName(node)
    try {
      const fresh = await queryClient.fetchQuery({ queryKey: INFERENCE_STATUS_KEY, queryFn: fetchStatus, staleTime: 0 })
      const now = fresh.nodes.find((n) => n.id === node.id)
      if (!now) toast({ title: `${name} is gone`, body: 'It is no longer one of this server’s connections.' })
      else if (now.health.state === 'healthy')
        toast({ title: `${name} answered`, body: now.health.latency_ms != null ? `In ${Math.round(now.health.latency_ms)} ms.` : undefined })
      else toast({ title: `${name}: ${CONNECTION_STATE[now.health.state].word.toLowerCase()}`, body: problemOf(now) ?? undefined })
    } catch (err) {
      toast({ title: `Could not test ${name}`, body: refusalOf(err) })
    } finally {
      setTesting(null)
    }
  }

  const dialog = removing && (
    <RemoveConnectionDialog
      name={connectionName(removing)}
      inFlight={removing.in_flight}
      own={scopeOf(removing) === 'organization'}
      busy={remove.isPending}
      error={remove.isError ? refusalOf(remove.error, 'Could not remove the connection.') : null}
      onConfirm={() => remove.mutate(removing)}
      onCancel={() => setRemoving(null)}
    />
  )

  return {
    testing,
    test,
    askToRemove: (node: NodeStatus) => {
      remove.reset()
      setRemoving(node)
    },
    dialog,
  }
}
