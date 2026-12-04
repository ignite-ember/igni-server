/** The usage history for one range, refetched each minute while the range ends now. */

import { useQuery } from '@tanstack/react-query'

import client from '../../../api/client'
import { useDocumentVisible } from '../live/useCloudLive'
import { rangeBounds, type UsageRange } from './usageModel'
import type { CloudUsageHistory } from './types'

export const USAGE_POLL_MS = 60_000

export async function fetchCloudUsage(orgId: string, range: UsageRange, now = new Date()): Promise<CloudUsageHistory> {
  const { from, to } = rangeBounds(range, now)
  const r = await client.get<CloudUsageHistory>(`/portal/orgs/${orgId}/cloud-usage`, { params: { from: from.toISOString(), to: to.toISOString() } })
  return r.data
}

export function useCloudUsage(orgId: string, range: UsageRange) {
  const visible = useDocumentVisible()
  return useQuery({
    queryKey: ['cloud-usage', orgId, range.preset, range.day ?? null],
    queryFn: () => fetchCloudUsage(orgId, range),
    enabled: !!orgId,
    refetchInterval: visible && range.preset !== 'day' ? USAGE_POLL_MS : false,
    refetchIntervalInBackground: false,
  })
}
