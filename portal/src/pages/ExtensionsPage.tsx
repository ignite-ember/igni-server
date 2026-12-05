/**
 * Extensions, in the organisation's part of the menu: strictly the
 * organisation picked in the switcher, for everyone who opens it — its
 * admin, or a super admin acting in it.
 *
 * Every extension this server offers, and whether this organisation lets
 * each one act here. Every organisation is offered every extension the
 * server approves; one never decided on is New. Enabling lets its service
 * get tokens for the organisation, read its directory and notify its
 * people, and lets groups switch it on; disabling stops all of that at
 * once. An older server without the endpoint answers 404, and the page
 * says so calmly.
 *
 * Nothing here is about the server or about other organisations — no
 * registrations, licences, counts of organisations or server-wide
 * decisions. Those are on Server › All extensions (`ServerExtensionsPage`).
 */

import { Link } from 'react-router-dom'

import { refusalOf } from '../api/refusal'
import { ExtensionCard } from '../components/extensions/ExtensionCard'
import { isNew } from '../components/extensions/orgExtensions'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useExtensionsViewer } from '../hooks/useExtensionsViewer'
import { useOrgExtensionDecision } from '../hooks/useOrgExtensionDecision'
import { Banner } from '../ui/Banner'
import { CardGrid } from '../ui/CardGrid'
import { HeaderTabs } from '../ui/HeaderTabs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { useTabParam } from '../ui/useTabParam'

const TABS = ['all', 'enabled', 'not-enabled'] as const
type Tab = (typeof TABS)[number]

export function ExtensionsPage() {
  useDocumentTitle('Extensions')
  const viewer = useExtensionsViewer()
  const { orgId, orgName, listing, listingAbsent } = viewer
  const [tab, setTab] = useTabParam<Tab>(TABS, 'all')
  const org = useOrgExtensionDecision(orgId, orgName)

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

  return (
    <PageShell
      title="Extensions"
      subtitle={`For ${orgName}: every extension this server offers. Each acts in ${orgName} only once you enable it here.`}
      tabs={
        listing.isSuccess && offered.length > 0 ? (
          <HeaderTabs<Tab>
            label="Which extensions"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'all', label: 'All', count: offered.length },
              { value: 'enabled', label: 'Enabled', count: enabledCount },
              { value: 'not-enabled', label: 'Not enabled', count: offered.length - enabledCount },
            ]}
          />
        ) : undefined
      }
    >
      <p className="help-line" data-testid="org-extensions-scope">
        You are deciding for <strong>{orgName}</strong>. Pick another organisation in the menu at the top left.
      </p>
      {org.decide.isError && <Banner title="Not changed">{refusalOf(org.decide.error)}</Banner>}
      {listingAbsent && (
        <Banner title="Approved for the whole server">
          This server approves extensions for every organisation at once, so there is nothing to decide here. Upgrade it to
          approve each one for {orgName} yourself.
        </Banner>
      )}
      {listing.isError && !listingAbsent && <Banner title="Could not load the extensions">{refusalOf(listing.error)}</Banner>}
      {listing.isPending && <PageLoading />}
      {listing.isSuccess && offered.length === 0 && (
        <PageEmpty
          icon="puzzle"
          title="No extensions on this server yet"
          hint="An extension appears here once a super admin approves it for the server."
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
            {shown.map((extension) => (
              <ExtensionCard
                key={extension.client_id}
                extension={extension}
                busy={org.decide.isPending}
                onDecide={(decision) => org.request(extension, decision)}
              />
            ))}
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

      {org.dialog}
    </PageShell>
  )
}
