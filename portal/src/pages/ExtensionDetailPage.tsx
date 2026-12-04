import { useQuery } from '@tanstack/react-query'
import { Navigate, useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { HeldUpdatePanel } from '../components/HeldUpdatePanel'
import { TheExtension } from '../components/extensions/ExtensionContents'
import { LicenceChip } from '../components/extensions/LicenceChip'
import { CLIENT_STATE, licenceMeta, moduleOf } from '../components/extensions/modules'
import { extensionName, isNew } from '../components/extensions/orgExtensions'
import { ServiceEnabledInSection } from '../components/extensions/ServiceEnabledInSection'
import { ThumbprintSection } from '../components/extensions/ThumbprintSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useExtensionsViewer } from '../hooks/useExtensionsViewer'
import { useOrgExtensionDecision } from '../hooks/useOrgExtensionDecision'
import { useServiceDecision } from '../hooks/useServiceDecision'
import { clientPath } from '../lib/registeredClients'
import type { LicenceOverview, OrganisationExtension, RegisteredClientDetail } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { formatExact, formatRelative } from '../ui/dates'
import { DetailSection } from '../ui/DetailSection'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { StatusChip } from '../ui/StatusChip'

const LIST = { label: 'Extensions', to: '/extensions' }

/** Where the extension stands in the organisation picked in the switcher. */
function InThisOrganisation({ entry, orgName, offered }: { entry: OrganisationExtension | undefined; orgName: string; offered: boolean }) {
  return (
    <DetailSection title={`In ${orgName}`}>
      {entry ? (
        <>
          <p className="help-line" data-testid="org-extensions-scope">
            You are deciding for <strong>{orgName}</strong>. Pick another organisation in the menu at the top left.
          </p>
          <dl className="facts">
            <dt>Here</dt>
            <dd>
              {entry.approved ? 'Enabled' : 'Not enabled'}
              {entry.decided_at && (
                <span className="muted" title={formatExact(entry.decided_at)}>
                  {' '}
                  · {entry.approved ? 'enabled' : 'disabled'} {formatRelative(entry.decided_at)}
                </span>
              )}
            </dd>
            {entry.extension && (
              <>
                <dt>Version</dt>
                <dd>{entry.extension.version}</dd>
              </>
            )}
            <dt>Its pages</dt>
            <dd>
              <a className="text-link" href={entry.service_url} target="_blank" rel="noopener noreferrer">
                {entry.service_url}
              </a>
            </dd>
          </dl>
          <p className="help-line">
            Enabled here, it still reaches nobody until you switch it on for a group, on the group’s Extensions tab, or for an
            app.
          </p>
        </>
      ) : (
        <p className="help-line">
          {offered
            ? `It is not offered to ${orgName}.`
            : `No organisation is offered it until it is approved for the server, so there is nothing to enable in ${orgName} yet.`}
        </p>
      )}
    </DetailSection>
  )
}

/**
 * One extension, at `/extensions/:clientId`.
 *
 * For an organisation's admin: whether the organisation picked in the
 * switcher has it enabled, with Enable or Disable. A super admin also gets
 * the server's registration — the thumbprint that says it is the service
 * they started, its licence, the organisations that enabled it, the whole
 * of what its extension would put on people's machines — and the server's
 * decisions on it, set apart and labelled as reaching every organisation.
 * A platform client opened here is sent on to its Platform page.
 */
export function ExtensionDetailPage() {
  const { clientId = '' } = useParams<{ clientId: string }>()
  const navigate = useNavigate()
  const viewer = useExtensionsViewer()
  const { orgId, orgName, isSuperAdmin, decidesHere, listing, listingAbsent } = viewer
  const org = useOrgExtensionDecision(orgId, orgName)
  const server = useServiceDecision({ onRemoved: () => navigate(LIST.to) })
  const detail = useQuery({
    queryKey: ['registered-client', clientId],
    queryFn: () => {
      // Written out whole, so the route check can match it.
      const id = encodeURIComponent(clientId)
      return client.get<RegisteredClientDetail>(`/portal/clients/${id}`).then((r) => r.data)
    },
    enabled: isSuperAdmin && clientId !== '',
  })
  const licence = useQuery({
    queryKey: ['licence'],
    queryFn: () => client.get<LicenceOverview>('/portal/licence').then((r) => r.data),
    enabled: isSuperAdmin,
  })
  const entry = listing.data?.extensions.find((e) => e.client_id === clientId)
  const name = entry ? extensionName(entry) : (detail.data?.name ?? 'Extension')
  useDocumentTitle(name)
  const crumbs = [LIST, { label: name }]

  if (viewer.shutOut) {
    return (
      <PageShell title="Extension" crumbs={crumbs}>
        <PageEmpty icon="lock" title="Admins only" hint="An organisation admin decides which extensions act here." />
      </PageShell>
    )
  }

  const registration = detail.data
  const missingOnServer = detail.isError && (detail.error as { response?: { status?: number } }).response?.status === 404
  const missingHere = !isSuperAdmin && listing.isSuccess && !entry
  if (missingOnServer || missingHere) {
    return (
      <PageShell title="No such extension" crumbs={crumbs} onEscape={() => navigate(LIST.to)}>
        <PageEmpty
          icon="puzzle"
          title="No such extension"
          hint={
            isSuperAdmin
              ? 'It may have been removed. An extension that is still running registers again when it next starts.'
              : `This server does not offer it to ${orgName}. It may have been revoked for the server.`
          }
        />
      </PageShell>
    )
  }
  if (detail.isError) {
    return (
      <PageShell title="Extension" crumbs={crumbs} onEscape={() => navigate(LIST.to)}>
        <Banner title="Could not load this extension">{refusalOf(detail.error)}</Banner>
      </PageShell>
    )
  }

  const loading = isSuperAdmin ? !registration : !listing.isSuccess && !listing.isError
  if (loading || viewer.me.isPending) return <PageLoading label="Loading the extension…" />
  if (registration && registration.kind !== 'service') return <Navigate to={clientPath(registration)} replace />

  const mod = registration ? moduleOf(registration) : null
  const status = mod ? licence.data?.modules.find((m) => m.module === mod) : undefined
  const state = registration ? CLIENT_STATE[registration.state] : null

  return (
    <PageShell
      title={name}
      crumbs={crumbs}
      onEscape={() => navigate(LIST.to)}
      below={
        <div className="chip-row">
          {entry &&
            (entry.approved ? (
              <StatusChip status="ok">Enabled here</StatusChip>
            ) : (
              <StatusChip status="off">Not enabled here</StatusChip>
            ))}
          {entry && isNew(entry) && <Chip>New</Chip>}
          {state && <StatusChip status={state.status}>{`${state.word} for the server`}</StatusChip>}
          {status && <LicenceChip status={status} />}
          {registration?.held_version && <Chip tone="attention">Update asks for more: {registration.held_version}</Chip>}
        </div>
      }
      actions={
        entry && decidesHere ? (
          entry.approved ? (
            <Button variant="secondary" disabled={org.decide.isPending} onClick={() => org.request(entry, 'revoke')}>
              Disable
            </Button>
          ) : (
            <Button variant="primary" disabled={org.decide.isPending} onClick={() => org.request(entry, 'approve')}>
              Enable
            </Button>
          )
        ) : undefined
      }
    >
      {org.decide.isError && <Banner title="Not changed">{refusalOf(org.decide.error)}</Banner>}
      {server.decide.isError && <Banner title="Not changed">{refusalOf(server.decide.error)}</Banner>}
      {listingAbsent && (
        <Banner title="Approved for the whole server">
          This server approves extensions for every organisation at once, so there is nothing to decide for {orgName}.
        </Banner>
      )}
      {listing.isError && !listingAbsent && <Banner title="Could not load the extensions">{refusalOf(listing.error)}</Banner>}

      {decidesHere && !listingAbsent && <InThisOrganisation entry={entry} orgName={orgName} offered={registration?.state !== 'pending' && registration?.state !== 'revoked'} />}

      {registration && (
        <>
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
        </>
      )}

      {org.dialog}
      {server.dialog}
    </PageShell>
  )
}
