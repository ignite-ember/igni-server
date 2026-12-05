/**
 * Who gets which cloud workspace profile: each group's, which everyone in
 * it gets, and each app's. An app in a group gets its group's profile in
 * place of its own, so it shows that one read-only, from the group; only
 * an app in no group has a picker. Changes save as they are made. A super
 * admin may open any organisation's with `?org=`.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { FromGroup } from '../components/app/FromGroup'
import { cloudProfileOf } from '../components/profiles/assignments'
import { ProfileChip } from '../components/profiles/ProfileChip'
import { ProfilePickerRow } from '../components/profiles/ProfilePickerRow'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { AppAssignment, VmProfilesOverview } from '../types'
import { Banner } from '../ui/Banner'
import { DetailSection } from '../ui/DetailSection'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell, type PageFrame } from '../ui/PageShell'
import { SettingRow } from '../ui/SettingRow'
import { countOf } from '../utils/plural'

const RULE = "A person gets their group's profile. An app in a group gets its group's; an app in no group has its own."

/** An app in a group: its group's profile, read-only, and the way to the group. */
function FromGroupRow({ app, overview, linked }: { app: AppAssignment; overview: VmProfilesOverview; linked: boolean }) {
  const group = { id: app.group_id ?? '', name: overview.groups.find((g) => g.id === app.group_id)?.name ?? 'its group' }
  return (
    <SettingRow
      label={app.name}
      hint={<>From {linked ? <FromGroup group={group} /> : group.name}</>}
      control={<ProfileChip overview={overview} profileId={cloudProfileOf(app, overview)} fromGroup={group.name} />}
    />
  )
}

export function VmProfileAssignmentsPage({ frame }: { frame: PageFrame }) {
  useDocumentTitle(frame.title)
  const queryClient = useQueryClient()
  const me = useMe()
  const [params] = useSearchParams()
  const [error, setError] = useState<string | null>(null)
  const org = params.get('org')
  const orgId = org ?? me.data?.org_id ?? ''
  // A group's page is its own organisation's: another organisation's groups are named, not linked.
  const linked = !org || org === me.data?.org_id

  const overview = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: !!orgId,
  })
  const assign = useMutation({
    mutationFn: ({ kind, id, profileId }: { kind: 'groups' | 'apps'; id: string; profileId: string | null }) =>
      kind === 'groups'
        ? client.put(`/portal/orgs/${orgId}/groups/${id}/vm-profile`, { profile_id: profileId })
        : client.put(`/portal/orgs/${orgId}/apps/${id}/vm-profile`, { profile_id: profileId }),
    onSuccess: () => {
      setError(null)
      void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
    },
    onError: (err) => setError(refusalOf(err)),
  })

  if (overview.isError) {
    return (
      <PageShell title={frame.title} tabs={frame.tabs}>
        <PageEmpty icon="lock" title="Organisation admins only" hint={refusalOf(overview.error, 'This page is not available to you.')} />
      </PageShell>
    )
  }

  const data = overview.data
  return (
    <PageShell title={frame.title} tabs={frame.tabs} subtitle={RULE}>
      {error && (
        <Banner title="Not changed" onDismiss={() => setError(null)}>
          {error}
        </Banner>
      )}
      {!data ? (
        <PageLoading />
      ) : (
        <>
          <DetailSection
            title="Groups"
            count={data.groups.length}
            description="Everyone in a group gets its profile. Changes save at once and apply the next time each workspace starts or wakes."
          >
            {data.groups.length === 0 && <p className="help-line">No groups yet.</p>}
            {data.groups.map((group) => (
              <ProfilePickerRow
                key={group.id}
                who={group.name}
                kind="group"
                hint={countOf(group.member_count, 'person', 'people')}
                value={group.vm_profile_id}
                profiles={data.profiles}
                onAssign={(profileId) => assign.mutateAsync({ kind: 'groups', id: group.id, profileId })}
              />
            ))}
          </DetailSection>

          <DetailSection title="Apps" count={data.apps.length}>
            {data.apps.length === 0 && <p className="help-line">No apps yet.</p>}
            {data.apps.map((app) =>
              app.group_id ? (
                <FromGroupRow key={app.id} app={app} overview={data} linked={linked} />
              ) : (
                <ProfilePickerRow
                  key={app.id}
                  who={app.name}
                  kind="app"
                  hint="In no group: its own profile"
                  value={app.vm_profile_id}
                  profiles={data.profiles}
                  onAssign={(profileId) => assign.mutateAsync({ kind: 'apps', id: app.id, profileId })}
                />
              ),
            )}
          </DetailSection>
        </>
      )}
    </PageShell>
  )
}
