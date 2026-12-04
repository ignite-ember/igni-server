/**
 * One cloud workspace profile on its own page, under Cloud workspaces ›
 * Profiles: every setting, its last layer build, and a refused build's
 * privileged changes for a super admin to approve, and its secrets. `profiles/new` is the
 * same page, empty. A super admin may open any organisation's with `?org=`.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { profilesPath } from '../components/profiles/paths'
import { ProfileForm } from '../components/profiles/ProfileForm'
import { SecretsSection } from '../components/secrets/SecretsSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { VmProfile, VmProfileSettings, VmProfilesOverview } from '../types'
import { Banner } from '../ui/Banner'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { useToast } from '../ui/useToast'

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
  pause_max_s: null,
  privileged_paths: [],
}

export function VmProfilePage() {
  const { id } = useParams<{ id: string }>()
  const creating = id === undefined
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [params] = useSearchParams()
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

  const crumbs = [
    { label: 'Cloud workspaces', to: '/cloud-workspaces' },
    { label: 'Profiles', to: back },
    { label: title },
  ]
  const shell = (children: React.ReactNode) => (
    <PageShell title={title} crumbs={crumbs} wide onEscape={() => navigate(back)} subtitle={creating ? 'How big each workspace is and what its layer holds.' : undefined}>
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
      />
      {profile && <SecretsSection path={`/portal/orgs/${orgId}/vm-profiles/${profile.id}/secrets`} whose="this profile's" />}
    </>,
  )
}
