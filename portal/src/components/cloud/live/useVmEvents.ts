/** VMs the cloud lost without saving them and scheduled wakes it held back, last 30 days (`GET /portal/orgs/{org_id}/vm-events`); a 404 is none. */

import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../../../api/client'
import type { VmEvents, VmKilledEvent } from './types'
import { useDocumentVisible } from './useCloudLive'

export const VM_EVENTS_POLL_MS = 30_000

export async function fetchVmEvents(orgId: string): Promise<VmEvents> {
  try {
    const r = await client.get<VmEvents>(`/portal/orgs/${orgId}/vm-events`)
    return r.data
  } catch (e) {
    if (isAxiosError(e) && e.response?.status === 404) return { events: [] }
    throw e
  }
}

export function useVmEvents(orgId: string) {
  const visible = useDocumentVisible()
  return useQuery({
    queryKey: ['vm-events', orgId],
    queryFn: () => fetchVmEvents(orgId),
    enabled: !!orgId,
    refetchInterval: visible ? VM_EVENTS_POLL_MS : false,
    refetchIntervalInBackground: false,
  })
}

/** A producer's latest loss, if any (the list is newest first). */
export function latestFor(events: VmKilledEvent[] | undefined, p: { kind: string; producer_id: string }): VmKilledEvent | null {
  return events?.find((e) => e.producer.kind === p.kind && e.producer.id === p.producer_id) ?? null
}
