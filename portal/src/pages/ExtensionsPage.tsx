/**
 * Extensions, in the organisation's part of the menu.
 *
 * For an organisation's admin: every extension this server offers, and
 * whether the organisation picked in the switcher lets each one act there.
 * Every organisation is offered every extension the server approves; one
 * never decided on is New. Enabling lets its service get tokens for the
 * organisation, read its directory and notify its people, and lets groups
 * switch it on; disabling stops all of that at once. An older server
 * without the endpoint answers 404, and the page says so calmly.
 *
 * A super admin sees the same page and the server's side of it: what
 * registered and waits for approval (with the thumbprint to compare),
 * each extension's licence and how many organisations enabled it,
 * revoking one for every organisation, the paid extensions the licence
 * knows about that have not connected, and the licence itself. The
 * server's decisions are set apart from the organisation's and say they
 * reach every organisation. Fleet's gateway and node agents are not
 * extensions: they are on the Platform page.
 */

import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { AvailableCard } from '../components/extensions/AvailableCard'
import { ExtensionCard } from '../components/extensions/ExtensionCard'
import { ExtensionPriority } from '../components/extensions/ExtensionPriority'
import { moduleOf, PLATFORM_MODULES } from '../components/extensions/modules'
import { isNew } from '../components/extensions/orgExtensions'
import { ApprovedOnServer, RevokedOnServer, WaitingForApproval } from '../components/extensions/ServerRegistrations'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useExtensionsViewer } from '../hooks/useExtensionsViewer'
import { useOrgExtensionDecision } from '../hooks/useOrgExtensionDecision'
import { useServiceDecision } from '../hooks/useServiceDecision'
import { inDecisionOrder } from '../lib/registeredClients'
import type { LicenceOverview } from '../types'
import { Banner } from '../ui/Banner'
import { CardGrid } from '../ui/CardGrid'
import { HeaderTabs } from '../ui/HeaderTabs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { useTabParam } from '../ui/useTabParam'
import { LicenceTab } from './LicencePage'

const ORG_TABS = ['all', 'enabled', 'not-enabled'] as const
const SERVER_TABS = [...ORG_TABS, 'available', 'licence'] as const
type Tab = (typeof SERVER_TABS)[number]

export function ExtensionsPage() {
  useDocumentTitle('Extensions')
  const viewer = useExtensionsViewer()
  const { orgId, orgName, isSuperAdmin, decidesHere, listing, listingAbsent, clients, services } = viewer
  const [tab, setTab] = useTabParam<Tab>(isSuperAdmin ? SERVER_TABS : ORG_TABS, 'all')
  const org = useOrgExtensionDecision(orgId, orgName)
  const server = useServiceDecision()
  const licence = useQuery({
    queryKey: ['licence'],
    queryFn: () => client.get<LicenceOverview>('/portal/licence').then((r) => r.data),
    enabled: isSuperAdmin,
  })

  if (viewer.shutOut) {
    return (
      <PageShell title="Extensions">
        <PageEmpty icon="lock" title="Admins only" hint="An organisation admin decides which extensions act here." />
      </PageShell>
    )
  }

  const offered = listing.data?.extensions ?? []
  const enabledCount = offered.filter((e) => e.approved).length
  const shown = offered.filter((e) => (tab === 'all' ? true : tab === 'enabled' ? e.approved : !e.approved))
  const fresh = offered.filter(isNew)
  const orgTab = tab === 'all' || tab === 'enabled' || tab === 'not-enabled'

  const registrations = inDecisionOrder(services)
  const byId = new Map(registrations.map((r) => [r.client_id, r]))
  const statuses = new Map((licence.data?.modules ?? []).map((m) => [m.module, m]))
  const licenceOf = (clientId: string) => {
    const registration = byId.get(clientId)
    const mod = registration ? moduleOf(registration) : null
    return mod ? statuses.get(mod) : undefined
  }
  const installedModules = new Set(registrations.map(moduleOf).filter((m) => m !== null))
  const available = (licence.data?.modules ?? []).filter((m) => !installedModules.has(m.module) && !PLATFORM_MODULES.has(m.module))
  const pending = registrations.filter((r) => r.state === 'pending')
  const held = registrations.filter((r) => r.held_version).length
  const serverCards = { statuses, busy: server.decide.isPending, onDecide: server.request }

  const orgTabs = decidesHere && listing.isSuccess && offered.length > 0
  const tabs = [
    ...(orgTabs
      ? [
          { value: 'all' as const, label: 'All', count: offered.length },
          { value: 'enabled' as const, label: 'Enabled', count: enabledCount },
          { value: 'not-enabled' as const, label: 'Not enabled', count: offered.length - enabledCount },
        ]
      : isSuperAdmin
        ? [{ value: 'all' as const, label: 'All' }]
        : []),
    ...(isSuperAdmin
      ? [
          { value: 'available' as const, label: 'Available', count: licence.isSuccess && clients.isSuccess ? available.length : undefined },
          { value: 'licence' as const, label: 'Licence' },
        ]
      : []),
  ]

  return (
    <PageShell
      title="Extensions"
      subtitle={
        tab === 'licence'
          ? 'Your licence turns on paid extensions for every organisation. igni is made by Ignite Ember; they send you the licence file.'
          : decidesHere
            ? `For ${orgName}: every extension this server offers. Each acts in ${orgName} only once you enable it here.`
            : 'Extensions such as CodeIndex and Artifacts connect to this server when they start. Approve only the ones you started yourself.'
      }
      tabs={tabs.length > 0 ? <HeaderTabs<Tab> label="Which extensions" value={tab} onChange={setTab} tabs={tabs} /> : undefined}
    >
      {orgTab && decidesHere && (
        <p className="help-line" data-testid="org-extensions-scope">
          You are deciding for <strong>{orgName}</strong>. Pick another organisation in the menu at the top left.
        </p>
      )}
      {org.decide.isError && <Banner title="Not changed">{refusalOf(org.decide.error)}</Banner>}
      {server.decide.isError && <Banner title="Not changed">{refusalOf(server.decide.error)}</Banner>}

      {isSuperAdmin && (
        <>
          {clients.isError && <Banner title="Could not load the server's extensions">{refusalOf(clients.error)}</Banner>}
          <WaitingForApproval registrations={pending} {...serverCards} />
          {held > 0 && (
            <Banner
              tone="live"
              title={held === 1 ? "1 extension's update asks for more than you approved" : `${held} extensions' updates ask for more than you approved`}
            >
              Machines keep receiving the approved version. Open it to see what the update adds, then approve or reject it.
            </Banner>
          )}
        </>
      )}

      {orgTab && (
        <>
          {listingAbsent && (
            <Banner title="Approved for the whole server">
              This server approves extensions for every organisation at once, so there is nothing to decide here. Upgrade it to
              approve each one for {orgName} yourself.
            </Banner>
          )}
          {listing.isError && !listingAbsent && <Banner title="Could not load the extensions">{refusalOf(listing.error)}</Banner>}
          {listing.isPending && decidesHere && <PageLoading />}
          {listing.isSuccess && offered.length === 0 && (
            <PageEmpty
              icon="puzzle"
              title="No extensions on this server yet"
              hint={
                isSuperAdmin
                  ? "Start an igni extension, for example CodeIndex, with this server's address and it waits here for your approval. Anyone who can reach this server can ask to connect; nothing works until you approve it."
                  : 'An extension appears here once a super admin approves it for the server.'
              }
            />
          )}
          {listing.isSuccess && offered.length > 0 && shown.length === 0 && (
            <PageEmpty
              icon="puzzle"
              title={tab === 'enabled' ? `Nothing is enabled in ${orgName}` : `Everything offered is enabled in ${orgName}`}
              hint={tab === 'enabled' ? 'Enable an extension under Not enabled.' : 'A new extension appears here when the server offers one.'}
            />
          )}
          {fresh.length > 0 && (
            <Banner tone="live" title={fresh.length === 1 ? '1 new extension is offered' : `${fresh.length} new extensions are offered`}>
              Read what each one would reach before you enable it. Nothing reaches {orgName} until you do.
            </Banner>
          )}
          {shown.length > 0 && (
            <>
              <CardGrid label="Extensions">
                {shown.map((extension) => {
                  const registration = isSuperAdmin ? byId.get(extension.client_id) : undefined
                  return (
                    <ExtensionCard
                      key={extension.client_id}
                      extension={extension}
                      busy={org.decide.isPending}
                      onDecide={(decision) => org.request(extension, decision)}
                      server={
                        registration?.state === 'approved'
                          ? {
                              registration,
                              licence: licenceOf(extension.client_id),
                              busy: server.decide.isPending,
                              onRevoke: () => server.request(registration, 'revoke'),
                            }
                          : undefined
                      }
                    />
                  )
                })}
              </CardGrid>
              <p className="help-line">
                Enabled here, an extension still reaches nobody until you switch it on for a group, on the group’s{' '}
                <Link className="text-link" to="/groups">
                  Extensions tab
                </Link>
                , or for an app.
              </p>
            </>
          )}
          {isSuperAdmin && !decidesHere && (
            <ApprovedOnServer registrations={registrations.filter((r) => r.state === 'approved')} {...serverCards} />
          )}
          {isSuperAdmin && tab === 'all' && (
            <>
              <RevokedOnServer registrations={registrations.filter((r) => r.state === 'revoked')} {...serverCards} />
              {clients.isSuccess && <ExtensionPriority />}
            </>
          )}
        </>
      )}

      {isSuperAdmin && tab === 'available' && (
        <>
          {licence.isError && <Banner title="Could not load the licence">{refusalOf(licence.error)}</Banner>}
          {licence.isSuccess && available.length === 0 ? (
            <PageEmpty icon="puzzle" title="Nothing more to add" hint="Every extension your licence knows about has connected." />
          ) : (
            available.length > 0 && (
              <CardGrid label="Available extensions">
                {available.map((m) => (
                  <AvailableCard key={m.module} status={m} />
                ))}
              </CardGrid>
            )
          )}
          {licence.isSuccess && (
            <p className="help-line">
              Start one with this server&apos;s address and it waits at the top of this page for your approval. A paid
              extension connects without a licence but stays off.{' '}
              <Link className="text-link" to="/extensions?tab=licence">
                Install a licence
              </Link>
            </p>
          )}
        </>
      )}

      {isSuperAdmin && tab === 'licence' && <LicenceTab />}

      {org.dialog}
      {server.dialog}
    </PageShell>
  )
}
