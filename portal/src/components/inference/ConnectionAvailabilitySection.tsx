/** Which organisations may use a shared connection, set by the super admin on its page. */

import { useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import type { PinnedNode } from '../../types'
import { AvailabilitySection } from '../availability/AvailabilitySection'
import { INFERENCE_STATUS_KEY } from './fleet'

export function ConnectionAvailabilitySection({ node }: { node: PinnedNode }) {
  const queryClient = useQueryClient()
  return (
    <AvailabilitySection
      saved={{ available_to: node.available_to ?? 'all', org_ids: node.available_org_ids ?? [] }}
      onSave={async (value) => {
        await client.patch(`/portal/inference/nodes/${node.node_id}`, value)
        await queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
        await queryClient.invalidateQueries({ queryKey: ['inference-node', node.node_id] })
      }}
      footer="An organisation that is not chosen stops sending requests to it at once, and no longer sees it or its models."
    />
  )
}
