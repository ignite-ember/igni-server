/** Agent limits: what one answer may spend in this organisation, within the server's maximum. */

import { useQuery } from '@tanstack/react-query'

import client from '../api/client'
import { RunQuotaSection } from '../components/limits/RunQuotaSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { UserMe } from '../types'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'

export function RunLimitsPage() {
  useDocumentTitle('Agent limits')
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const orgId = me.data?.org_id ?? ''
  const forbidden = me.data && (me.data.role !== 'admin' || !orgId)

  return (
    <PageShell
      title="Agent limits"
      subtitle="A turn is everything the assistant does to answer one message. These limits stop runaway work; the server's limits are the maximum."
      narrow
    >
      {forbidden ? (
        <PageEmpty title="Organisation admins only" hint="An organisation's agent limits are set by its admins." />
      ) : (
        orgId && <RunQuotaSection orgId={orgId} name={me.data?.org_display_name ?? 'Your organisation'} />
      )}
    </PageShell>
  )
}
