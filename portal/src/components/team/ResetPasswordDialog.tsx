import { ConfirmationDialog, Text } from '../../ui/legacy'

import type { TeamMember } from '../../types'

/** Confirms issuing a member a temporary password: it signs them out everywhere. */
export function ResetPasswordDialog({
  member,
  onClose,
}: {
  member: TeamMember
  onClose: (confirmed: boolean) => void
}) {
  return (
    <ConfirmationDialog
      title="Reset password?"
      confirmButtonContent="Reset password"
      cancelButtonContent="Cancel"
      width="large"
      className="confirm-dialog-lg"
      onClose={(gesture) => onClose(gesture === 'confirm')}
    >
      <Text size="medium">
        <Text weight="semibold">{member.full_name ?? member.email}</Text> gets a temporary password, shown to you
        once, and is signed out of every device. Their current password stops working, and they choose a new one the
        next time they sign in.
      </Text>
    </ConfirmationDialog>
  )
}
