/**
 * Extensions: a catalog like the app's Plugins page.
 *
 * Installed holds what registered itself with this server — an extension
 * registers on start with nothing but its public key, and is given
 * nothing until a super admin approves it. The thumbprint is how they
 * know it is theirs: the extension prints it in its own log, and the two
 * must match before approving, because anybody who can reach igni can
 * ask. Available holds the paid extensions this server's licence knows
 * about that have not connected yet. Each card carries its licence state
 * as a chip and its expiry as meta.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { LicenceChip } from '../components/extensions/LicenceChip'
import { CLIENT_STATE, licenceMeta, MODULE_DESCRIPTIONS, MODULE_NAMES, moduleOf } from '../components/extensions/modules'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useServiceDecision } from '../hooks/useServiceDecision'
import { KIND_LABEL, STATE_ORDER } from '../lib/registeredClients'
import type { ExtensionPriority, LicenceModuleStatus, LicenceOverview, RegisteredClient, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { Chip } from '../ui/Chip'
import { formatExact, formatRelative } from '../ui/dates'
import { DetailSection } from '../ui/DetailSection'
import { HeaderTabs } from '../ui/HeaderTabs'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { SavedTick } from '../ui/SavedTick'
import { SearchTool } from '../ui/SearchTool'
import { StatusChip } from '../ui/StatusChip'
import { useSavedFlash } from '../ui/useSavedFlash'
import { useTabParam } from '../ui/useTabParam'
import { availableToLine } from '../components/availability/availableTo'
import '../components/extensions/extensions.css'
import { LicenceTab } from './LicencePage'

const TABS = ['installed', 'available', 'licence'] as const

/** Waiting first; newest first within each state. */
function inOrder(clients: RegisteredClient[]): RegisteredClient[] {
  return [...clients].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.created_at.localeCompare(a.created_at))
}

function matches(words: (string | null | undefined)[], query: string): boolean {
  const q = query.trim().toLowerCase()
  return q === '' || words.some((w) => w?.toLowerCase().includes(q))
}

function InstalledCard({
  registration,
  licence,
  busy,
  onApprove,
  onRevoke,
  onRemove,
}: {
  registration: RegisteredClient
  licence: LicenceModuleStatus | undefined
  busy: boolean
  onApprove: () => void
  onRevoke: () => void
  onRemove: () => void
}) {
  const state = CLIENT_STATE[registration.state]
  const pending = registration.state === 'pending'
  const extension = registration.extension
  const name = registration.name
  return (
    <Card
      name={name}
      to={`/services/${encodeURIComponent(registration.client_id)}`}
      tile={<Icon name="puzzle" />}
      description={
        <>
          {extension
            ? extension.description || `Ships ${extension.name}.`
            : registration.kind === 'platform'
              ? 'A platform client ships no extension.'
              : 'Has not uploaded its extension yet.'}
          {pending && (
            <span className="extension-thumbprint">
              <span className="faint small">Key thumbprint: compare with its log</span>
              <code className="mono" aria-label={`Thumbprint of ${name}`}>
                {registration.thumbprint}
              </code>
            </span>
          )}
        </>
      }
      problem={registration.held_version ? `Its update ${registration.held_version} asks for more than you approved. Open it to decide.` : undefined}
      chips={
        <>
          <StatusChip status={state.status}>{state.word}</StatusChip>
          {licence && <LicenceChip status={licence} />}
          <Chip>{KIND_LABEL[registration.kind]}</Chip>
        </>
      }
      meta={[
        extension?.version,
        <span key="when" title={formatExact(registration.created_at)}>
          Registered {formatRelative(registration.created_at)}
        </span>,
        registration.state === 'approved' && registration.kind === 'service' && registration.approved_organisations !== undefined
          ? registration.approved_organisations === 1
            ? 'Approved by 1 organisation'
            : `Approved by ${registration.approved_organisations} organisations`
          : undefined,
        registration.kind === 'service'
          ? availableToLine({ available_to: registration.available_to ?? 'all', org_ids: registration.available_org_ids ?? [] }) ?? undefined
          : undefined,
        ...(licence ? licenceMeta(licence) : []),
      ]}
      actions={
        <>
          {registration.state !== 'approved' && (
            <Button variant="icon" size="sm" label={`Approve ${name}`} icon={<Icon name="check" />} disabled={busy} onClick={onApprove} />
          )}
          {registration.state === 'approved' && (
            <Button variant="icon" size="sm" label={`Revoke ${name}`} icon={<Icon name="slash" />} disabled={busy} onClick={onRevoke} />
          )}
          {registration.state !== 'approved' && (
            <Button variant="icon" size="sm" label={`Remove ${name}`} icon={<Icon name="trash" />} disabled={busy} onClick={onRemove} />
          )}
          <a
            className="button button--icon button--sm"
            href={registration.base_url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${name}'s website`}
            title={registration.base_url}
          >
            <Icon name="external" />
          </a>
        </>
      }
    />
  )
}

function AvailableCard({ status }: { status: LicenceModuleStatus }) {
  const name = MODULE_NAMES[status.module]
  return (
    <Card
      name={name}
      tile={<Icon name="puzzle" />}
      description={MODULE_DESCRIPTIONS[status.module] ?? undefined}
      problem={status.state === 'grace' || status.state === 'read_only' ? status.message : undefined}
      chips={<LicenceChip status={status} />}
      meta={licenceMeta(status)}
    />
  )
}

/**
 * The priority order of extensions, highest first: when two want one
 * thing — a prompt, a section of one, a slash command — the higher one has
 * it, on every machine. Each move saves at once with "Saved".
 */
function Priority() {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const order = useQuery({
    queryKey: ['extension-priority'],
    queryFn: () => client.get<ExtensionPriority>('/portal/extension-priority').then((r) => r.data),
  })
  const save = useMutation({
    mutationFn: (ids: string[]) => client.put<ExtensionPriority>('/portal/extension-priority', { order: ids }).then((r) => r.data),
    onSuccess: (next) => {
      queryClient.setQueryData(['extension-priority'], next)
      flash()
    },
  })
  const entries = order.data?.entries ?? []
  if (entries.length < 2) return null
  const ids = entries.map((entry) => entry.extension_id)
  const move = (index: number, by: -1 | 1) => {
    const next = [...ids]
    const [moved] = next.splice(index, 1)
    next.splice(index + by, 0, moved)
    save.mutate(next)
  }
  return (
    <DetailSection
      title="Priority, highest first"
      actions={<SavedTick shown={saved} />}
      description={
        <>
          When two extensions want the same thing, the higher one has it on every machine. Prompt edits stack in this order,
          and igni asks their hooks in it.{' '}
          {order.data?.set_by
            ? `Set by ${order.data.set_by}${order.data.set_at ? `, ${formatRelative(order.data.set_at)}` : ''}.`
            : 'Nobody has set it, so it is the order they were approved in.'}
        </>
      }
    >
      {save.isError && <Banner title="Not saved">{refusalOf(save.error)}</Banner>}
      <ol className="priority-list" aria-label="Priority of extensions">
        {entries.map((entry, index) => (
          <li key={entry.extension_id} className="setting-row">
            <span className="setting-row-text">
              <span className="setting-row-label">{entry.name}</span>
              <span className="setting-row-hint">from {entry.service}</span>
            </span>
            <span className="setting-row-control">
              <Button
                variant="icon"
                size="sm"
                label={`Move ${entry.name} higher`}
                icon={<Icon name="arrowUp" />}
                disabled={index === 0 || save.isPending}
                onClick={() => move(index, -1)}
              />
              <Button
                variant="icon"
                size="sm"
                label={`Move ${entry.name} lower`}
                icon={<Icon name="arrowDown" />}
                disabled={index === entries.length - 1 || save.isPending}
                onClick={() => move(index, 1)}
              />
            </span>
          </li>
        ))}
      </ol>
    </DetailSection>
  )
}

export function ServicesPage() {
  useDocumentTitle('Extensions')
  const { decide, request, dialog } = useServiceDecision()
  const [tab, setTab] = useTabParam(TABS, 'installed')
  const [query, setQuery] = useState('')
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
      <PageShell title="Extensions" serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="This page is for the people who run this igni server." />
      </PageShell>
    )
  }

  const registrations = inOrder(clients.data ?? [])
  const statuses = new Map((licence.data?.modules ?? []).map((m) => [m.module, m]))
  const installedModules = new Set(registrations.map(moduleOf).filter((m) => m !== null))
  const available = (licence.data?.modules ?? []).filter((m) => !installedModules.has(m.module))
  const waiting = registrations.filter((r) => r.state === 'pending').length
  const held = registrations.filter((r) => r.held_version).length
  const shownInstalled = registrations.filter((r) => matches([r.name, r.extension?.name, r.extension?.description], query))
  const shownAvailable = available.filter((m) => matches([MODULE_NAMES[m.module], MODULE_DESCRIPTIONS[m.module]], query))

  return (
    <PageShell
      title="Extensions"
      serverScope
      subtitle={
        tab === 'licence'
          ? 'Your licence turns on paid extensions. igni is made by Ignite Ember; they send you the licence file.'
          : 'Extensions such as Fleet and CodeIndex connect to this server when they start. Approve only the ones you started yourself.'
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
      tools={tab !== 'licence' && (registrations.length > 0 || available.length > 0) && <SearchTool value={query} onChange={setQuery} placeholder="Search extensions" />}
    >
      {decide.isError && <Banner title="Not changed">{refusalOf(decide.error)}</Banner>}

      {tab === 'installed' && (
        <>
          {waiting > 0 && (
            <Banner tone="live" title={waiting === 1 ? '1 extension is waiting for approval' : `${waiting} extensions are waiting for approval`}>
              Check each thumbprint against the extension&apos;s own log. If it does not match, remove it.
            </Banner>
          )}
          {held > 0 && (
            <Banner
              tone="live"
              title={held === 1 ? "1 extension's update asks for more than you approved" : `${held} extensions' updates ask for more than you approved`}
            >
              Machines keep receiving the approved version. Open it to see what the update adds, then approve or reject it.
            </Banner>
          )}
          {clients.isError && <Banner title="Could not load the extensions">{refusalOf(clients.error)}</Banner>}
          {clients.isSuccess && registrations.length === 0 ? (
            <PageEmpty
              icon="puzzle"
              title="No extensions yet"
              hint="Start an igni extension, for example Fleet, with this server's address and it waits here for your approval. Anyone who can reach this server can ask to connect; nothing works until you approve it."
              action={
                available.length > 0 ? (
                  <Button onClick={() => setTab('available')}>See what your licence includes</Button>
                ) : undefined
              }
            />
          ) : (
            shownInstalled.length > 0 && (
              <CardGrid label="Installed extensions">
                {shownInstalled.map((registration) => {
                  const mod = moduleOf(registration)
                  return (
                    <InstalledCard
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
          {query && shownInstalled.length === 0 && registrations.length > 0 && <p className="help-line">Nothing installed matches “{query}”.</p>}
          {clients.isSuccess && <Priority />}
        </>
      )}

      {tab === 'available' && (
        <>
          {licence.isError && <Banner title="Could not load the licence">{refusalOf(licence.error)}</Banner>}
          {licence.isSuccess && available.length === 0 ? (
            <PageEmpty
              icon="puzzle"
              title="Nothing more to add"
              hint="Every extension your licence knows about has connected. They are under Installed."
            />
          ) : (
            shownAvailable.length > 0 && <CardGrid label="Available extensions">{shownAvailable.map((m) => <AvailableCard key={m.module} status={m} />)}</CardGrid>
          )}
          {licence.isSuccess && (
            <p className="help-line">
              Start one with this server&apos;s address and it appears under Installed for your approval. A paid extension
              connects without a licence but stays off. <Link className="text-link" to="/services?tab=licence">Install a licence</Link>
            </p>
          )}
        </>
      )}

      {tab === 'licence' && <LicenceTab />}

      {dialog}
    </PageShell>
  )
}
