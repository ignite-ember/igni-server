import type { OrgApp, VmProfilesOverview } from '../../types'
import type { AppGroupRef } from './FromGroup'

/** The group the app takes its setup from, or null while it has its own. */
export function groupOf(app: OrgApp): AppGroupRef | null {
  return app.group_id ? { id: app.group_id, name: app.group_name ?? app.group_id } : null
}

/** The profile the app's cloud workspace gets: its group's while it is in one, else its own; null is the org default. */
export function cloudProfileOf(app: OrgApp, overview: VmProfilesOverview): string | null {
  if (app.group_id) return overview.groups.find((g) => g.id === app.group_id)?.vm_profile_id ?? null
  return app.vm_profile_id
}

/** The org default profile as a choice names it. */
export function orgDefaultLabel(overview: VmProfilesOverview | undefined): string {
  const fallback = overview?.profiles.find((p) => p.is_default)
  return fallback ? `Org default (${fallback.name})` : 'Org default'
}
