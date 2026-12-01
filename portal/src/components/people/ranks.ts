/**
 * A person's rank, recognisable at a glance: an icon in a hue, like a rank
 * pip. The hues are the app's notification category hues (theme.css),
 * tuned for both themes; colour is never the only signal, each rank has a
 * label too.
 */

import type { TeamMember } from '../../types'
import type { IconName } from '../../ui/Icon'

export type Rank = 'super_admin' | 'admin' | 'member' | 'invited' | 'password'

export interface RankStyle {
  icon: IconName
  /** CSS colour of the badge's paint. */
  hue: string
  /** What the badge says to a screen reader and in its tooltip. */
  label: string
  /** The chip echoing it, in the same hue; none for the quiet default. */
  chip: string | null
}

export const RANKS: Record<Rank, RankStyle> = {
  super_admin: { icon: 'crown', hue: 'var(--rank-gold)', label: 'Super admin', chip: 'Super admin' },
  admin: { icon: 'shield', hue: 'var(--rank-blue)', label: 'Admin', chip: 'Admin' },
  member: { icon: 'person', hue: 'var(--rank-neutral)', label: 'Member', chip: null },
  invited: { icon: 'mail', hue: 'var(--rank-purple)', label: 'Invited, has not joined yet', chip: 'Invited' },
  password: { icon: 'key', hue: 'var(--rank-teal)', label: 'Password not set', chip: 'Password not set' },
}

/** The rank a team member shows; the state of their account wins over their role. */
export function rankOf(member: Pick<TeamMember, 'role' | 'status' | 'must_change_password'>, isSuperAdmin = false): Rank {
  if (member.status === 'invited') return 'invited'
  if (member.must_change_password) return 'password'
  if (isSuperAdmin) return 'super_admin'
  return member.role === 'admin' ? 'admin' : 'member'
}
