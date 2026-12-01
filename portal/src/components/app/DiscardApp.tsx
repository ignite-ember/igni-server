import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { DiscardedApp, OrgApp } from '../../types'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { DetailSection } from '../../ui/DetailSection'
import type { OnFeedback } from './feedback'
import { useAppHold } from './useAppHold'

/**
 * Discarding the app, behind a confirm: removed at once, its place under
 * the licence freed, its cloud workspace erased in the background — or a
 * fresh app started in its place, which the page then opens.
 */
export function DiscardApp({ app, orgId, onFeedback }: { app: OrgApp; orgId: string; onFeedback: OnFeedback }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const hold = useAppHold(orgId, app.app_id)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [confirming, setConfirming] = useState(false)
  const [startFresh, setStartFresh] = useState(false)

  const discard = useMutation({
    mutationFn: (fresh: boolean) => client.post<DiscardedApp>(`/portal/apps/${app.app_id}/discard`, { start_fresh: fresh }).then((r) => r.data),
    onSuccess: (result) => {
      setConfirming(false)
      void queryClient.invalidateQueries({ queryKey: ['apps'] })
      void queryClient.invalidateQueries({ queryKey: ['erasures', orgId] })
      navigate(result.fresh_app ? `/apps/${result.fresh_app.app_id}` : '/apps')
    },
    onError: (error) => {
      setConfirming(false)
      onFeedback('critical', refusalOf(error))
    },
  })

  return (
    <DetailSection title="Discard app" description="Removes the app now and frees its place under your licence.">
      <div>
        <Button ref={buttonRef} variant="danger" onClick={() => setConfirming(true)} busy={discard.isPending}>
          Discard app
        </Button>
      </div>
      {confirming && (
        <ConfirmDialog
          danger
          title={`Discard ${app.name}?`}
          confirmLabel="Discard app"
          busy={discard.isPending}
          returnFocusRef={buttonRef}
          onConfirm={() => discard.mutate(startFresh)}
          onCancel={() => setConfirming(false)}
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
      )}
    </DetailSection>
  )
}
