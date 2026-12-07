/**
 * The running limits' reads and writes. A 404 is a server without them
 * (before 0.15.0): the section is left out rather than shown broken.
 */

import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { isApplying } from './capacityText'
import type { AppCapacity, CapacityApplied, OrgCapacity, OrgCapacityBody, PlatformCapacityCaps, PlatformCapacityCapsBody, ProfileCapacity } from './types'

/** How often a saved setting is read again while the cloud applies it. */
export const APPLYING_POLL_MS = 5000

/** The body, or null when the server has no such route. */
async function orNull<T>(read: Promise<{ data: T }>): Promise<T | null> {
  try {
    return (await read).data
  } catch (e) {
    if (isAxiosError(e) && e.response?.status === 404) return null
    throw e
  }
}

/** Read again every few seconds while saved but not applied yet, so "Applying…" resolves by itself. */
function untilApplied(data: CapacityApplied | null | undefined): number | false {
  return isApplying(data ?? undefined) ? APPLYING_POLL_MS : false
}

/** A write whose refusal is the server's sentence, for the row to show. */
async function refusedAs<T>(write: Promise<T>): Promise<T> {
  try {
    return await write
  } catch (error) {
    throw new Error(refusalOf(error), { cause: error })
  }
}

export const capsKey: QueryKey = ['capacity', 'server']
export const orgKey = (orgId: string): QueryKey => ['capacity', 'org', orgId]
export const appKey = (appId: string): QueryKey => ['capacity', 'app', appId]
export const profileKey = (orgId: string, profileId: string): QueryKey => ['capacity', 'profile', orgId, profileId]

export function useCapacityCaps(enabled: boolean) {
  const queryClient = useQueryClient()
  const read = useQuery({
    queryKey: capsKey,
    queryFn: () => orNull(client.get<PlatformCapacityCaps>('/portal/capacity-caps')),
    enabled,
    refetchInterval: (q) => untilApplied(q.state.data),
  })
  const save = useMutation({
    mutationFn: (body: PlatformCapacityCapsBody) => refusedAs(client.put<PlatformCapacityCaps>('/portal/capacity-caps', body)),
    // Every level below inherits from the server's.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['capacity'] }),
  })
  return { read, save }
}

export function useOrgCapacity(orgId: string) {
  const queryClient = useQueryClient()
  const read = useQuery({
    queryKey: orgKey(orgId),
    queryFn: () => orNull(client.get<OrgCapacity>(`/portal/orgs/${orgId}/capacity`)),
    enabled: !!orgId,
    refetchInterval: (q) => untilApplied(q.state.data),
  })
  const done = () => queryClient.invalidateQueries({ queryKey: ['capacity'] })
  const saveOwn = useMutation({
    mutationFn: (own: number | null) => refusedAs(client.put(`/portal/orgs/${orgId}/capacity/own`, { own_max_running: own })),
    onSuccess: done,
  })
  const save = useMutation({
    mutationFn: (body: OrgCapacityBody) => refusedAs(client.put(`/portal/orgs/${orgId}/capacity`, body)),
    onSuccess: done,
  })
  return { read, save, saveOwn }
}

export function useAppCapacity(appId: string, enabled: boolean) {
  const queryClient = useQueryClient()
  const read = useQuery({
    queryKey: appKey(appId),
    queryFn: () => orNull(client.get<AppCapacity>(`/portal/apps/${appId}/capacity`)),
    enabled: enabled && !!appId,
    refetchInterval: (q) => untilApplied(q.state.data),
  })
  const save = useMutation({
    mutationFn: (body: AppCapacity['own']) => refusedAs(client.put(`/portal/apps/${appId}/capacity`, body)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: appKey(appId) }),
  })
  return { read, save }
}

export function useProfileCapacity(orgId: string, profileId: string) {
  const queryClient = useQueryClient()
  const read = useQuery({
    queryKey: profileKey(orgId, profileId),
    queryFn: () => orNull(client.get<ProfileCapacity>(`/portal/orgs/${orgId}/vm-profiles/${profileId}/capacity`)),
    enabled: !!orgId && !!profileId,
    refetchInterval: (q) => untilApplied(q.state.data),
  })
  const save = useMutation({
    mutationFn: (body: ProfileCapacity['own']) => refusedAs(client.put(`/portal/orgs/${orgId}/vm-profiles/${profileId}/capacity`, body)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: profileKey(orgId, profileId) }),
  })
  return { read, save }
}
