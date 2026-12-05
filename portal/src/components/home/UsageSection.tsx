/**
 * Usage over the last 30 days: the totals, a trend of tokens and requests
 * per day, the most-used models, and for the team the busiest people and
 * the groups they are in. The models are their own read: a server older
 * than it says so in their place, and the rest of the section stands.
 */

import type { ModelUsageResponse, OrgGroupMembership, TeamMember } from '../../types'
import { formatTokens } from '../../utils/formatTokens'
import { RankPip } from '../people/Insignia'
import { HomeError, HomeSection, HomeUnavailable, Stat } from './HomeSection'
import { activeDays, busiestDay, busiestPeople, fillDays, usageByGroup } from './homeData'
import { cacheWords, modelRows } from './homeInsights'
import { UNAVAILABLE, type Optional, type UsageResponse, type UsageScope } from './homeQueries'
import { shortDay } from './trendGeometry'
import { UsageTrend } from './UsageTrend'

interface UsageSectionProps {
  usage: UsageResponse | undefined
  loading: boolean
  error: boolean
  retry: () => void
  /** Admins switch between their own usage and the team's. */
  scope: UsageScope
  onScope?: (scope: UsageScope) => void
  /** The team, for the busiest people (team scope only); undefined while unknown. */
  members?: TeamMember[]
  memberships?: OrgGroupMembership[]
  superAdminId?: string
  now: number
  /** Tokens per model over the same window and scope; undefined while loading. */
  models?: { data: Optional<ModelUsageResponse> | undefined; isError: boolean; retry: () => void }
}

function Bar({ share }: { share: number }) {
  return (
    <span className="home-bar" aria-hidden="true">
      <span className="home-bar-fill" style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} />
    </span>
  )
}

function MostUsedModels({ models }: { models: NonNullable<UsageSectionProps['models']> }) {
  if (models.isError && models.data === undefined) return <HomeError what="the models" retry={models.retry} />
  if (models.data === UNAVAILABLE) return <HomeUnavailable what="Most-used models" />
  if (!models.data) return null
  const rows = modelRows(models.data.models)
  if (rows.length === 0) return null
  return (
    <div className="home-list-block">
      <h3 className="home-sub">Most-used models</h3>
      <ol className="home-rank-list" aria-label="Most-used models">
        {rows.map((m) => (
          <li key={m.model} className="home-rank-row">
            <span className="home-rank-who">
              <span className="home-rank-name">{m.model}</span>
              <span className="faint small">
                {m.requests === 1 ? '1 request' : `${m.requests.toLocaleString()} requests`}
                {m.cached !== null && ` · ${cacheWords(m.cached)}`}
              </span>
            </span>
            <Bar share={m.share} />
            <span className="home-num">{formatTokens(m.tokens)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function UsageSection({ usage, loading, error, retry, scope, onScope, members, memberships, superAdminId, now, models }: UsageSectionProps) {
  const points = usage ? fillDays(usage.data, 30, now) : []
  const hasUsage = !!usage && (usage.total_tokens > 0 || usage.total_requests > 0 || usage.data.length > 0)
  const best = busiestDay(points)
  const people = scope === 'team' && members ? busiestPeople(members, 5, superAdminId) : []
  const groups = scope === 'team' && members && memberships ? usageByGroup(members, memberships) : []

  const toggle = onScope && (
    <div className="segmented" role="group" aria-label="Whose usage">
      <button type="button" aria-pressed={scope === 'personal'} onClick={() => onScope('personal')}>
        You
      </button>
      <button type="button" aria-pressed={scope === 'team'} onClick={() => onScope('team')}>
        Team
      </button>
    </div>
  )

  return (
    <HomeSection
      title="Usage, last 30 days"
      actions={toggle}
      loading={loading && !usage}
      error={error && !usage ? { what: 'usage', retry } : null}
      empty={
        usage && !hasUsage ? (
          <>
            <p className="home-empty-title">{scope === 'team' ? 'Nobody has used igni yet' : 'You have not used igni yet'}</p>
            <p className="home-empty-hint">Usage appears here once someone asks the model something, from the desktop app or the command line.</p>
          </>
        ) : undefined
      }
    >
      {usage && (
        <>
          <div className="home-stats">
            <Stat
              value={formatTokens(usage.total_tokens)}
              label="Tokens (≈ words the model read and wrote)"
              hint={`${formatTokens(usage.total_input_tokens)} read · ${formatTokens(usage.total_output_tokens)} written`}
            />
            <Stat value={usage.total_requests.toLocaleString()} label="Requests to the model" />
            <Stat value={`${activeDays(points)} of 30`} label="Days igni was used" />
            {best && <Stat value={shortDay(best.date)} label="Busiest day" hint={`${formatTokens(best.total_tokens)} tokens`} />}
          </div>
          <UsageTrend points={points} />
          {models && <MostUsedModels models={models} />}
          {(people.length > 0 || groups.length > 0) && (
            <div className="home-split">
              {people.length > 0 && (
                <div className="home-list-block">
                  <h3 className="home-sub">Busiest people</h3>
                  <ol className="home-rank-list" aria-label="Busiest people">
                    {people.map((p) => (
                      <li key={p.userId} className="home-rank-row">
                        <span className="home-rank-who">
                          <RankPip rank={p.rank} />
                          <span className="home-rank-name">{p.name}</span>
                        </span>
                        <Bar share={p.share} />
                        <span className="home-num">{formatTokens(p.tokens)}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {groups.length > 0 && (
                <div className="home-list-block">
                  <h3 className="home-sub">By group</h3>
                  <ol className="home-rank-list" aria-label="Usage by group">
                    {groups.map((g) => (
                      <li key={g.groupId} className="home-rank-row">
                        <span className="home-rank-who">
                          <span className="home-rank-name">{g.name}</span>
                          <span className="faint small">{g.people === 1 ? '1 person' : `${g.people} people`}</span>
                        </span>
                        <Bar share={g.share} />
                        <span className="home-num">{Math.round(g.share * 100)}%</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </HomeSection>
  )
}
