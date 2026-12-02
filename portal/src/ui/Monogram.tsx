/** Two letters standing in for a face, on a colour derived from the name: the app's `Monogram` (ui-react), dark enough for white text at 4.5:1 on every hue. */

import { initialsOf } from './initials'

/** The app's hash: the same name gets the same hue in the app and the portal. */
function hueOf(name: string): number {
  let hash = 0
  for (const ch of name || '') hash = (hash * 31 + ch.charCodeAt(0)) % 360
  return hash
}

export function Monogram({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <span
      className="monogram"
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.46), background: `hsl(${hueOf(name)} 42% 33%)` }}
    >
      {name.trim() ? initialsOf(name) || '?' : ''}
    </span>
  )
}
