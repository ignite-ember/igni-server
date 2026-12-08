/**
 * The keep-awake windows of one organisation: which workspaces are held
 * awake, and the operator's own hold and release.
 *
 * The portal's routes (`GET /portal/orgs/{org_id}/keep-awake`, and `PUT`
 * and `DELETE /portal/orgs/{org_id}/producers/{kind}/{id}/keep-awake`) name a
 * producer the way the cloud view does: its kind and its id.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useMemo } from 'react'

import client from '../../../api/client'
import { refusalOf } from '../../../api/refusal'
import { useToast } from '../../../ui/useToast'
import { useDocumentVisible } from '../live/useCloudLive'
import type { HoldRequest, KeepAwakeList, KeepAwakeView, KeepAwakeWindow, ReleaseRequest } from './types'

/** A window changes rarely, so it is read far less often than the live view. */
export const KEEP_AWAKE_POLL_MS = 30_000

const queryKey = (orgId: string) => ['keep-awake', orgId]

/** The windows the organisation holds awake, and the longest it may hold one. */
export interface KeepAwakeRead {
  windows: KeepAwakeWindow[]
  maxSeconds: number
}

/** The windows the organisation holds awake; a server without the route holds none. */
export async function fetchKeepAwake(orgId: string): Promise<KeepAwakeRead> {
  try {
    const r = await client.get<KeepAwakeList>(`/portal/orgs/${orgId}/keep-awake`)
    return { windows: r.data.workspaces ?? [], maxSeconds: r.data.max_keep_awake_s ?? 0 }
  } catch (e) {
    if (isAxiosError(e) && e.response?.status === 404) return { windows: [], maxSeconds: 0 }
    throw e
  }
}

export function useKeepAwake(orgId: string): KeepAwakeView {
  const queryClient = useQueryClient()
  const toast = useToast()
  const visible = useDocumentVisible()

  const read = useQuery({
    queryKey: queryKey(orgId),
    queryFn: () => fetchKeepAwake(orgId),
    enabled: !!orgId,
    refetchInterval: visible ? KEEP_AWAKE_POLL_MS : false,
    refetchIntervalInBackground: false,
  })

  const windows = useMemo(() => read.data?.windows ?? [], [read.data])
  const maxSeconds = read.data?.maxSeconds ?? 0

  const hold = useMutation({
    mutationFn: async (request: HoldRequest) => {
      try {
        await client.put(`/portal/orgs/${orgId}/producers/${request.kind}/${encodeURIComponent(request.id)}/keep-awake`, { seconds: request.seconds })
      } catch (e) {
        throw new Error(refusalOf(e, 'That did not work. Try again.'), { cause: e })
      }
    },
    onSuccess: (_data, request) => {
      void queryClient.invalidateQueries({ queryKey: queryKey(orgId) })
      toast({ title: 'Held awake', body: `${request.name} will not idle before the window ends.` })
    },
  })

  const release = useMutation({
    mutationFn: async (request: ReleaseRequest) => {
      try {
        await client.delete(`/portal/orgs/${orgId}/producers/${request.kind}/${encodeURIComponent(request.id)}/keep-awake`)
      } catch (e) {
        throw new Error(refusalOf(e, 'That did not work. Try again.'), { cause: e })
      }
    },
    onSuccess: (_data, request) => {
      void queryClient.invalidateQueries({ queryKey: queryKey(orgId) })
      toast({ title: 'Hold cleared', body: `${request.name} may idle again.` })
    },
  })

  return {
    windows,
    maxSeconds,
    held: (kind, id) => windows.find((w) => w.kind === kind && w.id === id),
    hold: (request) => hold.mutateAsync(request),
    release: (request) => release.mutateAsync(request),
  }
}
