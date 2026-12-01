import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { formatDay } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { Field } from '../../ui/Field'
import { TextInput } from '../../ui/inputs'
import type { OnFeedback } from './feedback'
import { useAppHold } from './useAppHold'

/** A legal hold on the app: placed with a reason, released after a confirm when it no longer applies. */
export function AppLegalHold({ appId, appName, orgId, onFeedback }: { appId: string; appName: string; orgId: string; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const hold = useAppHold(orgId, appId)
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [releasing, setReleasing] = useState(false)
  const failed = (error: unknown) => onFeedback('critical', refusalOf(error))

  const place = useMutation({
    mutationFn: () => client.put(`/portal/orgs/${orgId}/legal-holds/apps/${appId}`, { reason: reason.trim() }),
    onSuccess: () => {
      setReason('')
      void queryClient.invalidateQueries({ queryKey: ['legal-holds', orgId] })
      onFeedback('success', 'Legal hold placed. Nothing of this app is erased while it stands, even once it is discarded.')
    },
    onError: failed,
  })
  const release = useMutation({
    mutationFn: () => client.delete(`/portal/orgs/${orgId}/legal-holds/apps/${appId}`),
    onSuccess: () => {
      setReleasing(false)
      void queryClient.invalidateQueries({ queryKey: ['legal-holds', orgId] })
      onFeedback('success', 'Legal hold released.')
    },
    onError: (error) => {
      setReleasing(false)
      failed(error)
    },
  })

  return (
    <DetailSection title="Legal hold">
      {hold ? (
        <div className="form-stack">
          <p className="help-line">
            Held since {formatDay(hold.placed_at)}: {hold.reason}. Nothing of this app&apos;s cloud workspace or its spaces
            is erased while the hold stands — not after inactivity, not when it is discarded.
          </p>
          <div>
            <Button onClick={() => setReleasing(true)} busy={release.isPending}>
              Release legal hold
            </Button>
          </div>
        </div>
      ) : (
        <form
          aria-label="Place a legal hold"
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!reason.trim()) return setProblem('Say why it is held, for whoever releases it.')
            setProblem(null)
            place.mutate()
          }}
        >
          <Field label="Reason for a legal hold" hint="While it stands, nothing of this app's cloud workspace or its spaces is erased." error={problem}>
            <TextInput value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div>
            <Button type="submit" busy={place.isPending} disabled={!orgId}>
              Place legal hold
            </Button>
          </div>
        </form>
      )}
      {releasing && (
        <ConfirmDialog
          title={`Release the hold on ${appName}?`}
          confirmLabel="Release legal hold"
          busy={release.isPending}
          onConfirm={() => release.mutate()}
          onCancel={() => setReleasing(false)}
          consequence={<p>{appName}&apos;s data can be erased again: after inactivity, or straight away if the app has been discarded.</p>}
        />
      )}
    </DetailSection>
  )
}
