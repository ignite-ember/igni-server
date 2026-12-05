import type { OrgApp } from '../../types'
import type { AppGroupRef } from './FromGroup'

/** The group the app takes its setup from, or null while it has its own. */
export function groupOf(app: OrgApp): AppGroupRef | null {
  return app.group_id ? { id: app.group_id, name: app.group_name ?? app.group_id } : null
}
