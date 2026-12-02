import type { TeamMember } from '../../types'

export type Kind = 'admins' | 'members' | 'password' | 'invited' | 'deactivated'

const PANELS: { kind: Kind; title: string }[] = [
  { kind: 'admins', title: 'Admins' },
  { kind: 'members', title: 'Members' },
  { kind: 'password', title: 'Password not set' },
  { kind: 'invited', title: 'Invited' },
  { kind: 'deactivated', title: 'Deactivated' },
]

/** Which panel a person sits in: an unusual state wins over the role. */
export function kindOf(m: TeamMember): Kind {
  if (m.status === 'invited') return 'invited'
  if (m.status === 'deactivated') return 'deactivated'
  // An account an admin made, still on its temporary password.
  if (m.must_change_password) return 'password'
  return m.role === 'admin' ? 'admins' : 'members'
}

/** Which tab a person is under. */
export type TeamTab = 'all' | Kind

/** The header tabs: All, then each kind that has anyone in it, with counts. */
export function teamTabs(members: TeamMember[]): { value: TeamTab; label: string; count: number }[] {
  return [
    { value: 'all' as TeamTab, label: 'All', count: members.length },
    ...PANELS.map(({ kind, title }) => ({ value: kind as TeamTab, label: title, count: members.filter((m) => kindOf(m) === kind).length })).filter(
      (t) => t.count > 0,
    ),
  ]
}

export const TEAM_TABS: readonly TeamTab[] = ['all', 'admins', 'members', 'password', 'invited', 'deactivated']

