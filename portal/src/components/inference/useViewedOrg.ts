import { useSearchParams } from 'react-router-dom'

import { useMe } from '../../hooks/useMe'
import { INFERENCE_STATUS_KEY } from './fleet'

/**
 * The organisation a super admin is looking at another organisation's
 * connection for: `?org=` on a connection's pages. Everyone else acts in
 * their own organisation, and a page without `?org=` does too.
 *
 * `params` goes on every connection call (`?org_id=`), `link` keeps `?org=`
 * on every page link, and the query keys carry the organisation so two
 * organisations' caches never mix. Until it is known whether the viewer is a
 * super admin, `ready` is false and nothing should be asked.
 */
export function useViewedOrg() {
  const [search] = useSearchParams()
  const me = useMe()
  const asked = search.get('org')
  const orgId = asked && me.data?.is_super_admin === true ? asked : null
  return {
    orgId,
    ready: !asked || !me.isPending,
    params: orgId ? { org_id: orgId } : undefined,
    link: (path: string) => (orgId ? `${path}${path.includes('?') ? '&' : '?'}org=${encodeURIComponent(orgId)}` : path),
    statusKey: orgId ? [...INFERENCE_STATUS_KEY, orgId] : INFERENCE_STATUS_KEY,
  }
}
