import type { IconName } from '../../ui/Icon'
import type { TeamRole } from '../../types'

export interface RoleOption {
  role: TeamRole
  label: string
  icon: IconName
}

/** Every role an admin can hand out, in the order the menus list them. */
export const ROLE_OPTIONS: readonly RoleOption[] = [
  { role: 'admin', label: 'Admin', icon: 'shield' },
  { role: 'member', label: 'Member', icon: 'person' },
]

export function roleLabel(role: TeamRole): string {
  return ROLE_OPTIONS.find((option) => option.role === role)?.label ?? role
}
