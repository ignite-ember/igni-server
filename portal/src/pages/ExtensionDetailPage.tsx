import { useNavigate, useParams } from 'react-router-dom'

import { refusalOf } from '../api/refusal'
import { extensionName, isNew, reachOf } from '../components/extensions/orgExtensions'
import { ServiceFunctions } from '../components/extensions/ServiceFunctions'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useExtensionsViewer } from '../hooks/useExtensionsViewer'
import { useOrgExtensionDecision } from '../hooks/useOrgExtensionDecision'
import type { OrganisationExtension } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { formatExact, formatRelative } from '../ui/dates'
import { DetailSection } from '../ui/DetailSection'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { StatusChip } from '../ui/StatusChip'

const LIST = { label: 'Extensions', to: '/extensions' }

/** Where the extension stands in the organisation picked in the switcher. */
function InThisOrganisation({ entry, orgName }: { entry: OrganisationExtension; orgName: string }) {
  return (
    <DetailSection title={`In ${orgName}`}>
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
      </dl>
      <p className="help-line">
        Enabled here, it still reaches nobody until you switch it on for a group, on the group’s Extensions tab, or for an app.
      </p>
    </DetailSection>
  )
}

/** What enabling it lets its service do in this organisation: the same list its Enable asks about. */
function WhatItReaches({ entry, orgName }: { entry: OrganisationExtension; orgName: string }) {
  return (
    <DetailSection title="What enabling it allows" description={`Once enabled, ${entry.name} can:`}>
      <ul aria-label={`What ${entry.name} can do in ${orgName}`}>
        {reachOf(entry, orgName).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </DetailSection>
  )
}

/**
 * One offered extension, at `/extensions/:clientId`: strictly the
 * organisation picked in the switcher, for its admin and for a super
 * admin acting in it alike — whether it is enabled here, with Enable or
 * Disable, what it is and what enabling it allows. The registration, its
 * thumbprint, the organisations that enabled it and the server's
 * decisions are on Server › All extensions (`ServerExtensionPage`).
 */
export function ExtensionDetailPage() {
  const { clientId = '' } = useParams<{ clientId: string }>()
  const navigate = useNavigate()
  const viewer = useExtensionsViewer()
  const { orgId, orgName, listing, listingAbsent } = viewer
  const org = useOrgExtensionDecision(orgId, orgName)
  const entry = listing.data?.extensions.find((e) => e.client_id === clientId)
  const name = entry ? extensionName(entry) : 'Extension'
  useDocumentTitle(name)
  const crumbs = [LIST, { label: name }]

  if (viewer.shutOut) {
    return (
      <PageShell title="Extension" crumbs={crumbs}>
        <PageEmpty icon="lock" title="Admins only" hint="An organisation admin decides which extensions act here." />
      </PageShell>
    )
  }
  if (listingAbsent) {
    return (
      <PageShell title="Extension" crumbs={crumbs} onEscape={() => navigate(LIST.to)}>
        <Banner title="Approved for the whole server">
          This server approves extensions for every organisation at once, so there is nothing to decide for {orgName}.
        </Banner>
      </PageShell>
    )
  }
  if (listing.isError) {
    return (
      <PageShell title="Extension" crumbs={crumbs} onEscape={() => navigate(LIST.to)}>
        <Banner title="Could not load the extensions">{refusalOf(listing.error)}</Banner>
      </PageShell>
    )
  }
  if (!listing.isSuccess) return <PageLoading label="Loading the extension…" />
  if (!entry) {
    return (
      <PageShell title="No such extension" crumbs={crumbs} onEscape={() => navigate(LIST.to)}>
        <PageEmpty
          icon="puzzle"
          title="No such extension"
          hint={`This server does not offer it to ${orgName}, or no longer does.`}
        />
      </PageShell>
    )
  }

  return (
    <PageShell
      title={name}
      subtitle={entry.extension?.description || `From ${entry.name}.`}
      crumbs={crumbs}
      onEscape={() => navigate(LIST.to)}
      below={
        <div className="chip-row">
          {entry.approved ? (
            <StatusChip status="ok">Enabled here</StatusChip>
          ) : (
            <StatusChip status="off">Not enabled here</StatusChip>
          )}
          {isNew(entry) && <Chip>New</Chip>}
        </div>
      }
      actions={
        entry.approved ? (
          <Button variant="secondary" disabled={org.decide.isPending} onClick={() => org.request(entry, 'revoke')}>
            Disable
          </Button>
        ) : (
          <Button variant="primary" disabled={org.decide.isPending} onClick={() => org.request(entry, 'approve')}>
            Enable
          </Button>
        )
      }
    >
      {org.decide.isError && <Banner title="Not changed">{refusalOf(org.decide.error)}</Banner>}
      <InThisOrganisation entry={entry} orgName={orgName} />
      <WhatItReaches entry={entry} orgName={orgName} />
      {entry.service_grants.includes('functions') && orgId && (
        <ServiceFunctions orgId={orgId} clientId={entry.client_id} service={entry.name} />
      )}
      {org.dialog}
    </PageShell>
  )
}
