import type { TeamMember, TeamRole } from '../../types'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'
import { Menu, type MenuEntry } from '../../ui/Menu'
import { ROLE_OPTIONS } from './roles'

export interface MemberActionHandlers {
  onChangeRole: (member: TeamMember, role: TeamRole) => void
  onToggleStatus: (member: TeamMember) => void
  onRevokeSessions: (member: TeamMember) => void
  onResetPassword: (member: TeamMember) => void
  onSecrets: (member: TeamMember) => void
  onRemove: (member: TeamMember) => void
}

/** What the row menu offers for one member; empty for an invitation's status and for nobody else. */
function memberMenuItems(member: TeamMember, handlers: MemberActionHandlers): MenuEntry[] {
  const isActive = member.status === 'active'
  // Only active members can be deactivated and only deactivated ones reactivated; an invitation is neither.
  const canToggleStatus = isActive || member.status === 'deactivated'
  const items: MenuEntry[] = [
    { kind: 'label', label: 'Change role' },
    ...ROLE_OPTIONS.map(
      (option): MenuEntry => ({
        label: option.label,
        checked: member.role === option.role,
        onSelect: member.role === option.role ? undefined : () => handlers.onChangeRole(member, option.role),
      }),
    ),
  ]
  if (canToggleStatus) {
    items.push(
      { kind: 'divider' },
      { label: isActive ? 'Deactivate' : 'Reactivate', icon: isActive ? 'lock' : 'check', onSelect: () => handlers.onToggleStatus(member) },
      {
        label: 'Reset password',
        icon: 'key',
        description: 'Issues a temporary password and signs them out everywhere.',
        onSelect: () => handlers.onResetPassword(member),
      },
      {
        label: 'Sign out everywhere',
        icon: 'signOut',
        description: 'Withdraws every token they hold. They can sign in again.',
        onSelect: () => handlers.onRevokeSessions(member),
      },
      {
        label: 'Secrets',
        icon: 'key',
        description: 'Given only to their own cloud igni.',
        onSelect: () => handlers.onSecrets(member),
      },
      { kind: 'divider' },
      { label: 'Remove from team', icon: 'trash', danger: true, onSelect: () => handlers.onRemove(member) },
    )
  }
  return items
}

/**
 * The row menu an admin opens on a member. Role, status and remove are
 * refused on self by the backend, so the admin's own row has no menu.
 */
export function MemberActions({ member, isSelf, handlers }: { member: TeamMember; isSelf: boolean; handlers: MemberActionHandlers }) {
  if (isSelf) return null
  return (
    <Menu
      label={`Actions for ${member.full_name ?? member.email}`}
      items={memberMenuItems(member, handlers)}
      trigger={(props) => (
        <Button {...props} variant="icon" size="sm" label={`Actions for ${member.full_name ?? member.email}`} icon={<Icon name="more" />} />
      )}
    />
  )
}
