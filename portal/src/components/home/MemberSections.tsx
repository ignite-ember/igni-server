/** A member's own Home: their group and what it gives them, the desktop app, and their keys. */

import { countOf } from '../../utils/plural'
import type { ApiKey, OrgGroupDetail } from '../../types'
import { formatRelative } from '../../ui/dates'
import { Icon } from '../../ui/Icon'
import { RUNS_ON } from '../group/runsOn'
import { DOWNLOAD_URL } from '../layout/sidebarResources'
import { HomeSection, Stat } from './HomeSection'


interface YourGroupProps {
  group: OrgGroupDetail | null | undefined
  /** The group's name from `/me/group`, when the list could not say more. */
  fallbackName?: string
  loading: boolean
  error: boolean
  retry: () => void
}

export function YourGroupSection({ group, fallbackName, loading, error, retry }: YourGroupProps) {
  return (
    <HomeSection
      title="Your group"
      link={{ label: 'Open Groups', to: '/groups' }}
      loading={loading}
      error={error ? { what: 'your group', retry } : null}
      empty={
        !loading && !group && !fallbackName ? (
          <>
            <p className="home-empty-title">You are not in a group yet</p>
            <p className="home-empty-hint">You get the organisation&apos;s Default group the first time igni starts.</p>
          </>
        ) : undefined
      }
    >
      {group ? (
        <>
          <p className="home-group-name">{group.name}</p>
          {group.description && <p className="small muted" style={{ margin: 0 }}>{group.description}</p>}
          <div className="home-stats home-stats--tight">
            <Stat value={group.entry_count} label="Tools & agents it gives you" />
            <Stat value={RUNS_ON[group.mode ?? 'local_and_cloud']} label="Where igni runs" />
            <Stat value={group.default_model ?? 'Server default'} label="Model" />
          </div>
          <p className="small faint" style={{ margin: 0 }}>
            {countOf(group.member_count, 'person', 'people')} in this group. An admin decides what it gives.
          </p>
        </>
      ) : (
        fallbackName && <p className="home-group-name">{fallbackName}</p>
      )}
    </HomeSection>
  )
}

interface YourKeysProps {
  keys: ApiKey[] | undefined
  meId: string | undefined
  loading: boolean
  error: boolean
  retry: () => void
}

export function YourKeysSection({ keys, meId, loading, error, retry }: YourKeysProps) {
  const mine = (keys ?? []).filter((k) => k.user_id === meId && !k.expired)
  const next = [...mine].sort((a, b) => a.expires_at.localeCompare(b.expires_at))[0]
  return (
    <HomeSection title="Your API keys" link={{ label: 'Open your API keys', to: '/settings?tab=keys' }} loading={loading} error={error ? { what: 'your keys', retry } : null}>
      {keys && (
        <div className="home-stats home-stats--tight">
          <Stat value={mine.length} label={mine.length === 1 ? 'Key in use' : 'Keys in use'} />
          {next && <Stat value={formatRelative(next.expires_at)} label={`“${next.name}” expires`} />}
        </div>
      )}
      {keys && mine.length === 0 && <p className="small muted" style={{ margin: 0 }}>A key lets a program act as you. You have none, which is fine.</p>}
    </HomeSection>
  )
}

export function InstallAppSection() {
  return (
    <HomeSection title="The desktop app">
      <p className="small muted" style={{ margin: 0 }}>
        igni runs in the desktop app on your computer. Install it, then sign in with this account.
      </p>
      <p style={{ margin: 0 }}>
        <a className="button button--secondary button--sm" href={DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
          <Icon name="download" size={14} />
          Install the desktop app
        </a>
      </p>
    </HomeSection>
  )
}
