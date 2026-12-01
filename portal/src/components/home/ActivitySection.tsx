/** The last few things admins did, as Activity's own sentences; the rest is on Activity & compliance. */

import type { AuditEvent } from '../../types'
import { Feed } from '../../ui/Feed'
import { auditFeedItem } from '../compliance/auditFeed'
import type { PeopleNames } from '../compliance/auditSentence'
import { HomeSection } from './HomeSection'
import { recentEvents } from './homeData'

interface ActivitySectionProps {
  events: AuditEvent[] | undefined
  /** Names by user id, so the actor and the person acted on read as people. */
  names: PeopleNames
  loading: boolean
  error: boolean
  retry: () => void
}

export function ActivitySection({ events, names, loading, error, retry }: ActivitySectionProps) {
  const recent = events ? recentEvents(events, 8) : []
  return (
    <HomeSection
      title="Recent activity"
      link={{ label: 'See all', to: '/compliance' }}
      loading={loading}
      error={error ? { what: 'recent activity', retry } : null}
      empty={
        events && recent.length === 0 ? (
          <>
            <p className="home-empty-title">Nothing yet</p>
            <p className="home-empty-hint">The trail starts when someone makes a change.</p>
          </>
        ) : undefined
      }
    >
      <Feed
        label="Recent activity"
        items={recent.map(({ event, times }) => auditFeedItem(event, names, { times }))}
      />
    </HomeSection>
  )
}
