import { useQuery } from '@tanstack/react-query'
import { Navigate, useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { HeldUpdatePanel } from '../components/HeldUpdatePanel'
import { TheExtension } from '../components/extensions/ExtensionContents'
import { LicenceChip } from '../components/extensions/LicenceChip'
import { CLIENT_STATE, licenceMeta, moduleOf } from '../components/extensions/modules'
import { ServiceEnabledInSection } from '../components/extensions/ServiceEnabledInSection'
import { ThumbprintSection } from '../components/extensions/ThumbprintSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import { useServiceDecision } from '../hooks/useServiceDecision'
import { clientPath } from '../lib/registeredClients'
import type { LicenceOverview, RegisteredClientDetail } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { DetailSection } from '../ui/DetailSection'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { StatusChip } from '../ui/StatusChip'

const LIST = { label: 'All extensions', to: '/services' }

/**
 * One registered extension, at `/services/:clientId`, a super admin's:
 * the thumbprint that says it is the service they started, its licence,
 * the organisations that enabled it, the whole of what its extension
 * would put on people's machines, a held update, and the server's
 * decisions on it — approve, revoke or remove, for every organisation.
 * An organisation's own Enable or Disable is on its Extensions page. A
 * platform client opened here is sent on to its Platform page.
 */
export function ServerExtensionPage() {
  const { clientId = '' } = useParams<{ clientId: string }>()
  const navigate = useNavigate()
  const me = useMe()
  const allowed = me.data?.is_super_admin === true
  const server = useServiceDecision({ onRemoved: () => navigate(LIST.to) })
  const detail = useQuery({
    queryKey: ['registered-client', clientId],
    queryFn: () => {
      // Written out whole, so the route check can match it.
      const id = encodeURIComponent(clientId)
      return client.get<RegisteredClientDetail>(`/portal/clients/${id}`).then((r) => r.data)
    },
    enabled: allowed && clientId !== '',
  })
  const licence = useQuery({
    queryKey: ['licence'],
    queryFn: () => client.get<LicenceOverview>('/portal/licence').then((r) => r.data),
    enabled: allowed,
  })
  const name = detail.data?.name ?? 'Extension'
  useDocumentTitle(name)
  const crumbs = [LIST, { label: name }]

  if (me.data && !allowed) {
    return (
      <PageShell title="Extension" crumbs={crumbs} serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="This page is for the people who run this igni server." />
      </PageShell>
    )
  }
  if (detail.isError) {
    const missing = (detail.error as { response?: { status?: number } }).response?.status === 404
    return (
      <PageShell title={missing ? 'No such extension' : 'Extension'} crumbs={crumbs} serverScope onEscape={() => navigate(LIST.to)}>
        {missing ? (
          <PageEmpty
            icon="puzzle"
            title="No such extension"
            hint="It may have been removed. An extension that is still running registers again when it next starts."
          />
        ) : (
          <Banner title="Could not load this extension">{refusalOf(detail.error)}</Banner>
        )}
      </PageShell>
    )
  }
  if (!detail.data) return <PageLoading label="Loading the extension…" />

  const registration = detail.data
  if (registration.kind !== 'service') return <Navigate to={clientPath(registration)} replace />
  const mod = moduleOf(registration)
  const status = mod ? licence.data?.modules.find((m) => m.module === mod) : undefined
  const state = CLIENT_STATE[registration.state]

  return (
    <PageShell
      title={name}
      crumbs={crumbs}
      serverScope
      onEscape={() => navigate(LIST.to)}
      below={
        <div className="chip-row">
          <StatusChip status={state.status}>{`${state.word} for the server`}</StatusChip>
          {status && <LicenceChip status={status} />}
          {registration.held_version && <Chip tone="attention">Update asks for more: {registration.held_version}</Chip>}
        </div>
      }
    >
      {server.decide.isError && <Banner title="Not changed">{refusalOf(server.decide.error)}</Banner>}
      <DetailSection
        title="Every organisation"
        className={registration.state === 'pending' ? 'services-card-pending' : undefined}
        description={
          registration.state === 'pending'
            ? 'It registered with this server and waits for your approval. Approving offers it to every organisation; each one’s admins then enable it for themselves.'
            : registration.state === 'approved'
              ? 'Approved for this server, so every organisation is offered it. Revoking it stops it in every organisation at once.'
              : 'Revoked for this server: no organisation is offered it. Approve it again to offer it to every organisation, or remove it.'
        }
        actions={
          <span className="chip-row">
            {registration.state !== 'approved' && (
              <Button
                size="sm"
                variant={registration.state === 'pending' ? 'primary' : 'secondary'}
                icon={<Icon name="check" />}
                onClick={() => server.request(registration, 'approve')}
                disabled={server.decide.isPending}
                aria-label={`Approve ${registration.name} for every organisation`}
              >
                Approve for every organisation
              </Button>
            )}
            {registration.state === 'approved' && (
              <Button
                size="sm"
                variant="danger"
                onClick={() => server.request(registration, 'revoke')}
                disabled={server.decide.isPending}
                aria-label={`Revoke ${registration.name} for every organisation`}
              >
                Revoke for every organisation
              </Button>
            )}
            {registration.state !== 'approved' && (
              <Button
                size="sm"
                variant="danger"
                onClick={() => server.request(registration, 'remove')}
                disabled={server.decide.isPending}
                aria-label={`Remove ${registration.name} from the server`}
              >
                Remove from the server
              </Button>
            )}
          </span>
        }
      >
        {status && licenceMeta(status).length > 0 && <p className="help-line">Licence: {licenceMeta(status).join(' · ')}</p>}
      </DetailSection>
      <ThumbprintSection registration={registration} />
      {registration.held_update && <HeldUpdatePanel held={registration.held_update} />}
      <div id="enabled-in">
        <ServiceEnabledInSection registration={registration} />
      </div>
      {registration.extension_detail ? (
        <TheExtension extension={registration.extension_detail} />
      ) : (
        <PageEmpty
          icon="box"
          title="Has not uploaded its extension yet"
          hint="An extension uploads what it ships when it starts, and everything in it is shown here. Nothing reaches people's machines until it is approved."
        />
      )}

      {server.dialog}
    </PageShell>
  )
}
