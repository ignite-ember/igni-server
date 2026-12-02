/** The profile pages' addresses, keeping a super admin's `?org=`. */

/** Where a profile's page is. */
export function profilePath(id: string, org: string | null): string {
  return `/cloud-workspaces/profiles/${encodeURIComponent(id)}${org ? `?org=${encodeURIComponent(org)}` : ''}`
}

/** The Profiles tab. */
export function profilesPath(org: string | null): string {
  return `/cloud-workspaces?tab=profiles${org ? `&org=${encodeURIComponent(org)}` : ''}`
}
