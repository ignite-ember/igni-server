/** Which organisations an extension is available to, set by the super admin on its page. */

import { useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import type { RegisteredClientDetail } from '../../types'
import { AvailabilitySection } from '../availability/AvailabilitySection'

export function ServiceAvailabilitySection({ registration }: { registration: RegisteredClientDetail }) {
  const queryClient = useQueryClient()
  return (
    <AvailabilitySection
      saved={{ available_to: registration.available_to ?? 'all', org_ids: registration.available_org_ids ?? [] }}
      onSave={async (value) => {
        const id = encodeURIComponent(registration.client_id)
        const detail = (await client.put<RegisteredClientDetail>(`/portal/clients/${id}/availability`, value)).data
        queryClient.setQueryData(['registered-client', registration.client_id], detail)
        await queryClient.invalidateQueries({ queryKey: ['registered-clients'] })
      }}
      footer="An organisation that is not chosen stops seeing it at once. Its approval is kept and counts again if it is chosen later."
    />
  )
}
