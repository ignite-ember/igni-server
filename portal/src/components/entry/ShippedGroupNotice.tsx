import { Link } from 'react-router-dom'

import { PageEmpty } from '../../ui/PageEmpty'
import { PageShell } from '../../ui/PageShell'

/**
 * In place of the new-entry form for the group that holds what igni ships.
 * The portal does not link to the form for it, but the URL is guessable and
 * the server would refuse the POST: better to say so than lose someone's work.
 */
export function ShippedGroupNotice({ groupId, groupName = 'Default' }: { groupId: string | undefined; groupName?: string }) {
  return (
    <PageShell
      title="New entry"
      crumbs={[{ label: 'Groups', to: '/groups' }, { label: groupName, to: `/groups/${groupId}` }, { label: 'New entry' }]}
      narrow
    >
      <PageEmpty
        icon="lock"
        title="This is what igni ships"
        hint="Nothing can be added to it. Copy it to make a group of your own, and add to that instead."
        action={
          <span style={{ display: 'inline-flex', gap: 'var(--space-4)' }}>
            <Link className="button button--secondary button--md" to={`/groups/${groupId}?tab=entries`}>
              Back to the group
            </Link>
            <Link className="button button--secondary button--md" to="/groups/new">
              New group from it
            </Link>
          </span>
        }
      />
    </PageShell>
  )
}
