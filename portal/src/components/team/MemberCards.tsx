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
import { RankChip, RankPip } from '../people/Insignia'
import { rankOf } from '../people/ranks'
import { kindOf, type TeamTab } from './teamKinds'

/** What an invited card offers. */
export interface InviteHandlers {
  onResend: (member: TeamMember) => void
  onCancel: (member: TeamMember) => void
}

function PersonCard({
  member,
  isSelf,
  selfIsSuperAdmin,
  handlers,
  invites,
}: {
  member: TeamMember
  isSelf: boolean
  selfIsSuperAdmin: boolean
  handlers: MemberActionHandlers | null
  invites: InviteHandlers | null
}) {
  const name = member.full_name ?? member.email
  const invited = member.status === 'invited'
  const rank = rankOf(member, isSelf && selfIsSuperAdmin)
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
      description={member.full_name ? member.email : invited ? 'Has not joined yet' : undefined}
      actions={actions}
      badge={<RankPip rank={rank} />}
      tileDashed={invited}
      chips={
        <>
          <RankChip rank={rank} />
          {isSelf && <Chip>You</Chip>}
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
  selfIsSuperAdmin = false,
  handlers,
  invites,
}: {
  members: TeamMember[]
  tab: TeamTab
  selfId: string | undefined
  selfIsSuperAdmin?: boolean
  handlers: MemberActionHandlers | null
  invites?: InviteHandlers | null
}) {
  const shown = tab === 'all' ? members : members.filter((m) => kindOf(m) === tab)
  return (
    <CardGrid label="People">
      {shown.map((m) => (
        <PersonCard key={m.id} member={m} isSelf={m.id === selfId} selfIsSuperAdmin={selfIsSuperAdmin} handlers={handlers} invites={invites ?? null} />
      ))}
    </CardGrid>
  )
}
