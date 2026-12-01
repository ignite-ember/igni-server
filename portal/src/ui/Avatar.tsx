/** Initials on a neutral disc: never a per-name colour. */

import { initialsOf } from './initials'

export function Avatar({ name, size = 'md', square = false }: { name: string; size?: 'sm' | 'md'; square?: boolean }) {
  const classes = ['avatar', size === 'sm' && 'avatar--sm', square && 'avatar--square'].filter(Boolean).join(' ')
  return (
    <span className={classes} aria-hidden="true">
      {name.trim() ? initialsOf(name) || '?' : ''}
    </span>
  )
}
