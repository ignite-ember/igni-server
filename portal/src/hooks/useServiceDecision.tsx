import { useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import type { RegisteredClient } from '../types'
import { ConfirmDialog } from '../ui/ConfirmDialog'

export type ServiceDecision = 'approve' | 'revoke' | 'remove'

const CONSEQUENCE: Record<ServiceDecision, string> = {
  approve:
    "It becomes available to every organisation on this server. It acts in an organisation only once that organisation's admins enable it there, and reaches the groups they switch it on for.",
  revoke:
    "It stops for every organisation on this server, not only one: it can no longer get tokens, and every person's machine removes its extension the next time it looks for updates. Tokens it already holds stop working within ten minutes. To turn it off for a single organisation, disable it there instead, from its list of organisations.",
  remove: 'The registration is forgotten. If the extension is still running, it registers again the next time it starts and waits here for approval.',
}

/** What deciding on a platform client means, where it differs: it is offered to no organisation and ships nothing to machines. */
const PLATFORM_CONSEQUENCE: Partial<Record<ServiceDecision, string>> = {
  approve: "It may act as the cloud's own component for every organisation on this server. No organisation is offered it, and nothing reaches people's machines.",
  revoke: 'It can no longer get tokens. Tokens it already holds stop working within ten minutes.',
}

const CONFIRM: Record<ServiceDecision, string> = { approve: 'Approve', revoke: 'Revoke', remove: 'Remove' }

/** Whom an extension's decision reaches, in its dialog's title: the server's decisions are the whole server's. */
const SERVICE_SCOPE: Record<ServiceDecision, string> = { approve: ' for this server', revoke: ' for the whole server', remove: ' from the server' }

/**
 * A super admin's decision on a registered extension, from the list or
 * from its own page. Every decision asks first and says who it reaches;
 * approving also needs the thumbprint checked against the extension's own
 * log, because anyone who can reach this server can ask to connect.
 * Both pages show `decide.error` the same way — a "Not changed" banner
 * with the server's reason, which is how a 409 for an extension id
 * another approved service already ships reaches the person.
 */
export function useServiceDecision({ onRemoved }: { onRemoved?: () => void } = {}): {
  decide: ReturnType<typeof useDecideMutation>
  request: (registration: RegisteredClient, decision: ServiceDecision) => void
  dialog: ReactNode
} {
  const decide = useDecideMutation(onRemoved)
  const [confirming, setConfirming] = useState<{ registration: RegisteredClient; decision: ServiceDecision } | null>(null)

  function request(registration: RegisteredClient, decision: ServiceDecision) {
    decide.reset()
    setConfirming({ registration, decision })
  }

  const dialog = confirming && (
    <ConfirmDialog
      title={`${CONFIRM[confirming.decision]} ${confirming.registration.name}${confirming.registration.kind === 'service' ? SERVICE_SCOPE[confirming.decision] : ''}?`}
      confirmLabel={CONFIRM[confirming.decision]}
      danger={confirming.decision !== 'approve'}
      requiredCheck={
        confirming.decision === 'approve' ? `This matches the thumbprint in ${confirming.registration.name}'s log` : undefined
      }
      onCancel={() => setConfirming(null)}
      onConfirm={() => {
        const chosen = confirming
        setConfirming(null)
        decide.mutate(chosen)
      }}
      consequence={
        <>
          {confirming.decision === 'approve' && (
            <code className="code-block" style={{ display: 'block', overflowWrap: 'anywhere' }}>
              {confirming.registration.thumbprint}
            </code>
          )}
          <p>
            {(confirming.registration.kind === 'platform' ? PLATFORM_CONSEQUENCE[confirming.decision] : undefined) ??
              CONSEQUENCE[confirming.decision]}
          </p>
        </>
      }
    />
  )

  return { decide, request, dialog }
}

function useDecideMutation(onRemoved?: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ registration, decision }: { registration: RegisteredClient; decision: ServiceDecision }) => {
      // Each path written out whole, so the route check can match it.
      const id = encodeURIComponent(registration.client_id)
      if (decision === 'remove') return client.delete(`/portal/clients/${id}`)
      if (decision === 'approve') return client.post<RegisteredClient>(`/portal/clients/${id}/approve`)
      return client.post<RegisteredClient>(`/portal/clients/${id}/revoke`)
    },
    onSuccess: (_, { registration, decision }) => {
      void queryClient.invalidateQueries({ queryKey: ['registered-clients'] })
      if (decision === 'remove') {
        queryClient.removeQueries({ queryKey: ['registered-client', registration.client_id] })
        onRemoved?.()
      } else {
        void queryClient.invalidateQueries({ queryKey: ['registered-client', registration.client_id] })
      }
    },
  })
}
