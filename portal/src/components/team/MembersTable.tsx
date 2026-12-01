import type { TeamMember } from '../../types'
import { Avatar } from '../../ui/Avatar'
import { Button } from '../../ui/Button'
import { Chip } from '../../ui/Chip'
import { formatExact, formatRelative } from '../../ui/dates'
import { Table, type Column } from '../../ui/Table'
import { formatTokens } from '../../utils/formatTokens'
import { MemberActions, type MemberActionHandlers } from './MemberActions'
import { roleLabel } from './roles'

/** What an invited row offers inline. */
export interface InviteHandlers {
  onResend: (member: TeamMember) => void
  onCancel: (member: TeamMember) => void
}

/** A chip only when the state is not the ordinary one. */
function StateChip({ member }: { member: TeamMember }) {
  if (member.status === 'invited') return <Chip tone="info">Invited</Chip>
  if (member.status === 'deactivated') return <Chip tone="faint">Deactivated</Chip>
  // An account an admin made, still on its temporary password.
  if (member.must_change_password) return <Chip tone="attention">Password not set</Chip>
  return null
}

function When({ value }: { value: string | null }) {
  return <span title={formatExact(value)}>{formatRelative(value)}</span>
}

/**
 * The member list. `handlers` is null for a viewer who is not an admin,
 * who gets no actions column. Usage columns appear only when someone has
 * used igni in the last 30 days.
 */
export function MembersTable({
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
  const anyUsage = members.some((m) => m.total_requests > 0 || m.total_tokens > 0)
  const columns: Column<TeamMember>[] = [
    {
      key: 'person',
      header: 'Person',
      width: anyUsage ? '30%' : '40%',
      render: (row) => (
        <span className="person-cell">
          <Avatar name={row.full_name ?? row.email} size="sm" />
          <span>
            <span className="cell-truncate" title={row.full_name ?? row.email}>
              {row.full_name ?? row.email} {row.id === selfId && <span className="faint small">(you)</span>}
            </span>
            {row.full_name && <span className="cell-sub">{row.email}</span>}
          </span>
        </span>
      ),
    },
    {
      key: 'role',
      header: <span title="Admins manage people, groups, models and settings. Members use igni.">Role</span>,
      width: '18%',
      render: (row) => (
        <span className="chip-row" style={{ alignItems: 'center' }}>
          <span>{roleLabel(row.role)}</span>
          <StateChip member={row} />
        </span>
      ),
    },
  ]
  if (anyUsage) {
    // Requests, not sessions: each chat request is a row in chat usage, and nothing records a session.
    columns.push(
      { key: 'requests', header: 'Requests (30d)', width: '11%', render: (row) => (row.total_requests > 0 ? row.total_requests : '—') },
      { key: 'tokens', header: 'Tokens (30d)', width: '10%', render: (row) => (row.total_tokens > 0 ? formatTokens(row.total_tokens) : '—') },
    )
  }
  columns.push(
    {
      key: 'activity',
      header: 'Last active',
      width: '20%',
      render: (row) =>
        row.status === 'invited' && invites ? (
          <span className="chip-row" style={{ flexWrap: 'nowrap' }}>
            <Button size="sm" variant="ghost" onClick={() => invites.onResend(row)} aria-label={`Resend invite to ${row.email}`}>
              Resend
            </Button>
            <Button size="sm" variant="ghost" onClick={() => invites.onCancel(row)} aria-label={`Cancel invite for ${row.email}`}>
              Cancel
            </Button>
          </span>
        ) : (
          <When value={row.last_active} />
        ),
    },
    { key: 'joined', header: 'Joined', width: '12%', render: (row) => <When value={row.joined_at} /> },
  )
  if (handlers) {
    columns.push({
      key: 'actions',
      header: <span className="ui-visually-hidden">Actions</span>,
      width: '48px',
      actions: true,
      render: (row) => <MemberActions member={row} isSelf={row.id === selfId} handlers={handlers} />,
    })
  }
  return <Table label="Members" columns={columns} rows={members} rowKey={(m) => m.id} />
}
