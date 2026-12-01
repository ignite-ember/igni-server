import { keepPreviousData, useQuery } from '@tanstack/react-query'

import client from '../api/client'
import type { OrgGroupList } from '../types'

/** Groups per page on the Groups list. */
export const GROUPS_PAGE_SIZE = 10

/** One page of the organisation's groups, with member and entry counts. */
export function useGroups(page = 0) {
  return useQuery({
    queryKey: ['groups', page],
    queryFn: () =>
      client
        .get<OrgGroupList>('/portal/groups', { params: { offset: page * GROUPS_PAGE_SIZE, limit: GROUPS_PAGE_SIZE } })
        .then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}
