import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { SettingRow } from '../../ui/SettingRow'
import type { OnFeedback } from './feedback'

/** Issuing (or re-issuing) the background access the app's cloud workspace works with. */
export function AppCloudCredential({ appId, appName, onFeedback }: { appId: string; appName: string; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const enableCloud = useMutation({
    mutationFn: () => client.post(`/portal/apps/${appId}/vm-credential`),
    onSuccess: () => {
      setAsking(false)
      void queryClient.invalidateQueries({ queryKey: ['vm-credentials'] })
      onFeedback('success', "Issued. The server hands it to the app's cloud workspace when it creates it; nobody sees it.")
    },
    onError: (error) => {
      setAsking(false)
      onFeedback('critical', refusalOf(error))
    },
  })
  return (
    <>
      <SettingRow
        label="Background access"
        hint="Lets the app work in its cloud workspace on its own. Issuing again stops the old access at once."
        control={
          <Button onClick={() => setAsking(true)} busy={enableCloud.isPending}>
            Enable cloud / re-issue access
          </Button>
        }
      />
      {asking && (
        <ConfirmDialog
          title={`Issue background access for ${appName}?`}
          confirmLabel="Issue access"
          busy={enableCloud.isPending}
          onConfirm={() => enableCloud.mutate()}
          onCancel={() => setAsking(false)}
          consequence={
            <p>
              {appName}&apos;s cloud workspace gets new access of its own. Any access issued before stops working at once, so
              a run in progress may have to start again.
            </p>
          }
        />
      )}
    </>
  )
}
