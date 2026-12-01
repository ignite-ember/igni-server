import type { GroupMode } from '../../types'

/** Where igni runs for a group, in the words a card or a fact uses. */
export const RUNS_ON: Record<GroupMode, string> = {
  local: 'On their computers',
  cloud: 'In the cloud',
  local_and_cloud: 'Computer or cloud',
}
