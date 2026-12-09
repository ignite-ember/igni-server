/**
 * Adding a model connection, on its own page next to the connection's:
 * the provider first (kept in `?kind=`, so Back returns to the tiles),
 * then where it is and how igni signs in, tested against the provider, then
 * its models and its name. Once added it opens on the new connection's
 * Models tab. A super admin adds one to another organisation with `?org=`.
 */

import { useNavigate, useSearchParams } from 'react-router-dom'

import { methodsOf, useAuthMethods } from '../components/inference/auth'
import { NewConnectionForm } from '../components/inference/connect/NewConnectionForm'
import { ProviderTiles } from '../components/inference/connect/ProviderTiles'
import { type Provider, PROVIDERS, providerOf } from '../components/inference/connect/providers'
import { CONNECTIONS_BACK, SERVER_BACK } from '../components/inference/fleet'
import { isOrgAdmin } from '../components/inference/scope'
import { useOverviewOrgs } from '../components/inference/useOverviewOrgs'
import { useViewedOrg } from '../components/inference/useViewedOrg'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import { Banner } from '../ui/Banner'
import { DetailSection } from '../ui/DetailSection'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'

const PAGE = '/inference/nodes/new'

export function NewConnectionPage() {
  useDocumentTitle('Add connection')
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const me = useMe()
  const org = useViewedOrg()
  const orgs = useOverviewOrgs(org.orgId)
  const superAdmin = me.data?.is_super_admin === true
  const allowed = superAdmin || isOrgAdmin(me.data)
  const table = useAuthMethods({ enabled: allowed })
  const back = org.orgId ? SERVER_BACK : CONNECTIONS_BACK

  // Until the server's table loads only an own server can be offered; a provider it does not know is never offered.
  const offered = PROVIDERS.filter((p) => p.id === 'own' || table.data?.some((row) => row.kind === p.kind))
  const asked = providerOf(params.get('kind'))
  const provider = asked && offered.includes(asked) ? asked : undefined
  // An organisation's connection signs in with its own credentials; a super admin may also use the server's.
  const methods = provider ? methodsOf(table.data, provider.kind).filter((m) => superAdmin || !m.server_identity) : []
  const waiting = asked !== undefined && provider === undefined && table.isPending
  const hrefOf = (p: Provider) => org.link(`${PAGE}?kind=${p.id}`)
  const orgName = org.orgId ? (orgs.data?.find((o) => o.org_id === org.orgId)?.name ?? org.orgId) : me.data?.org_display_name

  return (
    <PageShell
      title="Add connection"
      subtitle={`Where igni sends ${org.orgId ? `${orgName ?? 'this organisation'}’s` : 'your organisation’s'} requests: a server of your own, or a cloud’s models.`}
      crumbs={[{ label: back.label, to: back.to }, { label: 'Add connection' }]}
      onEscape={() => navigate(back.to)}
    >
      {me.isPending && <PageLoading />}
      {me.data && !allowed && (
        <PageEmpty icon="lock" title="Organisation admins only" hint="Ask an admin of your organisation to add a model connection." />
      )}
      {allowed && (
        <div className="form-stack">
          {table.isError && (
            <Banner title="Cloud providers are unavailable">
              The server&apos;s list of providers and how they sign in did not load, so only your own server can be added. Reload to
              try again.
            </Banner>
          )}
          {waiting ? (
            <PageLoading label="Loading the providers…" />
          ) : provider ? (
            <DetailSection title="Provider">
              <div className="chosen-provider">
                <span>
                  <span className="provider-tile-title">{provider.title}</span>
                  <span className="provider-tile-desc">{provider.description}</span>
                </span>
                <button type="button" className="link-button" onClick={() => navigate(org.link(PAGE))}>
                  Change
                </button>
              </div>
            </DetailSection>
          ) : (
            <DetailSection title="Provider" description="Who serves the models.">
              <ProviderTiles providers={offered} hrefOf={hrefOf} />
              {table.isPending && <p className="help-line">Loading the cloud providers…</p>}
            </DetailSection>
          )}
          {provider && (provider.kind === 'openai' || methods.length > 0) && (
            <NewConnectionForm key={provider.id} provider={provider} methods={methods} back={back.to} />
          )}
        </div>
      )}
    </PageShell>
  )
}

export default NewConnectionPage
