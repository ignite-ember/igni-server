import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { useOrg } from '../../auth/useOrg'
import type { DeleteOrgResponse } from '../../types'
import { ConfirmDialog } from '../../ui/ConfirmDialog'

/** Deleting an organisation removes everyone from it; typing its name confirms. */
export function DeleteOrgDialog({
  orgId,
  orgName,
  onClose,
  returnFocusRef,
}: {
  orgId: string
  orgName: string
  onClose: () => void
  returnFocusRef: React.RefObject<HTMLButtonElement | null>
}) {
  const queryClient = useQueryClient()
  const { organizations, switchOrg } = useOrg()

  const deleteMutation = useMutation({
    mutationFn: () => client.delete<DeleteOrgResponse>(`/portal/organizations/${orgId}`).then((r) => r.data),
    onSuccess: () => {
      const remaining = organizations.filter((o) => o.id !== orgId)
      if (remaining.length > 0) switchOrg(remaining[0].id)
      queryClient.invalidateQueries({ queryKey: ['me'] })
      onClose()
    },
  })

  return (
    <ConfirmDialog
      title={`Delete ${orgName}?`}
      consequence={
        <p>
          This permanently deletes <strong>{orgName}</strong> and removes all its members. It can't be undone.
        </p>
      }
      confirmLabel="Delete organisation"
      danger
      typeToConfirm={orgName}
      busy={deleteMutation.isPending}
      error={deleteMutation.isError ? refusalOf(deleteMutation.error) : undefined}
      onCancel={onClose}
      onConfirm={() => deleteMutation.mutate()}
      returnFocusRef={returnFocusRef}
    />
  )
}
