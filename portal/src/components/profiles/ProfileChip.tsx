import { Link } from 'react-router-dom'

import type { VmProfilesOverview } from '../../types'
import { Chip } from '../../ui/Chip'
import { Icon } from '../../ui/Icon'
import { profileLabel } from './assignments'

/**
 * The cloud workspace profile a group or app gets, as a chip; *fromGroup*
 * names the group an app takes it from. Given *to*, the chip is a link to
 * the one place the profile is changed, which *changeOn* names.
 */
export function ProfileChip({
  overview,
  profileId,
  fromGroup,
  to,
  changeOn,
}: {
  overview: VmProfilesOverview
  profileId: string | null
  fromGroup?: string
  to?: string
  changeOn?: string
}) {
  const label = profileLabel(overview, profileId)
  const said = fromGroup ? `Cloud workspace profile: ${label}, from ${fromGroup}` : `Cloud workspace profile: ${label}`
  if (to) {
    const goes = `${said}. Change it on ${changeOn ?? 'its page'}`
    return (
      <Link className="hero-chip" to={to} title={`${goes}.`} aria-label={goes}>
        <Icon name="box" size={12} />
        <span>{label}</span>
        <Icon name="chevronRight" size={12} />
      </Link>
    )
  }
  return (
    <Chip title={said}>
      <Icon name="box" size={12} />
      <span aria-label={said}>{label}</span>
    </Chip>
  )
}
