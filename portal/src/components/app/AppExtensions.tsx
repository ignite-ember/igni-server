import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { GroupExtension, GroupExtensionList } from '../../types'
import { DetailSection } from '../../ui/DetailSection'
import { SettingRow } from '../../ui/SettingRow'
import { Switch } from '../../ui/Switch'
import { useSavedFlash } from '../../ui/useSavedFlash'
import type { OnFeedback } from './feedback'

/** The app's own extension switches: off until switched on here, whatever any group says. */
export function AppExtensions({ appId, onFeedback }: { appId: string; onFeedback: OnFeedback }) {
  const extensions = useQuery({
    queryKey: ['app-extensions', appId],
    queryFn: () => client.get<GroupExtensionList>(`/portal/apps/${appId}/extensions`).then((r) => r.data),
  })
  const list = extensions.data?.extensions ?? []
  return (
    <DetailSection
      title="Extensions"
      description="An approved extension reaches this app only once you switch it on here. Groups' switches do not apply to apps."
    >
      {extensions.isSuccess && list.length === 0 && <p className="help-line">No extensions approved for your organisation yet. Approve them under Allowed extensions.</p>}
      {list.map((extension) => (
        <ExtensionRow key={extension.extension_id} appId={appId} extension={extension} onFeedback={onFeedback} />
      ))}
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
