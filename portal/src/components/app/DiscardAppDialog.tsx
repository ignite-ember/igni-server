import { useState, type RefObject } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { DiscardedApp, OrgApp } from '../../types'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import type { OnFeedback } from './feedback'
import { useAppHold } from './useAppHold'

/**
 * The confirm for discarding the app, opened from the page's actions menu:
 * removed at once, its place under the licence freed, its cloud workspace
 * erased in the background — or a fresh app started in its place, which
 * the page then opens.
 */
export function DiscardAppDialog({
  app,
  orgId,
  returnFocusRef,
  onClose,
  onFeedback,
}: {
  app: OrgApp
  orgId: string
  returnFocusRef: RefObject<HTMLButtonElement | null>
  onClose: () => void
  onFeedback: OnFeedback
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const hold = useAppHold(orgId, app.app_id)
  const [startFresh, setStartFresh] = useState(false)

  const discard = useMutation({
    mutationFn: (fresh: boolean) => client.post<DiscardedApp>(`/portal/apps/${app.app_id}/discard`, { start_fresh: fresh }).then((r) => r.data),
    onSuccess: (result) => {
      onClose()
      void queryClient.invalidateQueries({ queryKey: ['apps'] })
      void queryClient.invalidateQueries({ queryKey: ['erasures', orgId] })
      navigate(result.fresh_app ? `/apps/${result.fresh_app.app_id}` : '/apps')
    },
    onError: (error) => {
      onClose()
      onFeedback('critical', refusalOf(error))
    },
  })

  return (
    <ConfirmDialog
      danger
      title={`Discard ${app.name}?`}
      confirmLabel="Discard app"
      busy={discard.isPending}
      returnFocusRef={returnFocusRef}
      onConfirm={() => discard.mutate(startFresh)}
      onCancel={onClose}
      consequence={
        <div className="form-stack">
          <p>
            The app is removed now: its cloud workspace can never be woken again and its access stops working. Its place
            under your licence is freed at once, so you can start a new app straight away. Its memory, snapshots, volume
            and keys are erased in the background — unless a legal hold is placed on it. Its conversations in your
            organisation&apos;s database are erased with it.
          </p>
          {hold && <p><strong>A legal hold stands: its data is kept until the hold is released.</strong></p>}
          <label className="ui-check">
            <input type="checkbox" checked={startFresh} onChange={(e) => setStartFresh(e.target.checked)} />
            <span>Start a fresh app with the same name, key and settings</span>
          </label>
        </div>
      }
    />
  )
}
