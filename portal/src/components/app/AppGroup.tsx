import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { OrgApp, OrgGroupList } from '../../types'
import { Select } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'
import type { OnFeedback } from './feedback'

/** The group whose setup the app gets in place of its own, or none. Saves as it changes. */
export function AppGroup({ app, onFeedback }: { app: OrgApp; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const groups = useQuery({
    queryKey: ['groups'],
    queryFn: () => client.get<OrgGroupList>('/portal/groups').then((r) => r.data),
  })
  const assign = useMutation({
    mutationFn: (groupId: string | null) => client.patch<OrgApp>(`/portal/apps/${app.app_id}`, { group_id: groupId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['app', app.app_id] })
      flash()
    },
    onError: (error) => onFeedback('critical', refusalOf(error)),
  })
  return (
    <SettingRow
      label="Group"
      hint="In a group, the app gets the group's agents, policy, extensions, workspace profile and model in place of its own."
      saved={saved}
      control={
        <Select
          aria-label="Group"
          value={app.group_id ?? ''}
          onChange={(e) => assign.mutate(e.target.value || null)}
          disabled={!groups.data || assign.isPending}
        >
          <option value="">No group (its own setup)</option>
          {(groups.data?.groups ?? []).map((g) => (
            <option key={g.id} value={g.id} disabled={g.mode === 'local'}>
              {g.mode === 'local' ? `${g.name} (runs only on people's computers)` : g.name}
            </option>
          ))}
        </Select>
      }
    />
  )
}
