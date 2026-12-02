import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { GroupExtension, GroupExtensionList } from '../../types'
import { DetailSection } from '../../ui/DetailSection'
import { SettingRow } from '../../ui/SettingRow'
import { Switch } from '../../ui/Switch'
import { useSavedFlash } from '../../ui/useSavedFlash'
import type { OnFeedback } from './feedback'
import { FromGroup, type AppGroupRef } from './FromGroup'

/** The app's own extension switches: off until switched on here, whatever any group says — or, while the app is in a group, that group's, read-only. */
export function AppExtensions({ appId, group, onFeedback }: { appId: string; group: AppGroupRef | null; onFeedback: OnFeedback }) {
  const path = group ? `/portal/groups/${group.id}/extensions` : `/portal/apps/${appId}/extensions`
  const extensions = useQuery({
    queryKey: group ? ['group-extensions', group.id] : ['app-extensions', appId],
    queryFn: () => client.get<GroupExtensionList>(path).then((r) => r.data),
  })
  const list = extensions.data?.extensions ?? []
  return (
    <DetailSection
      title="Extensions"
      description={
        group ? (
          <>
            From <FromGroup group={group} />: the group&apos;s switches apply to this app while it is in the group.
          </>
        ) : (
          "An approved extension reaches this app only once you switch it on here. Groups' switches do not apply to apps."
        )
      }
    >
      {extensions.isSuccess && list.length === 0 && <p className="help-line">No extensions approved for your organisation yet. Approve them under Allowed extensions.</p>}
      {list.map((extension) =>
        group ? (
          <SettingRow
            key={extension.extension_id}
            label={extension.name}
            hint={extension.description || undefined}
            control={<Switch label={extension.name} checked={extension.enabled} disabled onChange={() => {}} />}
          />
        ) : (
          <ExtensionRow key={extension.extension_id} appId={appId} extension={extension} onFeedback={onFeedback} />
        ),
      )}
    </DetailSection>
  )
}

function ExtensionRow({ appId, extension, onFeedback }: { appId: string; extension: GroupExtension; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const setEnabled = useMutation({
    mutationFn: (enabled: boolean) => client.put(`/portal/apps/${appId}/extensions/${extension.extension_id}`, { enabled }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['app-extensions', appId] })
      flash()
    },
    onError: (error) => onFeedback('critical', refusalOf(error)),
  })
  return (
    <SettingRow
      label={extension.name}
      hint={extension.description || undefined}
      saved={saved}
      control={
        <Switch label={extension.name} checked={extension.enabled} disabled={setEnabled.isPending} onChange={(on) => setEnabled.mutate(on)} />
      }
    />
  )
}
