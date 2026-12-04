/**
 * Server › All extensions, a super admin's: the deployment's side of
 * extensions, for every organisation.
 *
 * Installed holds what registered itself with this server — an extension
 * registers on start with nothing but its public key, and is given
 * nothing until a super admin approves it. The thumbprint is how they
 * know it is theirs: the extension prints it in its own log, and the two
 * must match before approving, because anybody who can reach igni can
 * ask. Approving offers it to every organisation; each card then says how
 * many enabled it, and revoking stops it in all of them. The priority
 * order settles collisions on every machine. Available holds the paid
 * extensions this server's licence knows about that have not connected
 * yet; Licence is the licence itself.
 *
 * An organisation's own decision on each is on its Extensions page
 * (`ExtensionsPage`), which shows nothing of this. Fleet's gateway and
 * node agents register the same way but are offered to no organisation:
 * they are on the Platform page.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { AvailableCard } from '../components/extensions/AvailableCard'
import { ExtensionPriority } from '../components/extensions/ExtensionPriority'
import { MODULE_DESCRIPTIONS, MODULE_NAMES, moduleOf, PLATFORM_MODULES } from '../components/extensions/modules'
import { ApprovedOnServer, RevokedOnServer, WaitingForApproval } from '../components/extensions/ServerRegistrations'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import { useServiceDecision } from '../hooks/useServiceDecision'
import { inDecisionOrder } from '../lib/registeredClients'
import type { LicenceOverview, RegisteredClient } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { CardGrid } from '../ui/CardGrid'
import { HeaderTabs } from '../ui/HeaderTabs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { SearchTool } from '../ui/SearchTool'
import { useTabParam } from '../ui/useTabParam'
import '../components/extensions/extensions.css'
import { LicenceTab } from './LicencePage'

const TABS = ['installed', 'available', 'licence'] as const

function matches(words: (string | null | undefined)[], query: string): boolean {
  const q = query.trim().toLowerCase()
  return q === '' || words.some((w) => w?.toLowerCase().includes(q))
}

export function ServerExtensionsPage() {
  useDocumentTitle('All extensions')
  const server = useServiceDecision()
  const [tab, setTab] = useTabParam(TABS, 'installed')
  const [query, setQuery] = useState('')
  const me = useMe()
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
      <PageShell title="All extensions" serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="This page is for the people who run this igni server." />
      </PageShell>
    )
  }

  // Only extensions: platform clients are on the Platform page, and an organisation's own apps on its Apps page.
  const registrations = inDecisionOrder((clients.data ?? []).filter((c) => c.kind === 'service'))
  const statuses = new Map((licence.data?.modules ?? []).map((m) => [m.module, m]))
  const installedModules = new Set(registrations.map(moduleOf).filter((m) => m !== null))
  const available = (licence.data?.modules ?? []).filter((m) => !installedModules.has(m.module) && !PLATFORM_MODULES.has(m.module))
  const held = registrations.filter((r) => r.held_version).length
  const shown = registrations.filter((r) => matches([r.name, r.extension?.name, r.extension?.description], query))
  const shownAvailable = available.filter((m) => matches([MODULE_NAMES[m.module], MODULE_DESCRIPTIONS[m.module]], query))
  const cards = { statuses, busy: server.decide.isPending, onDecide: server.request }

  return (
    <PageShell
      title="All extensions"
      serverScope
      subtitle={
        tab === 'licence'
          ? 'Your licence turns on paid extensions for every organisation. igni is made by Ignite Ember; they send you the licence file.'
          : 'Extensions such as CodeIndex and Artifacts connect to this server when they start. Approve only the ones you started yourself; approving offers one to every organisation, and each decides for itself.'
      }
      tabs={
        <HeaderTabs
          label="Which extensions"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'installed', label: 'Installed', count: clients.isSuccess ? registrations.length : undefined },
            { value: 'available', label: 'Available', count: licence.isSuccess && clients.isSuccess ? available.length : undefined },
            { value: 'licence', label: 'Licence' },
          ]}
        />
      }
      tools={
        tab !== 'licence' &&
        (registrations.length > 0 || available.length > 0) && <SearchTool value={query} onChange={setQuery} placeholder="Search extensions" />
      }
    >
      {server.decide.isError && <Banner title="Not changed">{refusalOf(server.decide.error)}</Banner>}

      {tab === 'installed' && (
        <>
          {clients.isError && <Banner title="Could not load the extensions">{refusalOf(clients.error)}</Banner>}
          {held > 0 && (
            <Banner
              tone="live"
              title={held === 1 ? "1 extension's update asks for more than you approved" : `${held} extensions' updates ask for more than you approved`}
            >
              Machines keep receiving the approved version. Open it to see what the update adds, then approve or reject it.
            </Banner>
          )}
          {clients.isSuccess && registrations.length === 0 && (
            <PageEmpty
              icon="puzzle"
              title="No extensions yet"
              hint="Start an igni extension, for example CodeIndex, with this server's address and it waits here for your approval. Anyone who can reach this server can ask to connect; nothing works until you approve it."
              action={available.length > 0 ? <Button onClick={() => setTab('available')}>See what your licence includes</Button> : undefined}
            />
          )}
          <WaitingForApproval registrations={shown.filter((r) => r.state === 'pending')} {...cards} />
          <ApprovedOnServer registrations={shown.filter((r) => r.state === 'approved')} {...cards} />
          <RevokedOnServer registrations={shown.filter((r) => r.state === 'revoked')} {...cards} />
          {query && shown.length === 0 && registrations.length > 0 && <p className="help-line">Nothing installed matches “{query}”.</p>}
          {clients.isSuccess && <ExtensionPriority />}
        </>
      )}

      {tab === 'available' && (
        <>
          {licence.isError && <Banner title="Could not load the licence">{refusalOf(licence.error)}</Banner>}
          {licence.isSuccess && available.length === 0 ? (
            <PageEmpty icon="puzzle" title="Nothing more to add" hint="Every extension your licence knows about has connected. They are under Installed." />
          ) : (
            shownAvailable.length > 0 && (
              <CardGrid label="Available extensions">
                {shownAvailable.map((m) => (
                  <AvailableCard key={m.module} status={m} />
                ))}
              </CardGrid>
            )
          )}
          {licence.isSuccess && (
            <p className="help-line">
              Start one with this server&apos;s address and it appears under Installed for your approval. A paid extension
              connects without a licence but stays off.{' '}
              <Link className="text-link" to="/services?tab=licence">
                Install a licence
              </Link>
            </p>
          )}
        </>
      )}

      {tab === 'licence' && <LicenceTab />}

      {server.dialog}
    </PageShell>
  )
}
