/**
 * Cloud workspaces: one page, eight tabs. Usage (an admin's, the default)
 * shows who is awake now and what each used over time; Profiles (an
 * admin's) set each workspace's size; Assignments (an admin's) say which
 * group and app gets which profile; People's spaces (an admin's) are the
 * further ones people made, to see and erase; Commands run something on them;
 * Background access is what lets them work while nobody is signed in;
 * Secrets (an admin's) are the organisation's own, given to every one;
 * Limits (an admin's) are this organisation's own, within the server's. A
 * member sees Commands and Background access, for their own workspace.
 */

import { useQuery } from '@tanstack/react-query'
import { Navigate, useLocation, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { OrgLimitsTab } from '../components/cloud/limits/OrgLimitsTab'
import { OrganisationSecretsTab } from '../components/cloud/secrets/OrganisationSecretsTab'
import { PeopleSpacesTab } from '../components/cloud/spaces/PeopleSpacesTab'
import { UsageTab } from '../components/cloud/usage/UsageTab'
import { useMe } from '../hooks/useMe'
import type { VmCredential, VmProfilesOverview } from '../types'
import { HeaderTabs, type HeaderTab } from '../ui/HeaderTabs'
import { PageLoading, PageShell } from '../ui/PageShell'
import { useTabParam } from '../ui/useTabParam'
import { VmCommandsPage } from './VmCommandsPage'
import { VmCredentialsPage } from './VmCredentialsPage'
import { VmProfileAssignmentsPage } from './VmProfileAssignmentsPage'
import { VmProfilesPage } from './VmProfilesPage'

const CLOUD_TABS = ['usage', 'profiles', 'assignments', 'spaces', 'commands', 'access', 'secrets', 'limits'] as const
type CloudTab = (typeof CLOUD_TABS)[number]
/** Tabs that became another: `?tab=live` is part of Usage now. */
const MOVED_TABS: Record<string, CloudTab> = { live: 'usage' }

/** An old `?tab=` sent on to the tab it became, keeping the rest of the query; null when the tab is current. */
function useMovedTab(): string | null {
  const { pathname, search, hash } = useLocation()
  const params = new URLSearchParams(search)
  const moved = MOVED_TABS[params.get('tab') ?? '']
  if (!moved) return null
  params.set('tab', moved)
  return `${pathname}?${params.toString()}${hash}`
}

export function CloudWorkspacesPage() {
  const me = useMe()
  const [params] = useSearchParams()
  const isAdmin = me.data?.role === 'admin' || me.data?.is_super_admin === true
  const orgId = params.get('org') ?? me.data?.org_id ?? ''
  const [tab, setTab] = useTabParam<CloudTab>(isAdmin ? CLOUD_TABS : ['commands', 'access'], isAdmin ? 'usage' : 'commands')
  const movedTo = useMovedTab()

  const profiles = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: isAdmin && !!orgId,
  })
  const access = useQuery({
    queryKey: ['vm-credentials'],
    queryFn: () => client.get<{ credentials: VmCredential[] }>('/portal/vm-credentials').then((r) => r.data.credentials),
  })

  const items: HeaderTab<CloudTab>[] = [
    ...(isAdmin ? [{ value: 'usage' as const, label: 'Usage' }] : []),
    ...(isAdmin ? [{ value: 'profiles' as const, label: 'Profiles', count: profiles.data?.profiles.length }] : []),
    ...(isAdmin ? [{ value: 'assignments' as const, label: 'Assignments' }] : []),
    ...(isAdmin ? [{ value: 'spaces' as const, label: "People's spaces" }] : []),
    { value: 'commands', label: 'Commands' },
    { value: 'access', label: 'Background access', count: access.data?.length },
    ...(isAdmin ? [{ value: 'secrets' as const, label: 'Secrets' }] : []),
    ...(isAdmin ? [{ value: 'limits' as const, label: 'Limits' }] : []),
  ]
  const frame = {
    title: 'Cloud workspaces',
    tabs: <HeaderTabs label="Cloud workspaces" value={tab} onChange={setTab} tabs={items} />,
  }

  if (movedTo) return <Navigate to={movedTo} replace />
  if (!me.data) {
    return (
      <PageShell title={frame.title}>
        <PageLoading />
      </PageShell>
    )
  }
  if (tab === 'profiles') return <VmProfilesPage frame={frame} />
  if (tab === 'assignments') return <VmProfileAssignmentsPage frame={frame} />
  if (tab === 'spaces') return <PeopleSpacesTab frame={frame} orgId={orgId} />
  if (tab === 'usage') return <UsageTab frame={frame} orgId={orgId} />
  if (tab === 'access') return <VmCredentialsPage frame={frame} />
  if (tab === 'secrets') {
    const org = params.get('org')
    return <OrganisationSecretsTab frame={frame} orgId={orgId} search={org ? `?org=${encodeURIComponent(org)}` : ''} />
  }
  if (tab === 'limits') return <OrgLimitsTab frame={frame} orgId={orgId} isSuperAdmin={me.data.is_super_admin === true} />
  return <VmCommandsPage frame={frame} />
}
