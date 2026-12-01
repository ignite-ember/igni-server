import type { ReactNode } from 'react'

import type { TeamMember } from '../../types'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Chip } from '../../ui/Chip'
import { formatRelative } from '../../ui/dates'
import { Icon } from '../../ui/Icon'
import { CardGrid } from '../../ui/CardGrid'
import { countOf } from '../../utils/plural'
import { MemberActions, type MemberActionHandlers } from './MemberActions'
import { kindOf, type TeamTab } from './teamKinds'

/** What an invited card offers. */
export interface InviteHandlers {
  onResend: (member: TeamMember) => void
  onCancel: (member: TeamMember) => void
}

function PersonCard({
  member,
  isSelf,
  handlers,
  invites,
}: {
  member: TeamMember
  isSelf: boolean
  handlers: MemberActionHandlers | null
  invites: InviteHandlers | null
}) {
  const name = member.full_name ?? member.email
  const invited = member.status === 'invited'
  const actions: ReactNode = (
    <>
      {invited && invites && (
        <>
          <Button variant="icon" size="sm" label={`Resend invite to ${member.email}`} icon={<Icon name="mail" />} onClick={() => invites.onResend(member)} />
          <Button variant="icon" size="sm" label={`Cancel invite for ${member.email}`} icon={<Icon name="close" />} onClick={() => invites.onCancel(member)} />
        </>
      )}
      {handlers && <MemberActions member={member} isSelf={isSelf} handlers={handlers} />}
    </>
  )
  return (
    <Card
      name={name}
      description={member.full_name ? member.email : member.role === 'admin' ? 'Admin' : 'Member'}
      actions={actions}
      chips={
        <>
          {isSelf && <Chip>You</Chip>}
          {member.full_name && (kindOf(member) === 'password' || kindOf(member) === 'deactivated') && (
            <Chip>{member.role === 'admin' ? 'Admin' : 'Member'}</Chip>
          )}
          {member.must_change_password && member.status === 'active' && <Chip tone="attention">Password not set</Chip>}
          {member.status === 'deactivated' && <Chip tone="faint">Deactivated</Chip>}
        </>
      }
      meta={[
        invited ? `Invited ${formatRelative(member.joined_at)}` : member.last_active ? `Active ${formatRelative(member.last_active)}` : 'Not active yet',
        invited ? null : `Joined ${formatRelative(member.joined_at)}`,
        member.total_requests > 0 ? countOf(member.total_requests, 'request') : null,
      ]}
    />
  )
}

/** The selected tab's people as one grid of cards. */
export function MemberCards({
  members,
  tab,
  selfId,
  handlers,
  invites,
}: {
  members: TeamMember[]
  tab: TeamTab
  selfId: string | undefined
  handlers: MemberActionHandlers | null
  invites?: InviteHandlers | null
}) {
  const shown = tab === 'all' ? members : members.filter((m) => kindOf(m) === tab)
  return (
    <CardGrid label="People">
      {shown.map((m) => (
        <PersonCard key={m.id} member={m} isSelf={m.id === selfId} handlers={handlers} invites={invites ?? null} />
      ))}
    </CardGrid>
  )
}
