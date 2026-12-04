import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../api/client'
import { useOrg } from '../auth/useOrg'
import type { OrganisationExtensionList } from '../types'
import { useMe } from './useMe'

/**
 * Who is looking at the organisation's Extensions, and its offer: the
 * organisation picked in the switcher and whether they decide for it —
 * its admin, or a super admin acting in it. Only that organisation's
 * listing is asked for, for a super admin too: the server's
 * registrations are on Server › All extensions.
 */
export function useExtensionsViewer() {
  const me = useMe()
  const { activeOrg } = useOrg()
  const orgId = activeOrg?.id ?? me.data?.org_id ?? ''
  const orgName = activeOrg?.display_name || me.data?.org_display_name || 'this organisation'
  const role = activeOrg ? activeOrg.role : me.data?.role
  const decidesHere = orgId !== '' && (role === 'admin' || me.data?.is_super_admin === true)
  const listing = useQuery({
    queryKey: ['org-extensions', orgId],
    queryFn: () => client.get<OrganisationExtensionList>(`/portal/orgs/${orgId}/extensions`).then((r) => r.data),
    enabled: decidesHere,
    retry: (count, err) => !(isAxiosError(err) && err.response?.status === 404) && count < 2,
  })
  /** An older server without per-organisation decisions answers 404. */
  const listingAbsent = listing.isError && isAxiosError(listing.error) && listing.error.response?.status === 404
  return {
    me,
    orgId,
    orgName,
    decidesHere,
    /** Signed in and not deciding for this organisation. */
    shutOut: me.data !== undefined && !decidesHere,
    listing,
    listingAbsent,
  }
}
