import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import type { PinnedNode, PinnedNodeUpdate } from '../../types'
import { INFERENCE_STATUS_KEY } from './fleet'
import { nodeKey, nodePath } from './modelSettings'
import { useViewedOrg } from './useViewedOrg'

/**
 * Save part of a connection: its defaults, or its models and their
 * settings. The change shows at once (the cached connection is updated
 * before the answer), so a second change made before the first is answered
 * is built on the first rather than on what was stored. The server's answer
 * then replaces it; a refusal refetches what is stored.
 */
export function useNodeSave(nodeId: string) {
  const queryClient = useQueryClient()
  const org = useViewedOrg()
  const key = nodeKey(nodeId, org.orgId)
  const mutation = useMutation({
    mutationFn: (update: PinnedNodeUpdate) => client.patch<PinnedNode>(nodePath(nodeId), update, { params: org.params }).then((r) => r.data),
    onMutate: (update) => {
      const held = queryClient.getQueryData<PinnedNode>(key)
      if (held) queryClient.setQueryData<PinnedNode>(key, { ...held, ...update } as PinnedNode)
    },
    onSuccess: async (answer) => {
      queryClient.setQueryData(key, answer)
      await queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: key }),
  })
  /** The connection as it will be once every change sent so far lands: what the next change builds on. */
  const latest = (fallback: PinnedNode) => queryClient.getQueryData<PinnedNode>(key) ?? fallback
  return { ...mutation, latest }
}
