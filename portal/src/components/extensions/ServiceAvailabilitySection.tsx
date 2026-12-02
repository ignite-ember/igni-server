/** Which organisations an extension is available to, set by the super admin on its page. */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { DeploymentOrg, RegisteredClientDetail } from '../../types'
import { Button } from '../../ui/Button'
import { DetailSection } from '../../ui/DetailSection'
import type { OrganisationChoiceValue } from '../availability/availableTo'
import { OrganisationChoice } from '../availability/OrganisationChoice'

export function ServiceAvailabilitySection({ registration }: { registration: RegisteredClientDetail }) {
  const queryClient = useQueryClient()
  const saved: OrganisationChoiceValue = { available_to: registration.available_to ?? 'all', org_ids: registration.available_org_ids ?? [] }
  const [draft, setDraft] = useState<OrganisationChoiceValue>(saved)
  const orgs = useQuery({
    queryKey: ['deployment-organizations'],
    queryFn: () => client.get<DeploymentOrg[]>('/portal/deployment/organizations').then((r) => r.data),
  })
  const save = useMutation({
    mutationFn: (value: OrganisationChoiceValue) => {
      const id = encodeURIComponent(registration.client_id)
      return client.put<RegisteredClientDetail>(`/portal/clients/${id}/availability`, value).then((r) => r.data)
    },
    onSuccess: (detail) => {
      queryClient.setQueryData(['registered-client', registration.client_id], detail)
      queryClient.invalidateQueries({ queryKey: ['registered-clients'] })
    },
  })
  const changed =
    draft.available_to !== saved.available_to ||
    (draft.available_to === 'chosen' && [...draft.org_ids].sort().join() !== [...saved.org_ids].sort().join())

  return (
    <DetailSection
      title="Available to"
      footer={
        <span className="help-line">
          An organisation that is not chosen stops seeing it at once. Its approval is kept and counts again if it is chosen
          later.
        </span>
      }
    >
      <OrganisationChoice legend="Available to" value={draft} orgs={orgs.data ?? []} onChange={setDraft} disabled={save.isPending} />
      {save.isError && (
        <p className="ui-error" role="alert">
          {refusalOf(save.error)}
        </p>
      )}
      <div>
        <Button variant="primary" disabled={!changed || save.isPending} onClick={() => save.mutate(draft)}>
          Save
        </Button>
      </div>
    </DetailSection>
  )
}
