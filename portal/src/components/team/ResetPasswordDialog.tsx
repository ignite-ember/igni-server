import { ConfirmDialog } from '../../ui/ConfirmDialog'

import type { TeamMember } from '../../types'

/** Confirms issuing a member a temporary password: it signs them out everywhere. */
export function ResetPasswordDialog({ member, onClose }: { member: TeamMember; onClose: (confirmed: boolean) => void }) {
  return (
    <ConfirmDialog
      title="Reset password?"
      confirmLabel="Reset password"
      onConfirm={() => onClose(true)}
      onCancel={() => onClose(false)}
      consequence={
        <p>
          <strong>{member.full_name ?? member.email}</strong> gets a temporary password, shown to you once, and is signed out
          of every device. Their current password stops working, and they choose a new one the next time they sign in.
        </p>
      }
    />
  )
}
