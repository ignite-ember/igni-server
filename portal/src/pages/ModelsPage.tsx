/**
 * Models & limits: whether the team's AI works, and this organisation's own
 * connections, kept in its own database. Its admins add, test, edit and
 * remove them here and set each one's models and limits; a super admin does
 * the same for any organisation from Server › All models & limits.
 */

import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { ModelBudgetMeters } from '../components/budgets/ModelBudgetMeters'
import { useAuthMethods } from '../components/inference/auth'
import { INFERENCE_STATUS_KEY, NEW_CONNECTION_PATH } from '../components/inference/fleet'
import { ModelStatusCard } from '../components/inference/ModelStatusCard'
import { isOrgAdmin, serverHasOrgConnections } from '../components/inference/scope'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { InferenceStatus } from '../types'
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
  const orgName = me.data?.org_display_name ?? 'Your organisation'

  return (
    <PageShell
      title="Models & limits"
      subtitle={
        scoped
          ? `${orgName}: whether the AI your team uses is answering, and this organisation's connections. Open one to choose its models and their limits.`
          : `${orgName}: whether the AI your team uses is answering right now.`
      }
      actions={
        scoped && (
          <Link className="button button--primary button--md" to={NEW_CONNECTION_PATH}>
            <Icon name="plus" />
            Add connection
          </Link>
        )
      }
    >
      <ModelStatusCard canManage={me.data?.is_super_admin === true} me={me.data} scoped={scoped} />
      {admin && me.data?.org_id && <ModelBudgetMeters orgId={me.data.org_id} nodes={status.data?.nodes ?? []} />}
    </PageShell>
  )
}
