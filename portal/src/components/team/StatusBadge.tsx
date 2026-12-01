import { StateLabel } from '@primer/react'

import type { TeamMemberStatus } from '../../types'

/** `passwordNotSet`: an active account still holding the temporary password an admin issued. */
export function StatusBadge({ status, passwordNotSet = false }: { status: TeamMemberStatus; passwordNotSet?: boolean }) {
  switch (status) {
    case 'active':
      // Hollow like an invitation: the account exists, but nobody has signed in and chosen a password.
      if (passwordNotSet) return <StateLabel status="issueDraft" variant="small">Password not set</StateLabel>
      return <StateLabel status="issueOpened" variant="small">Active</StateLabel>
    case 'invited':
      // `issueDraft` renders a hollow dashed circle — empty in the middle,
      // signalling "pending acceptance" without implying success or failure.
      return <StateLabel status="issueDraft" variant="small">Invited</StateLabel>
    case 'deactivated':
      return <StateLabel status="issueClosedNotPlanned" variant="small">Deactivated</StateLabel>
  }
}
