import { useQuery } from '@tanstack/react-query'

import client from '../../api/client'
import type { InferenceOverview } from '../../types'

/** The overview's query key, shared with the server's Models & limits page. */
export const OVERVIEW_KEY = ['inference-overview']

/** Every organisation with its name, from the overview: asked only when a super admin views another organisation's connection. */
export function useOverviewOrgs(orgId: string | null) {
  return useQuery({
    queryKey: OVERVIEW_KEY,
    queryFn: () => client.get<InferenceOverview>('/portal/inference/overview').then((r) => r.data),
    enabled: orgId !== null,
    select: (data) => data.organisations,
  })
}
