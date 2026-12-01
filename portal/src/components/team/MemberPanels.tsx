import type { ReactNode } from 'react'

import type { TeamMember } from '../../types'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Chip } from '../../ui/Chip'
import { formatRelative } from '../../ui/dates'
import { Icon } from '../../ui/Icon'
import { Panel } from '../../ui/Panel'
import { countOf } from '../../utils/plural'
import { MemberActions, type MemberActionHandlers } from './MemberActions'

/** What an invited card offers. */
export interface InviteHandlers {
  onResend: (member: TeamMember) => void
  onCancel: (member: TeamMember) => void
}

type Kind = 'admins' | 'members' | 'password' | 'invited' | 'deactivated'

const PANELS: { kind: Kind; title: string }[] = [
  { kind: 'admins', title: 'Admins' },
  { kind: 'members', title: 'Members' },
  { kind: 'password', title: 'Password not set' },
  { kind: 'invited', title: 'Invited' },
  { kind: 'deactivated', title: 'Deactivated' },
]

/** Which panel a person sits in: an unusual state wins over the role. */
function kindOf(m: TeamMember): Kind {
  if (m.status === 'invited') return 'invited'
  if (m.status === 'deactivated') return 'deactivated'
  // An account an admin made, still on its temporary password.
  if (m.must_change_password) return 'password'
  return m.role === 'admin' ? 'admins' : 'members'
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

/** The team as cards, in a panel per kind; empty panels are left out. */
export function MemberPanels({
  members,
  selfId,
  handlers,
  invites,
}: {
  members: TeamMember[]
  selfId: string | undefined
  handlers: MemberActionHandlers | null
  invites?: InviteHandlers | null
}) {
  return (
    <>
      {PANELS.map(({ kind, title }) => {
        const people = members.filter((m) => kindOf(m) === kind)
        if (people.length === 0) return null
        return (
          <Panel key={kind} title={title} count={countOf(people.length, 'person', 'people')}>
            {people.map((m) => (
              <PersonCard key={m.id} member={m} isSelf={m.id === selfId} handlers={handlers} invites={invites ?? null} />
            ))}
          </Panel>
        )
      })}
    </>
  )
}
