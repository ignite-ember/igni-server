/** API keys across the organisation: how many are in use, and which stop working within 14 days. */

import type { ApiKey, TeamMember } from '../../types'
import { formatExact, formatRelative } from '../../ui/dates'
import { HomeSection, Stat } from './HomeSection'
import { expiringKeys, nameOf } from './homeData'

interface KeysSectionProps {
  keys: ApiKey[] | undefined
  members: TeamMember[] | undefined
  meId: string
  loading: boolean
  error: boolean
  retry: () => void
  now: number
}

export function KeysSection({ keys, members, meId, loading, error, retry, now }: KeysSectionProps) {
  const live = (keys ?? []).filter((k) => !k.expired)
  const soon = keys ? expiringKeys(keys, now) : []
  const owner = (userId: string) => {
    if (userId === meId) return 'You'
    const m = members?.find((x) => x.user_id === userId)
    return m ? nameOf(m) : 'Someone who left'
  }
  return (
    <HomeSection title="API keys" link={{ label: "Open everyone's keys", to: '/settings?tab=everyone' }} loading={loading} error={error ? { what: 'API keys', retry } : null}>
      {keys && (
        <>
          <div className="home-stats home-stats--tight">
            <Stat value={live.length} label={live.length === 1 ? 'Key in use' : 'Keys in use'} />
            <Stat value={soon.length} label="Expire within 14 days" />
          </div>
          {soon.length > 0 && (
            <ul className="home-rows" aria-label="Keys expiring soon">
              {soon.map((k) => (
                <li key={k.key_id} className="home-row">
                  <span className="home-row-main">
                    <span className="home-row-name">{k.name}</span>
                    <span className="home-warn small" title={formatExact(k.expires_at)}>
                      Expires {formatRelative(k.expires_at, now)}
                    </span>
                  </span>
                  <span className="home-row-meta">Owner: {owner(k.user_id)}</span>
                </li>
              ))}
            </ul>
          )}
          {live.length === 0 && <p className="small muted" style={{ margin: 0 }}>Nobody has a key. A key lets a program act as its owner.</p>}
        </>
      )}
    </HomeSection>
  )
}
