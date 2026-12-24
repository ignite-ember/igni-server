/**
 * Who gets which cloud workspace profile, as the server decides it: a
 * person gets their group's; an app in a group gets its group's in place
 * of its own; only an app in no group has its own. A null profile is the
 * organisation's default.
 */

import type { AppAssignment, GroupMode, ProducerAssignment, VmProfile, VmProfilesOverview } from '../../types'

/** What an app says about its profile: its own, and the group it may be in. */
type AppProfileFields = Pick<AppAssignment, 'vm_profile_id'> & { group_id?: string | null }

/** The profile id the app's workspace gets: its group's while it is in one, else its own; null is the org default. */
export function cloudProfileOf(app: AppProfileFields, overview: VmProfilesOverview): string | null {
  if (app.group_id) return overview.groups.find((g) => g.id === app.group_id)?.vm_profile_id ?? null
  return app.vm_profile_id
}

/** The org default profile as a choice names it. */
export function orgDefaultLabel(overview: VmProfilesOverview | undefined): string {
  const fallback = overview?.profiles.find((p) => p.is_default)
  return fallback ? `Org default (${fallback.name})` : 'Org default'
}

/** A profile id by name, or the org default as a choice names it. */
export function profileLabel(overview: VmProfilesOverview, profileId: string | null): string {
  return overview.profiles.find((p) => p.id === profileId)?.name ?? orgDefaultLabel(overview)
}

/** Who a profile reaches by name: the groups given it, and the apps in no group given it. */
export function usersOf(profile: VmProfile, overview: VmProfilesOverview): ProducerAssignment[] {
  return [...overview.groups, ...overview.apps.filter((a) => !a.group_id)].filter((a) => a.vm_profile_id === profile.id)
}

/**
 * What people may open in a workspace with the profile, in one sentence.
 * An app's users get a terminal only from a profile *own* to the app: not
 * the org default, and not its group's.
 */
export function opensLine(kind: 'group' | 'app', profile: VmProfile | undefined, own = true): string {
  if (!profile) return ''
  const terminal = profile.terminal === true && (kind === 'group' || own)
  const files = profile.files !== false
  return `${kind === 'group' ? 'Its people' : 'Its users'}: terminal ${terminal ? 'on' : 'off'}, files ${files ? 'on' : 'off'}.`
}

/** The apps in a group, which get its profile in place of their own. */
export function appsIn(groupId: string, overview: VmProfilesOverview | undefined): AppAssignment[] {
  return overview?.apps.filter((a) => a.group_id === groupId) ?? []
}

/**
 * Whether a group's profile reaches anyone: its people while igni may run
 * in the cloud for them, or the apps in it, which always run in the cloud.
 */
export function groupProfileReaches(mode: GroupMode | undefined, appCount: number): boolean {
  return mode !== 'local' || appCount > 0
}
