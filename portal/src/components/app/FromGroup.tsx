import { Link } from 'react-router-dom'

/** The group an app is in, as the app page names it. */
export interface AppGroupRef {
  id: string
  name: string
}

/** A link to the group an app takes its setup from. */
export function FromGroup({ group }: { group: AppGroupRef }) {
  return (
    <Link className="text-link" to={`/groups/${group.id}`}>
      {group.name}
    </Link>
  )
}
