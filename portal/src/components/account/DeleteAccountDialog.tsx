import { useMutation } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { useAuth } from '../../auth/useAuth'
import type { DeleteAccountResponse } from '../../types'
import { ConfirmDialog } from '../../ui/ConfirmDialog'

/** Deleting your own account; typing your address confirms. */
export function DeleteAccountDialog({
  email,
  onClose,
  returnFocusRef,
}: {
  email: string
  onClose: () => void
  returnFocusRef: React.RefObject<HTMLButtonElement | null>
}) {
  const { logout } = useAuth()

  const deleteMutation = useMutation({
    mutationFn: () => client.delete<DeleteAccountResponse>('/portal/me').then((r) => r.data),
    onSuccess: () => {
      onClose()
      logout()
    },
  })

  return (
    <ConfirmDialog
      title="Delete your account?"
      consequence="This permanently deletes your account, removes you from every organisation and erases your data. It can't be undone."
      confirmLabel="Delete account"
      danger
      typeToConfirm={email}
      busy={deleteMutation.isPending}
      error={deleteMutation.isError ? refusalOf(deleteMutation.error) : undefined}
      onCancel={onClose}
      onConfirm={() => deleteMutation.mutate()}
      returnFocusRef={returnFocusRef}
    />
  )
}
