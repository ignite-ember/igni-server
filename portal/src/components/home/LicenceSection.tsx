/**
 * Extensions & licence: each paid module's standing, the days left, and
 * the band of people the licence covers. The licence API gives the band
 * but not the count it is checked against, so no "N of M" is shown.
 */

import type { LicenceOverview, RegisteredClient } from '../../types'
import { LicenceChip } from '../extensions/LicenceChip'
import { CLIENT_STATE, moduleOf } from '../extensions/modules'
import { StatusChip } from '../../ui/StatusChip'
import { HomeSection } from './HomeSection'
import { licenceRows } from './homeData'

interface LicenceSectionProps {
  licence: LicenceOverview | undefined
  clients: RegisteredClient[] | undefined
  loading: boolean
  error: boolean
  retry: () => void
}

export function LicenceSection({ licence, clients, loading, error, retry }: LicenceSectionProps) {
  const rows = licence ? licenceRows(licence.modules) : []
  const installed = new Map((clients ?? []).flatMap((c) => {
    const m = moduleOf(c)
    return m ? [[m, c] as const] : []
  }))
  return (
    <HomeSection
      title="Extensions & licence"
      link={{ label: 'Open Extensions', to: '/services' }}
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
              return (
                <li key={r.module} className="home-row">
                  <span className="home-row-main">
                    <span className="home-row-name">{r.name}</span>
                    <LicenceChip status={r.status} />
                    {client && <StatusChip status={CLIENT_STATE[client.state].status}>{CLIENT_STATE[client.state].word}</StatusChip>}
                  </span>
                  {(r.countdown || r.band) && <span className="home-row-meta">{[r.countdown, r.band].filter(Boolean).join(' · ')}</span>}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </HomeSection>
  )
}
