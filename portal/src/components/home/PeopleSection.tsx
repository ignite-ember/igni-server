/** People: who used igni this week, who is still to join, and the rank mix, each a way into Team. */

import { Link } from 'react-router-dom'

import type { TeamMember } from '../../types'
import { RankPip } from '../people/Insignia'
import { HomeSection, Stat } from './HomeSection'
import { peopleSummary } from './homeData'

interface PeopleSectionProps {
  members: TeamMember[] | undefined
  loading: boolean
  error: boolean
  retry: () => void
  superAdminId?: string
  now: number
}

export function PeopleSection({ members, loading, error, retry, superAdminId, now }: PeopleSectionProps) {
  const s = members ? peopleSummary(members, now, superAdminId) : null
  return (
    <HomeSection title="People" link={{ label: 'Open Team', to: '/team' }} loading={loading} error={error ? { what: 'the team', retry } : null}>
      {s && (
        <>
          <div className="home-stats home-stats--tight">
            <Stat value={`${s.activeWeek} of ${s.inTeam}`} label="Used igni in the last 7 days" to="/team?tab=all" />
            <Stat value={s.invited} label="Invited, not joined" to="/team?tab=invited" />
            {s.passwordNotSet > 0 && <Stat value={s.passwordNotSet} label="Password not set" to="/team?tab=password" />}
          </div>
          {s.ranks.length > 0 && (
            <ul className="home-rank-mix" aria-label="Who is who">
              {s.ranks.map((r) => (
                <li key={r.rank}>
                  <Link className="home-rank-chip" to={`/team?tab=${r.tab}`}>
                    <RankPip rank={r.rank} />
                    <span className="home-num">{r.count}</span>
                    <span className="muted">{r.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {s.deactivated > 0 && (
            <p className="small faint" style={{ margin: 0 }}>
              <Link className="text-link" to="/team?tab=deactivated">
                {s.deactivated} deactivated
              </Link>
            </p>
          )}
        </>
      )}
    </HomeSection>
  )
}
