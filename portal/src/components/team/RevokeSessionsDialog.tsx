import { ConfirmDialog } from '../../ui/ConfirmDialog'

import type { TeamMember } from '../../types'

/**
 * Sign-out-everywhere confirmation. Confirmed rather than immediate: it is
 * not destructive — they can sign in again — but it does end whatever they
 * were in the middle of on every machine, and it is one menu item away
 * from "Deactivate".
 */
export function RevokeSessionsDialog({ member, onClose }: { member: TeamMember; onClose: (confirmed: boolean) => void }) {
  return (
    <ConfirmDialog
      title="Sign out of every device?"
      confirmLabel="Sign out everywhere"
      onConfirm={() => onClose(true)}
      onCancel={() => onClose(false)}
      consequence={
        <p>
          Every token <strong>{member.full_name ?? member.email}</strong> currently holds — portal, CLI and editor — stops
          working immediately. They keep their account and their access to this organisation, and can sign in again
          whenever they like.
        </p>
      }
    />
  )
}
