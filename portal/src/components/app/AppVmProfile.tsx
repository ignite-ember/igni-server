import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { OrgApp, VmProfilesOverview } from '../../types'
import { Select } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'
import type { OnFeedback } from './feedback'
import { FromGroup } from './FromGroup'

/** Which profile the app's cloud workspace gets: one of the organisation's, or its default — or, while it is in a group, the group's, read-only. Saves as it changes. */
export function AppVmProfile({ app, orgId, onFeedback }: { app: OrgApp; orgId: string; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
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
      flash()
    },
    onError: (error) => onFeedback('critical', refusalOf(error)),
  })
  const all = profiles.data?.profiles ?? []
  const fallback = all.find((p) => p.is_default)
  const group = app.group_id ? { id: app.group_id, name: app.group_name ?? app.group_id } : null
  const groupProfile = group ? (profiles.data?.groups.find((g) => g.id === group.id)?.vm_profile_id ?? null) : null
  return (
    <SettingRow
      label="Cloud workspace profile"
      hint={
        group ? (
          <>
            From <FromGroup group={group} />, while the app is in it.
          </>
        ) : (
          "How big this app's cloud workspace is and whether it reaches the internet."
        )
      }
      saved={saved}
      control={
        <Select
          aria-label="Cloud workspace profile"
          value={(group ? groupProfile : app.vm_profile_id) ?? ''}
          onChange={(e) => assign.mutate(e.target.value || null)}
          disabled={!!group || !profiles.data || assign.isPending}
        >
          <option value="">{fallback ? `Org default (${fallback.name})` : 'Org default'}</option>
          {all
            .filter((p) => !p.is_default)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </Select>
      }
    />
  )
}
