import { SecretsSection } from '../secrets/SecretsSection'
import type { TeamMember } from '../../types'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'

/** An admin's view of one member's own secrets: names only, given to that member's cloud igni alone. */
export function MemberSecretsDialog({ member, onClose }: { member: TeamMember; onClose: () => void }) {
  const name = member.full_name ?? member.email
  return (
    <Dialog
      title={`${name}'s secrets`}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <SecretsSection
        path={`/portal/members/${encodeURIComponent(member.user_id)}/secrets`}
        who={`Only ${name}'s own cloud igni's agents get these, as environment variables in their shell commands. They override group secrets of the same name.`}
      />
    </Dialog>
  )
}
