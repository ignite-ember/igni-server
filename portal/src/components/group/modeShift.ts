import type { GroupMode } from '../../types'

/** Where igni runs for a person, in the words a move's confirmation uses. */
export const MODE_WORDS: Record<GroupMode, string> = {
  local: 'local only',
  cloud: 'cloud only',
  local_and_cloud: 'local + cloud',
}

/** "Ada goes from local + cloud to cloud only." when a move changes where igni runs for them; empty when it does not. */
export function modeShift(who: string, from: GroupMode | undefined, to: GroupMode | undefined, verb = 'goes'): string {
  const was = from ?? 'local_and_cloud'
  const now = to ?? 'local_and_cloud'
  if (was === now) return ''
  return `${who} ${verb} from ${MODE_WORDS[was]} to ${MODE_WORDS[now]}.`
}
