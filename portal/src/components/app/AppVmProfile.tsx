import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { OrgApp, VmProfilesOverview } from '../../types'
import { SettingRow } from '../../ui/SettingRow'
import { cloudProfileOf } from '../profiles/assignments'
import { ProfileChip } from '../profiles/ProfileChip'
import { ProfilePickerRow } from '../profiles/ProfilePickerRow'
import { groupOf } from './appSetup'
import type { OnFeedback } from './feedback'
import { FromGroup } from './FromGroup'

const LABEL = 'Cloud workspace profile'

/** Which profile the app's cloud workspace gets: its own, saved as it changes — or, while it is in a group, the group's, read-only. */
export function AppVmProfile({ app, orgId, onFeedback }: { app: OrgApp; orgId: string; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const profiles = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: !!orgId,
  })
  const assign = useMutation({
    mutationFn: (profileId: string | null) => client.put(`/portal/orgs/${orgId}/apps/${app.app_id}/vm-profile`, { profile_id: profileId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['app', app.app_id] })
      void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
    },
    onError: (error) => onFeedback('critical', refusalOf(error)),
  })
  const group = groupOf(app)
  if (group) {
    return (
      <SettingRow
        label={LABEL}
        hint={
          <>
            From <FromGroup group={group} />, while the app is in it.
          </>
        }
        control={profiles.data ? <ProfileChip overview={profiles.data} profileId={cloudProfileOf(app, profiles.data)} fromGroup={group.name} /> : null}
      />
    )
  }
  return (
    <ProfilePickerRow
      who={app.name}
      kind="app"
      label={LABEL}
      selectLabel={LABEL}
      hint="How big this app's cloud workspace is and whether it reaches the internet."
      value={app.vm_profile_id}
      profiles={profiles.data?.profiles ?? []}
      disabled={!profiles.data || assign.isPending}
      onAssign={(profileId) => assign.mutateAsync(profileId)}
    />
  )
}
