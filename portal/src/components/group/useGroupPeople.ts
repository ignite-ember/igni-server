import { useQuery } from '@tanstack/react-query'

import client from '../../api/client'
import type { OrgGroupList, OrgGroupMemberList, OrgGroupMembershipList, TeamMemberList } from '../../types'

/**
 * Who is in a group, who is in the organisation, and which group each of
 * them is in now. React Query shares these between the People tab and its
 * "Move someone here" action, so each is asked for once.
 */
export function useGroupPeople(groupId: string, { active, isAdmin }: { active: boolean; isAdmin: boolean }) {
  const members = useQuery({
    queryKey: ['group-members', groupId],
    queryFn: () => client.get<OrgGroupMemberList>(`/portal/groups/${groupId}/members`).then((r) => r.data),
    enabled: active,
  })
  const team = useQuery({
    queryKey: ['team-members-select'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
    enabled: active,
  })
  // One call for everybody's group, rather than every other group's members one at a time.
  const memberships = useQuery({
    queryKey: ['group-memberships'],
    queryFn: () => client.get<OrgGroupMembershipList>('/portal/group-memberships').then((r) => r.data),
    enabled: active && isAdmin,
  })
  const groups = useQuery({
    queryKey: ['groups'],
    queryFn: () => client.get<OrgGroupList>('/portal/groups').then((r) => r.data),
    enabled: active && isAdmin,
  })
  return { members, team, memberships, groups }
}
