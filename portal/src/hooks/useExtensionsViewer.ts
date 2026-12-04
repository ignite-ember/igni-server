import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../api/client'
import { useOrg } from '../auth/useOrg'
import type { OrganisationExtensionList, RegisteredClient } from '../types'
import { useMe } from './useMe'

/**
 * Who is looking at Extensions, and what they may see there: the
 * organisation picked in the switcher and whether they decide for it,
 * and whether they run the server. An organisation's admin, or a super
 * admin, enables extensions for the organisation; only a super admin
 * sees the server's registrations and decides for every organisation.
 */
export function useExtensionsViewer() {
  const me = useMe()
  const { activeOrg } = useOrg()
  const orgId = activeOrg?.id ?? me.data?.org_id ?? ''
  const orgName = activeOrg?.display_name || me.data?.org_display_name || 'this organisation'
  const role = activeOrg ? activeOrg.role : me.data?.role
  const isSuperAdmin = me.data?.is_super_admin === true
  const decidesHere = orgId !== '' && (role === 'admin' || isSuperAdmin)
  const listing = useQuery({
    queryKey: ['org-extensions', orgId],
    queryFn: () => client.get<OrganisationExtensionList>(`/portal/orgs/${orgId}/extensions`).then((r) => r.data),
    enabled: decidesHere,
    retry: (count, err) => !(isAxiosError(err) && err.response?.status === 404) && count < 2,
  })
  const clients = useQuery({
    queryKey: ['registered-clients'],
    queryFn: () => client.get<RegisteredClient[]>('/portal/clients').then((r) => r.data),
    enabled: isSuperAdmin,
  })
  /** An older server without per-organisation decisions answers 404. */
  const listingAbsent = listing.isError && isAxiosError(listing.error) && listing.error.response?.status === 404
  /** Only extensions: platform clients are on the Platform page, and an organisation's own apps on its Apps page. */
  const services = (clients.data ?? []).filter((c) => c.kind === 'service')
  return {
    me,
    orgId,
    orgName,
    isSuperAdmin,
    decidesHere,
    /** Signed in and allowed nowhere on the page. */
    shutOut: me.data !== undefined && !decidesHere && !isSuperAdmin,
    listing,
    listingAbsent,
    clients,
    services,
  }
}
