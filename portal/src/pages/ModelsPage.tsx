/**
 * Models & limits: whether the team's AI works, and the connections it may
 * use — the organisation's own and those the server granted it. An
 * organisation admin adds, tests, edits and removes its own here, and sets
 * its models and limits on every one it may use; a server-owned connection's
 * address and sign-in are a super admin's, under Server › Models & limits.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'

import client from '../api/client'
import { ModelBudgetMeters } from '../components/budgets/ModelBudgetMeters'
import { useAuthMethods } from '../components/inference/auth'
import { INFERENCE_STATUS_KEY } from '../components/inference/fleet'
import { ModelStatusCard } from '../components/inference/ModelStatusCard'
import { NodeDialog } from '../components/inference/NodeDialog'
import { isOrgAdmin, serverHasOrgConnections } from '../components/inference/scope'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { InferenceStatus } from '../types'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { PageShell } from '../ui/PageShell'

export function ModelsPage() {
  useDocumentTitle('Models & limits')
  const me = useMe()
  const admin = isOrgAdmin(me.data)
  const table = useAuthMethods({ enabled: admin })
  const status = useQuery({
    queryKey: INFERENCE_STATUS_KEY,
    queryFn: () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data),
    refetchInterval: 30_000,
    enabled: admin,
  })
  const scoped = admin && serverHasOrgConnections(status.data, table.data)
  const [adding, setAdding] = useState(false)
  const orgName = me.data?.org_display_name ?? 'Your organisation'

  return (
    <PageShell
      title="Models & limits"
      subtitle={
        scoped
          ? `${orgName}: whether the AI your team uses is answering, and the connections it may use — its own first, then those the server granted it. Open one to choose its models and their limits.`
          : `${orgName}: whether the AI your team uses is answering right now.`
      }
      actions={
        scoped && (
          <Button variant="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>
            Add connection
          </Button>
        )
      }
    >
      <ModelStatusCard canManage={me.data?.is_super_admin === true} me={me.data} scoped={scoped} />
      {admin && me.data?.org_id && <ModelBudgetMeters orgId={me.data.org_id} />}
      {adding && <NodeDialog forOrganisation onClose={() => setAdding(false)} />}
    </PageShell>
  )
}
