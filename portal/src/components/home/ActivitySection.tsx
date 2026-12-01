/** The last few things admins did, as Activity's own sentences; the rest is on Activity & compliance. */

import type { AuditEvent, AuditOutcome } from '../../types'
import { formatExact, formatRelative } from '../../ui/dates'
import { Feed } from '../../ui/Feed'
import { Icon, type IconName } from '../../ui/Icon'
import { auditSentence, RESULT_WORD } from '../compliance/auditSentence'
import { HomeSection } from './HomeSection'
import { recentEvents } from './homeData'

const RESULT_ICON: Record<AuditOutcome, IconName> = { success: 'check', denied: 'lock', error: 'alert' }
const RESULT_HUE: Record<AuditOutcome, string> = { success: 'var(--notify-hue-done)', denied: 'var(--warning)', error: 'var(--danger)' }

interface ActivitySectionProps {
  events: AuditEvent[] | undefined
  loading: boolean
  error: boolean
  retry: () => void
}

export function ActivitySection({ events, loading, error, retry }: ActivitySectionProps) {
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
        items={recent.map(({ event: e, times }) => ({
          id: e.id,
          at: e.occurred_at,
          badge: <Icon name={RESULT_ICON[e.outcome]} size={14} />,
          hue: RESULT_HUE[e.outcome],
          title: times > 1 ? `${auditSentence(e)} · ${times} times` : auditSentence(e),
          meta: [
            <span key="r" className="ncard-category">
              {RESULT_WORD[e.outcome]}
            </span>,
            <span key="t" title={formatExact(e.occurred_at)}>
              {formatRelative(e.occurred_at)}
            </span>,
          ],
        }))}
      />
    </HomeSection>
  )
}
