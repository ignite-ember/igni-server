import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { useToast } from '../../ui/useToast'
import { invalidateMembership } from './membership'

export interface Move {
  userId: string
  name: string
  toGroupId: string
  toGroupName: string
}

/** Moving one person into a group, which takes them out of the one they are in; a toast says where they went. */
export function useMoveMember() {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: ({ userId, toGroupId }: Move) => client.post(`/portal/groups/${toGroupId}/members`, { user_id: userId }),
    onSuccess: (_data, move) => {
      invalidateMembership(queryClient)
      toast({ title: `${move.name} moved to ${move.toGroupName}`, body: 'They get its tools and agents on their next sync.' })
    },
  })
}
