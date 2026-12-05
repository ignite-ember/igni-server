import { useQuery } from '@tanstack/react-query'

import client from '../../api/client'
import type { GroupExtensionList } from '../../types'
import type { AppGroupRef } from './FromGroup'

/** The extensions the app gets: its own list, or its group's while it is in one. */
export function useAppExtensions(appId: string, group: AppGroupRef | null) {
  return useQuery({
    queryKey: group ? ['group-extensions', group.id] : ['app-extensions', appId],
    queryFn: () =>
      client.get<GroupExtensionList>(group ? `/portal/groups/${group.id}/extensions` : `/portal/apps/${appId}/extensions`).then((r) => r.data),
  })
}
