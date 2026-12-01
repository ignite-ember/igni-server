/** The live cloud view, polled every 5 s while the page is visible; a 404 falls back to sample data. */

import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useEffect, useState } from 'react'

import client from '../../../api/client'
import { sampleCloudLive } from './sampleData'
import type { CloudLive } from './types'

export const LIVE_POLL_MS = 5000

export interface CloudLiveRead {
  live: CloudLive
  /** True: the server has no live endpoint; `live` is the built-in sample. */
  sample: boolean
}

/** Whether the document is visible, kept current. */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden')
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  return visible
}

export async function fetchCloudLive(orgId: string): Promise<CloudLiveRead> {
  try {
    const r = await client.get<CloudLive>(`/portal/orgs/${orgId}/cloud-live`)
    return { live: r.data, sample: false }
  } catch (e) {
    if (isAxiosError(e) && e.response?.status === 404) return { live: sampleCloudLive(), sample: true }
    throw e
  }
}

export function useCloudLive(orgId: string) {
  const visible = useDocumentVisible()
  return useQuery({
    queryKey: ['cloud-live', orgId],
    queryFn: () => fetchCloudLive(orgId),
    enabled: !!orgId,
    refetchInterval: visible ? LIVE_POLL_MS : false,
    refetchIntervalInBackground: false,
  })
}
