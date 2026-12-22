/**
 * Cloud time: how long this organisation's cloud workspaces have been awake
 * this month, against the allowance in effect. Once it is used up, new
 * workspaces do not wake until next month, and the section says so.
 */

import type { OrgAwakeTime } from '../../types'
import { Meter } from '../../ui/Meter'
import { HomeSection, HomeUnavailable } from './HomeSection'
import { cloudTime, hours, reportedAgo } from './homeInsights'
import { UNAVAILABLE, type Optional } from './homeQueries'

interface CloudTimeSectionProps {
  awake: Optional<OrgAwakeTime> | undefined
  loading: boolean
  error: boolean
  retry: () => void
  now: number
}

export function CloudTimeSection({ awake, loading, error, retry, now }: CloudTimeSectionProps) {
  const data = awake && awake !== UNAVAILABLE ? awake : null
  const time = data ? cloudTime(data) : null
  return (
    <HomeSection
      title="Cloud time"
      link={{ label: 'Open Cloud workspaces', to: '/cloud-workspaces' }}
      loading={loading}
      error={error ? { what: 'cloud time', retry } : null}
    >
      {awake === UNAVAILABLE && <HomeUnavailable what="Cloud time used" />}
      {data && time && (
        <>
          <div className="home-meter">
            {time.ratio !== null ? (
              <Meter label={`Used in ${time.month}`} readout={time.readout} ratio={time.ratio} />
            ) : (
              <p className="home-fact">
                <span className="muted">Used in {time.month}</span>
                <span className="home-num">{time.readout}</span>
              </p>
            )}
          </div>
          {typeof data.today_vm_seconds === 'number' && data.today_vm_seconds > 0 && (
            <p className="home-fact">
              <span className="muted">Today</span>
              <span className="home-num">{hours(data.today_vm_seconds)}</span>
            </p>
          )}
          <p className="home-empty-hint">
            The time workspaces spent awake (awake = running; paused or on disk is asleep), summed over the organisation.{' '}
            {data.exhausted ? 'The allowance is used up: new workspaces do not wake until next month.' : 'At the allowance, new workspaces stop waking until next month.'}{' '}
            {data.reported_at ? `Fleet ${reportedAgo(data.reported_at, now)}.` : 'Fleet has not reported any time yet.'}
          </p>
        </>
      )}
    </HomeSection>
  )
}
