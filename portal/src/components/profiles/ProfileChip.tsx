import type { VmProfilesOverview } from '../../types'
import { Chip } from '../../ui/Chip'
import { Icon } from '../../ui/Icon'
import { profileLabel } from './assignments'

/** The cloud workspace profile a group or app gets, as a chip; *fromGroup* names the group an app takes it from. */
export function ProfileChip({ overview, profileId, fromGroup }: { overview: VmProfilesOverview; profileId: string | null; fromGroup?: string }) {
  const label = profileLabel(overview, profileId)
  const said = fromGroup ? `Cloud workspace profile: ${label}, from ${fromGroup}` : `Cloud workspace profile: ${label}`
  return (
    <Chip title={said}>
      <Icon name="box" size={12} />
      <span aria-label={said}>{label}</span>
    </Chip>
  )
}
