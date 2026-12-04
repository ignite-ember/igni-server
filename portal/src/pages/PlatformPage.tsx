/**
 * Platform: the cloud's own components — Fleet's gateway and its node
 * agents. Like an extension each registers on start with nothing but its
 * public key and waits for a super admin, who compares the thumbprint
 * with the component's own log before approving. Unlike an extension it
 * serves every organisation and is never offered to one, so it is not
 * listed under Extensions.
 */

import { useQuery } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { moduleOf } from '../components/extensions/modules'
import { RegistrationCard } from '../components/extensions/RegistrationCard'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useServiceDecision } from '../hooks/useServiceDecision'
import { inDecisionOrder } from '../lib/registeredClients'
import type { LicenceOverview, RegisteredClient, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { CardGrid } from '../ui/CardGrid'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import '../components/extensions/extensions.css'

const SUBTITLE =
  "The cloud's own components — its gateway and node agents. They serve every organisation and are never offered to one. Approve only the ones you started yourself."

export function PlatformPage() {
  useDocumentTitle('Platform')
  const { decide, request, dialog } = useServiceDecision()
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const allowed = me.data?.is_super_admin === true
  const clients = useQuery({
    queryKey: ['registered-clients'],
    queryFn: () => client.get<RegisteredClient[]>('/portal/clients').then((r) => r.data),
    enabled: allowed,
  })
  const licence = useQuery({
    queryKey: ['licence'],
    queryFn: () => client.get<LicenceOverview>('/portal/licence').then((r) => r.data),
    enabled: allowed,
  })

  if (me.data && !allowed) {
    return (
      <PageShell title="Platform" serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="This page is for the people who run this igni server." />
      </PageShell>
    )
  }

  const components = inDecisionOrder((clients.data ?? []).filter((c) => c.kind === 'platform'))
  const statuses = new Map((licence.data?.modules ?? []).map((m) => [m.module, m]))
  const waiting = components.filter((c) => c.state === 'pending').length

  return (
    <PageShell title="Platform" serverScope subtitle={SUBTITLE}>
      {decide.isError && <Banner title="Not changed">{refusalOf(decide.error)}</Banner>}
      {waiting > 0 && (
        <Banner tone="live" title={waiting === 1 ? '1 component is waiting for approval' : `${waiting} components are waiting for approval`}>
          Check each thumbprint against the component&apos;s own log. If it does not match, remove it.
        </Banner>
      )}
      {clients.isError && <Banner title="Could not load the platform's components">{refusalOf(clients.error)}</Banner>}
      {clients.isSuccess && components.length === 0 ? (
        <PageEmpty
          icon="stack"
          title="No platform components yet"
          hint="Start Fleet's gateway with this server's address and it waits here for your approval, and so does each node agent it brings up. Anyone who can reach this server can ask to connect; nothing works until you approve it."
        />
      ) : (
        components.length > 0 && (
          <CardGrid label="Platform components">
            {components.map((registration) => {
              const mod = moduleOf(registration)
              return (
                <RegistrationCard
                  key={registration.client_id}
                  registration={registration}
                  licence={mod ? statuses.get(mod) : undefined}
                  busy={decide.isPending}
                  onApprove={() => request(registration, 'approve')}
                  onRevoke={() => request(registration, 'revoke')}
                  onRemove={() => request(registration, 'remove')}
                />
              )
            })}
          </CardGrid>
        )
      )}
      {dialog}
    </PageShell>
  )
}
