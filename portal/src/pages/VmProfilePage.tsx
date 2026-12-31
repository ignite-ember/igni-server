/**
 * One cloud workspace profile on its own page, under Cloud workspaces ›
 * Profiles, in tabs kept in `?tab=`: General (name and size), Behaviour,
 * Packages (with the last layer build), Privileged changes (with a refused
 * build's paths for a super admin to approve) and Secrets. `profiles/new` is
 * the same page, empty, without Secrets. Below General's form, and saved
 * apart from it, is how many with this profile may run at once. A super admin may open any
 * organisation's with `?org=`.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { ProfileRunningAtOnce } from '../components/capacity/ProfileRunningAtOnce'
import { profilesPath } from '../components/profiles/paths'
import { awaitingOf } from '../components/profiles/privilegedAreas'
import { ProfileForm } from '../components/profiles/ProfileForm'
import { PROFILE_SETTINGS_TABS, type ProfileSettingsTab } from '../components/profiles/settingsTabs'
import { SecretsSection } from '../components/secrets/SecretsSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { VmProfile, VmProfileSettings, VmProfilesOverview } from '../types'
import { Banner } from '../ui/Banner'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { Tabs } from '../ui/Tabs'
import { useToast } from '../ui/useToast'

type ProfileTab = ProfileSettingsTab | 'secrets'

const TAB_LABELS: Record<ProfileTab, string> = {
  general: 'General',
  behaviour: 'Behaviour',
  packages: 'Packages',
  privileged: 'Privileged changes',
  secrets: 'Secrets',
}

/** The tab a `?tab=` value names, or General when it names none the page has. */
function tabOf(param: string | null, tabs: readonly ProfileTab[]): ProfileTab {
  return tabs.find((tab) => tab === param) ?? 'general'
}

const BLANK_PROFILE: VmProfileSettings = {
  name: '',
  memory_mib: 4096,
  normal_memory_mib: 1024,
  vcpus: 1,
  idle_before_pause_s: 10,
  expected_memory_mib: null,
  packages: { apt: [], pip: [], npm: [] },
  setup_script: null,
  erase_after_idle_days: null,
  internet: false,
  terminal: false,
  files: true,
  pause_max_s: null,
  privileged_paths: [],
}

/** Whether people get this profile: the default, or a group with people in it names it. */
function usedByPeople(overview: VmProfilesOverview, profile: VmProfile): boolean {
  return profile.is_default || overview.groups.some((g) => g.member_count > 0 && (g.vm_profile_id ?? overview.default_profile_id) === profile.id)
}

export function VmProfilePage() {
  const { id } = useParams<{ id: string }>()
  const creating = id === undefined
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const me = useMe()
  const org = params.get('org')
  const orgId = org ?? me.data?.org_id ?? ''
  const isSuperAdmin = me.data?.is_super_admin === true
  const back = profilesPath(org)

  const overview = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: !!orgId,
  })
  const profile = creating ? undefined : overview.data?.profiles.find((p) => p.id === id)
  const title = creating ? 'New profile' : (profile?.name ?? 'Profile')
  useDocumentTitle(title)
  const tabs: readonly ProfileTab[] = profile ? [...PROFILE_SETTINGS_TABS, 'secrets'] : PROFILE_SETTINGS_TABS
  const activeTab = tabOf(params.get('tab'), tabs)
  /** The address of a tab: General is the bare page; `?org=` stays. */
  const tabHref = (tab: ProfileTab) => {
    const next = new URLSearchParams(params)
    if (tab === 'general') next.delete('tab')
    else next.set('tab', tab)
    const query = next.toString()
    return query ? `?${query}` : '?'
  }
  const showTab = (tab: ProfileTab) => setParams(new URLSearchParams(tabHref(tab).slice(1)), { replace: true })
  const waiting = profile ? awaitingOf(profile).length : 0

  const save = useMutation({
    mutationFn: (settings: VmProfileSettings) =>
      creating
        ? client.post<VmProfile>(`/portal/orgs/${orgId}/vm-profiles`, settings)
        : client.put<VmProfile>(`/portal/orgs/${orgId}/vm-profiles/${id}`, settings),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
      toast({ title: 'Profile saved' })
      navigate(back)
    },
  })
  const approve = useMutation({
    mutationFn: (paths: string[]) =>
      client.post<VmProfile>(`/portal/orgs/${orgId}/vm-profiles/${id}/approve-build-paths`, { paths }).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
      toast({ title: "Approved; the profile's layer will be built again" })
    },
  })

  const rebuild = useMutation({
    mutationFn: () => client.post<VmProfile>(`/portal/orgs/${orgId}/vm-profiles/${id}/layer-rebuild`).then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
      toast({ title: "Asked; the profile's layer will be built again" })
    },
  })

  const crumbs = [
    { label: 'Cloud workspaces', to: '/cloud-workspaces' },
    { label: 'Profiles', to: back },
    { label: title },
  ]
  const header =
    overview.data && (creating || profile) ? (
      <Tabs
        label="Profile sections"
        current={activeTab}
        items={tabs.map((tab) => ({
          id: tab,
          label: TAB_LABELS[tab],
          to: tabHref(tab),
          ...(tab === 'privileged' && waiting > 0 && { count: waiting }),
        }))}
      />
    ) : undefined
  const shell = (children: React.ReactNode) => (
    <PageShell
      title={title}
      crumbs={crumbs}
      tabs={header}
      onEscape={() => navigate(back)}
      subtitle={creating ? 'How big each workspace is and what its layer holds.' : undefined}
    >
      {children}
    </PageShell>
  )

  if (overview.isError) {
    return shell(<PageEmpty icon="lock" title="Organisation admins only" hint={refusalOf(overview.error, 'This page is not available to you.')} />)
  }
  if (!overview.data) return shell(<PageLoading label="Loading the profile…" />)
  if (!creating && !profile) {
    return shell(<Banner title="This profile may have been deleted.">There is no profile with this address in the organisation.</Banner>)
  }

  return shell(
    <>
      <ProfileForm
        key={creating ? 'new' : profile!.id}
        initial={profile ?? BLANK_PROFILE}
        profile={profile}
        saving={save.isPending}
        error={save.isError ? refusalOf(save.error) : null}
        maxIdleDays={overview.data.caps.max_erase_after_idle_days ?? null}
        maxPauseS={overview.data.caps.max_pause_s ?? null}
        isSuperAdmin={isSuperAdmin}
        onSave={(settings) => save.mutate(settings)}
        onCancel={() => navigate(back)}
        onApprove={(paths) => approve.mutateAsync(paths)}
        approving={approve.isPending}
        approveError={approve.isError ? refusalOf(approve.error) : null}
        rebuild={{
          onRebuild: () => rebuild.mutate(),
          pending: rebuild.isPending,
          error: rebuild.isError ? refusalOf(rebuild.error) : null,
        }}
        tab={activeTab === 'secrets' ? undefined : activeTab}
        hidden={activeTab === 'secrets'}
        onShowTab={showTab}
      />
      {profile && activeTab === 'general' && <ProfileRunningAtOnce orgId={orgId} profileId={profile.id} usedByPeople={usedByPeople(overview.data, profile)} />}
      {profile && activeTab === 'secrets' && (
        <SecretsSection
          path={`/portal/orgs/${orgId}/vm-profiles/${profile.id}/secrets`}
          pagesAt={`/cloud-workspaces/profiles/${encodeURIComponent(profile.id)}/secrets`}
          search={org ? `?org=${encodeURIComponent(org)}` : ''}
          whose="this profile's"
          lockable
          sealedOnlyPath={`/portal/orgs/${orgId}/vm-profiles/${profile.id}/sealed-only`}
          sealedOnlyLevel="profile"
        />
      )}
    </>,
  )
}
