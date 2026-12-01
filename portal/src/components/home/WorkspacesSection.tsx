/**
 * Cloud workspaces: each profile and who uses it, app spaces against their
 * limit, and how many workspaces have background access. The cloud time
 * used against the monthly allowance is its own section (CloudTimeSection).
 */

import { countOf } from '../../utils/plural'
import { Link } from 'react-router-dom'

import type { OrgGroupMembership, OrgSpaceQuota, VmCredential, VmProfilesOverview } from '../../types'
import { Chip } from '../../ui/Chip'
import { Meter } from '../../ui/Meter'
import { HomeError, HomeSection } from './HomeSection'
import { profileUse, spaceUse } from './homeData'

interface Read<T> {
  data: T | undefined
  isError: boolean
  refetch: () => unknown
}

interface WorkspacesSectionProps {
  profiles: Read<VmProfilesOverview> & { isLoading: boolean }
  memberships: OrgGroupMembership[] | undefined
  spaces: Read<OrgSpaceQuota>
  credentials: Read<VmCredential[]>
}

export function WorkspacesSection({ profiles, memberships, spaces, credentials }: WorkspacesSectionProps) {
  const rows = profiles.data ? profileUse(profiles.data, memberships ?? null) : []
  const space = spaces.data ? spaceUse(spaces.data) : null
  const creds = credentials.data
  return (
    <HomeSection
      title="Cloud workspaces"
      link={{ label: 'Open Cloud workspaces', to: '/cloud-workspaces' }}
      loading={profiles.isLoading}
      error={profiles.isError ? { what: 'the profiles', retry: () => void profiles.refetch() } : null}
    >
      {profiles.data && (
        <ul className="home-rows" aria-label="Profiles">
          {rows.map((p) => (
            <li key={p.id} className="home-row">
              <span className="home-row-main">
                <span className="home-row-name">{p.name}</span>
                {p.isDefault && <Chip tone="faint">Default</Chip>}
                {!p.withinCaps && (
                  <Chip tone="attention" title="It asks for more than this server allows; workspaces get the server's limits instead.">
                    Over server limits
                  </Chip>
                )}
              </span>
              <span className="home-row-meta">
                {[countOf(p.groups, 'group'), p.people !== null && countOf(p.people, 'person', 'people'), p.apps > 0 && countOf(p.apps, 'app')].filter(Boolean).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {space && (
        <div className="home-meter">
          {space.allowed !== null ? (
            <Meter label="App spaces" readout={`${space.used} of ${space.allowed}`} ratio={space.allowed > 0 ? space.used / space.allowed : 1} />
          ) : (
            <p className="home-fact">
              <span className="muted">App spaces</span>
              <span className="home-num">{space.used} · no limit</span>
            </p>
          )}
        </div>
      )}
      {spaces.isError && <HomeError what="app spaces" retry={() => void spaces.refetch()} />}
      {creds && (
        <p className="home-fact">
          <span className="muted">Background access</span>
          <Link className="home-num home-plain-link" to="/cloud-workspaces?tab=access">
            {creds.length === 0 ? 'None' : countOf(creds.length, 'workspace')}
            {creds.some((c) => c.awaiting_pickup) && ` · ${creds.filter((c) => c.awaiting_pickup).length} not picked up`}
          </Link>
        </p>
      )}
      {credentials.isError && <HomeError what="background access" retry={() => void credentials.refetch()} />}
    </HomeSection>
  )
}
