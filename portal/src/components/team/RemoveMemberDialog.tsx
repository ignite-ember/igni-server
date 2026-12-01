import { ConfirmDialog } from '../../ui/ConfirmDialog'

import type { TeamMember } from '../../types'

/** Removing a member cannot be undone, so it asks first. */
export function RemoveMemberDialog({ member, onClose }: { member: TeamMember; onClose: (confirmed: boolean) => void }) {
  return (
    <ConfirmDialog
      title="Remove team member"
      confirmLabel="Remove"
      danger
      onConfirm={() => onClose(true)}
      onCancel={() => onClose(false)}
      consequence={
        <p>
          Are you sure you want to remove <strong>{member.full_name ?? member.email}</strong> from the team? This action
          cannot be undone.
        </p>
      }
    />
  )
}
