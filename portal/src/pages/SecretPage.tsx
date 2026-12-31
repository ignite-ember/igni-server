/**
 * Adding a named secret, or replacing one's value, on a page under whatever
 * the secret belongs to: the organisation, a group, an app, a cloud workspace profile, one
 * member (for an org admin) or yourself. `…/secrets/new` adds one;
 * `…/secrets/NAME` replaces NAME's value. A secret's name is an environment
 * variable's, in capitals, so it never reads as `new`. A super admin's
 * `?org=` stays on a profile's.
 */

import { useQuery } from '@tanstack/react-query'
import { useParams, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { profilePath, profilesPath } from '../components/profiles/paths'
import { SecretForm, type SecretPlace } from '../components/secrets/SecretForm'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { OrgApp, OrgGroupDetail, TeamMemberList, VmProfilesOverview } from '../types'
import { Banner } from '../ui/Banner'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell, type Crumb } from '../ui/PageShell'

export type SecretScope = 'organisation' | 'group' | 'app' | 'profile' | 'member' | 'mine'

/** The secret a `:name` names, or none on `…/secrets/new`. */
function useReplacing(): string | undefined {
  return useParams<{ name: string }>().name
}

/** The page while what the secret belongs to is still loading, or could not be found. */
function Waiting({ replacing, crumbs, problem, refused }: { replacing?: string; crumbs: Crumb[]; problem?: string; refused?: boolean }) {
  return (
    <PageShell title={replacing ? `Replace the value of ${replacing}` : 'Add secret'} crumbs={crumbs}>
      {refused ? (
        <PageEmpty icon="lock" title="Organisation admins only" hint="An admin of the organisation sets its secrets." />
      ) : problem ? (
        <Banner title={problem} />
      ) : (
        <PageLoading />
      )}
    </PageShell>
  )
}

function Page({ place, replacing }: { place: SecretPlace; replacing?: string }) {
  useDocumentTitle(replacing ? `Replace ${replacing}` : 'Add secret')
  return <SecretForm place={place} replacing={replacing} />
}

function OrganisationSecret() {
  const replacing = useReplacing()
  const [params] = useSearchParams()
  const me = useMe()
  const org = params.get('org')
  const top = [{ label: 'Cloud workspaces', to: '/cloud-workspaces' }]
  if (!me.data) return <Waiting replacing={replacing} crumbs={top} />
  if (me.data.role !== 'admin' && !me.data.is_super_admin) return <Waiting replacing={replacing} crumbs={top} refused />
  const orgId = org ?? me.data.org_id ?? ''
  const back = `/cloud-workspaces?tab=secrets${org ? `&org=${encodeURIComponent(org)}` : ''}`
  const place: SecretPlace = {
    path: `/portal/orgs/${orgId}/secrets`,
    services: `/portal/orgs/${orgId}/secret-services`,
    crumbs: [...top, { label: 'Secrets', to: back }],
    back,
    who: 'Agents in every cloud workspace of the organisation get it as an environment variable in their shell commands.',
  }
  return <Page place={place} replacing={replacing} />
}

function GroupSecret() {
  const { id = '' } = useParams<{ id: string }>()
  const replacing = useReplacing()
  const group = useQuery({
    queryKey: ['group', id],
    queryFn: () => client.get<OrgGroupDetail>(`/portal/groups/${id}`).then((r) => r.data),
  })
  const top = [{ label: 'Groups', to: '/groups' }]
  if (group.isError) return <Waiting replacing={replacing} crumbs={top} problem="This group may have been deleted." />
  if (!group.data) return <Waiting replacing={replacing} crumbs={top} />
  const back = `/groups/${id}?tab=secrets`
  const place: SecretPlace = {
    path: `/portal/groups/${id}/secrets`,
    crumbs: [...top, { label: group.data.name, to: `/groups/${id}` }, { label: 'Secrets', to: back }],
    back,
    who: `Agents in ${group.data.name}'s workspaces get it as an environment variable in their shell commands.`,
  }
  return <Page place={place} replacing={replacing} />
}

function AppSecret() {
  const { appId = '' } = useParams<{ appId: string }>()
  const replacing = useReplacing()
  const app = useQuery({
    queryKey: ['app', appId],
    queryFn: () => client.get<OrgApp>(`/portal/apps/${appId}`).then((r) => r.data),
  })
  const top = [{ label: 'Apps', to: '/apps' }]
  if (app.isError) return <Waiting replacing={replacing} crumbs={top} problem="This app may have been discarded." />
  if (!app.data) return <Waiting replacing={replacing} crumbs={top} />
  const back = `/apps/${appId}?tab=secrets`
  const place: SecretPlace = {
    path: `/portal/apps/${appId}/secrets`,
    crumbs: [...top, { label: app.data.name, to: `/apps/${appId}` }, { label: 'Secrets', to: back }],
    back,
    who: `${app.data.name}'s workspace gets it as an environment variable in its shell commands.`,
  }
  return <Page place={place} replacing={replacing} />
}

function ProfileSecret() {
  const { id = '' } = useParams<{ id: string }>()
  const replacing = useReplacing()
  const [params] = useSearchParams()
  const me = useMe()
  const org = params.get('org')
  const orgId = org ?? me.data?.org_id ?? ''
  const overview = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: !!orgId,
  })
  const profile = overview.data?.profiles.find((p) => p.id === id)
  const top = [
    { label: 'Cloud workspaces', to: '/cloud-workspaces' },
    { label: 'Profiles', to: profilesPath(org) },
  ]
  if (overview.isError) return <Waiting replacing={replacing} crumbs={top} refused />
  if (!overview.data) return <Waiting replacing={replacing} crumbs={top} />
  if (!profile) return <Waiting replacing={replacing} crumbs={top} problem="This profile may have been deleted." />
  const page = profilePath(id, org)
  const back = `${page}${page.includes('?') ? '&' : '?'}tab=secrets`
  const place: SecretPlace = {
    path: `/portal/orgs/${orgId}/vm-profiles/${id}/secrets`,
    services: `/portal/orgs/${orgId}/secret-services`,
    crumbs: [
      ...top,
      { label: profile.name, to: page },
      { label: 'Secrets', to: back },
    ],
    back,
    who: `Agents in workspaces on the ${profile.name} profile get it as an environment variable in their shell commands.`,
  }
  return <Page place={place} replacing={replacing} />
}

function MemberSecret() {
  const { userId = '' } = useParams<{ userId: string }>()
  const replacing = useReplacing()
  const team = useQuery({
    queryKey: ['team-members'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
  })
  const member = team.data?.members.find((m) => m.user_id === userId)
  const top = [{ label: 'Team', to: '/team' }]
  if (team.isError) return <Waiting replacing={replacing} crumbs={top} refused />
  if (!team.data) return <Waiting replacing={replacing} crumbs={top} />
  if (!member) return <Waiting replacing={replacing} crumbs={top} problem="This person may have left the team." />
  const name = member.full_name ?? member.email
  const back = `/team/${encodeURIComponent(userId)}/secrets`
  const place: SecretPlace = {
    path: `/portal/members/${encodeURIComponent(userId)}/secrets`,
    crumbs: [...top, { label: `${name}'s secrets`, to: back }],
    back,
    who: `Only ${name}'s own cloud igni's agents get it, as an environment variable in their shell commands. It overrides a group secret of the same name.`,
  }
  return <Page place={place} replacing={replacing} />
}

function MySecret() {
  const replacing = useReplacing()
  const place: SecretPlace = {
    path: '/portal/me/secrets',
    crumbs: [{ label: 'Your account', to: '/settings' }],
    back: '/settings',
    who: "Only your own cloud igni's agents get it, as an environment variable in their shell commands. It overrides a group secret of the same name.",
  }
  return <Page place={place} replacing={replacing} />
}

/** One route per kind of owner, each `…/secrets/new` and `…/secrets/:name`. */
export function SecretPage({ scope }: { scope: SecretScope }) {
  switch (scope) {
    case 'organisation':
      return <OrganisationSecret />
    case 'group':
      return <GroupSecret />
    case 'app':
      return <AppSecret />
    case 'profile':
      return <ProfileSecret />
    case 'member':
      return <MemberSecret />
    case 'mine':
      return <MySecret />
  }
}
