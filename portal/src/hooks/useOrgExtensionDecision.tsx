import { useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { extensionName, reachOf } from '../components/extensions/orgExtensions'
import type { OrganisationExtension } from '../types'
import { ConfirmDialog } from '../ui/ConfirmDialog'

export type OrgDecision = 'approve' | 'revoke'

const CONFIRM: Record<OrgDecision, string> = { approve: 'Enable', revoke: 'Disable' }

/**
 * An organisation's decision on an offered extension — Enable or Disable,
 * for the organisation picked in the switcher only — from the list or
 * from the extension's own page. Every decision asks first: enabling names
 * what it lets the service reach, disabling says it stops at once.
 */
export function useOrgExtensionDecision(orgId: string, orgName: string): {
  decide: ReturnType<typeof useDecideMutation>
  request: (extension: OrganisationExtension, decision: OrgDecision) => void
  dialog: ReactNode
} {
  const decide = useDecideMutation(orgId)
  const [confirming, setConfirming] = useState<{ extension: OrganisationExtension; decision: OrgDecision } | null>(null)

  function request(extension: OrganisationExtension, decision: OrgDecision) {
    decide.reset()
    setConfirming({ extension, decision })
  }

  const dialog = confirming && (
    <ConfirmDialog
      title={`${CONFIRM[confirming.decision]} ${extensionName(confirming.extension)} for ${orgName}?`}
      confirmLabel={CONFIRM[confirming.decision]}
      danger={confirming.decision === 'revoke'}
      onCancel={() => setConfirming(null)}
      onConfirm={() => {
        const chosen = confirming
        setConfirming(null)
        decide.mutate(chosen)
      }}
      consequence={
        confirming.decision === 'approve' ? (
          <>
            <p>{confirming.extension.name} will be able to:</p>
            <ul>
              {reachOf(confirming.extension, orgName).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            {confirming.extension.name} stops acting in {orgName} at once: tokens it holds for {orgName} are refused, and
            people’s machines here remove its extension the next time they look for updates. Its group and app switches
            are kept for if you enable it again. It is still asked to erase people’s data on request.
          </p>
        )
      }
    />
  )

  return { decide, request, dialog }
}

function useDecideMutation(orgId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ extension, decision }: { extension: OrganisationExtension; decision: OrgDecision }) => {
      const id = encodeURIComponent(extension.client_id)
      return decision === 'approve'
        ? client.post<OrganisationExtension>(`/portal/orgs/${orgId}/extensions/${id}/approve`)
        : client.post<OrganisationExtension>(`/portal/orgs/${orgId}/extensions/${id}/revoke`)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['org-extensions', orgId] })
      void queryClient.invalidateQueries({ queryKey: ['group-extensions'] })
      void queryClient.invalidateQueries({ queryKey: ['app-extensions'] })
      void queryClient.invalidateQueries({ queryKey: ['registered-clients'] })
      void queryClient.invalidateQueries({ queryKey: ['registered-client'] })
    },
  })
}
