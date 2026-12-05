import { useQuery } from '@tanstack/react-query'

import client from '../api/client'
import type { VmProfilesOverview } from '../types'

/** The organisation's cloud workspace profiles and who has which; an admin's or a super admin's to read. */
export function useVmProfiles(orgId: string, enabled = true) {
  return useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: enabled && !!orgId,
  })
}
