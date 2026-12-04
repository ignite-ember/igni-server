/**
 * Extensions & licence: each paid module's standing, the days left, and
 * the people it has counted against the licence's band, as the module last
 * reported them. A module that has not reported says so; a server too old
 * to keep the counts shows the band alone and says why.
 */

import type { LicenceOverview, LicenceSeatsResponse, RegisteredClient } from '../../types'
import { LicenceChip } from '../extensions/LicenceChip'
import { CLIENT_STATE, moduleOf } from '../extensions/modules'
import { StatusChip } from '../../ui/StatusChip'
import { HomeError, HomeSection, HomeUnavailable } from './HomeSection'
import { licenceRows } from './homeData'
import { seatLine } from './homeInsights'
import { UNAVAILABLE, type Optional } from './homeQueries'

interface LicenceSectionProps {
  licence: LicenceOverview | undefined
  clients: RegisteredClient[] | undefined
  loading: boolean
  error: boolean
  retry: () => void
  /** Each module's reported count; undefined while loading. */
  seats?: { data: Optional<LicenceSeatsResponse> | undefined; isError: boolean; retry: () => void }
  now: number
}

export function LicenceSection({ licence, clients, loading, error, retry, seats, now }: LicenceSectionProps) {
  const rows = licence ? licenceRows(licence.modules) : []
  const reports = seats?.data && seats.data !== UNAVAILABLE ? seats.data.modules : null
  const installed = new Map((clients ?? []).flatMap((c) => {
    const m = moduleOf(c)
    return m ? [[m, c] as const] : []
  }))
  return (
    <HomeSection
      title="Extensions & licence"
      link={{ label: 'Open Extensions', to: '/extensions' }}
      loading={loading}
      error={error ? { what: 'the licence', retry } : null}
    >
      {licence && (
        <>
          <p className="home-fact">
            <span className="muted">Licence</span>
            <span>{licence.installed ? (licence.customer ?? 'Installed') : 'None installed'}</span>
          </p>
          <ul className="home-rows" aria-label="Paid extensions">
            {rows.map((r) => {
              const client = installed.get(r.module)
              const count = reports ? seatLine(r.status, reports, now) : null
              const meta = [r.countdown, count ? count.text : r.band, count?.reported].filter(Boolean)
              return (
                <li key={r.module} className="home-row">
                  <span className="home-row-main">
                    <span className="home-row-name">{r.name}</span>
                    <LicenceChip status={r.status} />
                    {client && <StatusChip status={CLIENT_STATE[client.state].status}>{CLIENT_STATE[client.state].word}</StatusChip>}
                  </span>
                  {meta.length > 0 && <span className="home-row-meta">{meta.join(' · ')}</span>}
                  {count?.over && <span className="home-row-problem">Over the band</span>}
                </li>
              )
            })}
          </ul>
          {seats?.data === UNAVAILABLE && <HomeUnavailable what="People counted against the band" />}
          {seats?.isError && seats.data === undefined && <HomeError what="the people counted" retry={seats.retry} />}
        </>
      )}
    </HomeSection>
  )
}
