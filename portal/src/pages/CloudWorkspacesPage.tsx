/**
 * Cloud workspaces: one page, six tabs. Profiles (an admin's) set each
 * workspace's size; Live (an admin's) shows who is awake right now; Usage over
 * time (an admin's) what each used through the day; Commands run something on them; Background access is
 * what lets them work while nobody is signed in; Limits (an admin's) are
 * this organisation's own, within the server's. A member sees Commands
 * and Background access, for their own workspace.
 */

import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { OrgLimitsTab } from '../components/cloud/limits/OrgLimitsTab'
import { LiveTab } from '../components/cloud/live/LiveTab'
import { UsageTab } from '../components/cloud/usage/UsageTab'
import { useMe } from '../hooks/useMe'
import type { VmCredential, VmProfilesOverview } from '../types'
import { HeaderTabs, type HeaderTab } from '../ui/HeaderTabs'
import { PageLoading, PageShell } from '../ui/PageShell'
import { useTabParam } from '../ui/useTabParam'
import { VmCommandsPage } from './VmCommandsPage'
import { VmCredentialsPage } from './VmCredentialsPage'
import { VmProfilesPage } from './VmProfilesPage'

const CLOUD_TABS = ['profiles', 'live', 'usage', 'commands', 'access', 'limits'] as const
type CloudTab = (typeof CLOUD_TABS)[number]

export function CloudWorkspacesPage() {
  const me = useMe()
  const [params] = useSearchParams()
  const isAdmin = me.data?.role === 'admin' || me.data?.is_super_admin === true
  const orgId = params.get('org') ?? me.data?.org_id ?? ''
  const [tab, setTab] = useTabParam<CloudTab>(isAdmin ? CLOUD_TABS : ['commands', 'access'], isAdmin ? 'profiles' : 'commands')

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
    ...(isAdmin ? [{ value: 'profiles' as const, label: 'Profiles', count: profiles.data?.profiles.length }] : []),
    ...(isAdmin ? [{ value: 'live' as const, label: 'Live' }] : []),
    ...(isAdmin ? [{ value: 'usage' as const, label: 'Usage over time' }] : []),
    { value: 'commands', label: 'Commands' },
    { value: 'access', label: 'Background access', count: access.data?.length },
    ...(isAdmin ? [{ value: 'limits' as const, label: 'Limits' }] : []),
  ]
  const frame = {
    title: 'Cloud workspaces',
    tabs: <HeaderTabs label="Cloud workspaces" value={tab} onChange={setTab} tabs={items} />,
  }

  if (!me.data) {
    return (
      <PageShell title={frame.title}>
        <PageLoading />
      </PageShell>
    )
  }
  if (tab === 'profiles') return <VmProfilesPage frame={frame} />
  if (tab === 'live') return <LiveTab frame={frame} orgId={orgId} />
  if (tab === 'usage') return <UsageTab frame={frame} orgId={orgId} />
  if (tab === 'access') return <VmCredentialsPage frame={frame} />
  if (tab === 'limits') return <OrgLimitsTab frame={frame} orgId={orgId} isSuperAdmin={me.data.is_super_admin === true} />
  return <VmCommandsPage frame={frame} />
}
