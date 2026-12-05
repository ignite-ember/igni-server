/** A group's or an app's empty Extensions tab, naming any extension the organisation enabled that has not reached the server yet. */

import { Link } from 'react-router-dom'

import { useExtensionsViewer } from '../../hooks/useExtensionsViewer'
import { PageEmpty } from '../../ui/PageEmpty'
import { extensionName } from './orgExtensions'

/** "A", "A and B", "A, B and C". */
function listed(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function NoExtensionsToGive() {
  const { listing, orgName } = useExtensionsViewer()
  const waiting = (listing.data?.extensions ?? []).filter((e) => e.approved && !e.extension).map(extensionName)
  const link = (
    <Link className="text-link" to="/extensions">
      Open Extensions
    </Link>
  )
  if (waiting.length > 0) {
    const verb = waiting.length === 1 ? 'has' : 'have'
    return (
      <PageEmpty
        icon="puzzle"
        title="No extensions to give yet"
        hint={`${listed(waiting)} ${waiting.length === 1 ? 'is' : 'are'} enabled for ${orgName} but ${verb} not sent ${waiting.length === 1 ? 'its' : 'their'} extension to this server yet. It appears here once it does.`}
        action={link}
      />
    )
  }
  return <PageEmpty icon="puzzle" title="No extensions to give" hint="An extension appears here once your organisation enables it under Extensions." action={link} />
}
