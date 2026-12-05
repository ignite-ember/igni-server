import { useQuery } from '@tanstack/react-query'

import client from '../../api/client'
import { useMe } from '../../hooks/useMe'
import type { ModelBudgets } from '../../types'
import { useOverviewOrgs } from '../inference/useOverviewOrgs'
import { useViewedOrg } from '../inference/useViewedOrg'

/** One organisation's budgets, shared by its model pages, its models' cards and its Models page. */
export function budgetsKey(orgId: string | null | undefined) {
  return ['model-budgets', orgId ?? null]
}

/** The organisation's budgets with this period's use, for its admins and super admins; asked only when *enabled*. */
export function useModelBudgets(orgId: string | null | undefined, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: budgetsKey(orgId),
    queryFn: () => client.get<ModelBudgets>(`/portal/orgs/${orgId}/model-budgets`).then((r) => r.data),
    enabled: enabled && !!orgId,
    refetchInterval: 60_000,
    retry: false,
  })
}

/**
 * The organisation whose budgets a connection's pages show: the one a super
 * admin is working in (`?org=`), else the viewer's own. Its admins and
 * super admins may see and set them; nobody else is asked.
 */
export function useBudgetOrg() {
  const me = useMe()
  const org = useViewedOrg()
  const orgs = useOverviewOrgs(org.orgId)
  const orgId = org.orgId ?? me.data?.org_id ?? null
  const name = org.orgId
    ? (orgs.data?.find((o) => o.org_id === org.orgId)?.name ?? null)
    : (me.data?.org_display_name ?? me.data?.organizations?.find((o) => o.id === me.data?.org_id)?.display_name ?? null)
  return {
    orgId,
    /** The organisation's name; null while it is not known. */
    name,
    mayManage: org.ready && (me.data?.is_super_admin === true || me.data?.role === 'admin'),
  }
}
