import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { parsePublicJwks } from '../../lib/publicJwks'
import type { OrgApp } from '../../types'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Field } from '../../ui/Field'
import { Textarea } from '../../ui/inputs'
import type { OnFeedback } from './feedback'

/** A key rotation: the app's new public key replaces its old one at once, after a confirm. */
export function ReplaceAppKeys({ appId, appName, onFeedback }: { appId: string; appName: string; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const [newKey, setNewKey] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [ready, setReady] = useState<{ keys: Record<string, unknown>[] } | null>(null)
  const rotate = useMutation({
    mutationFn: (jwks: { keys: Record<string, unknown>[] }) => client.put<OrgApp>(`/portal/apps/${appId}/keys`, { jwks }),
    onSuccess: () => {
      setNewKey('')
      setReady(null)
      void queryClient.invalidateQueries({ queryKey: ['app', appId] })
      onFeedback('success', 'Keys replaced. The old key no longer gets tokens.')
    },
    onError: (error) => {
      setReady(null)
      onFeedback('critical', refusalOf(error))
    },
  })
  return (
    <form
      aria-label="Replace keys"
      className="form-stack"
      onSubmit={(e) => {
        e.preventDefault()
        const jwks = parsePublicJwks(newKey)
        if (typeof jwks === 'string') setProblem(jwks)
        else {
          setProblem(null)
          setReady(jwks)
        }
      }}
    >
      <Field label="Replace keys" hint="The app's new public key. Its old key stops getting tokens at once." error={problem}>
        <Textarea mono value={newKey} onChange={(e) => setNewKey(e.target.value)} rows={3} />
      </Field>
      <div>
        <Button type="submit" busy={rotate.isPending}>
          Replace keys
        </Button>
      </div>
      {ready && (
        <ConfirmDialog
          title={`Replace ${appName}'s key?`}
          confirmLabel="Replace keys"
          danger
          busy={rotate.isPending}
          onConfirm={() => rotate.mutate(ready)}
          onCancel={() => setReady(null)}
          consequence={<p>{appName} stops getting tokens with its old key at once. It works again only once it uses the new one.</p>}
        />
      )}
    </form>
  )
}
