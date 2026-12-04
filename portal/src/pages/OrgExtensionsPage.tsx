/**
 * Allowed extensions, for an organisation's admin: every extension this
 * server offers, and whether the organisation picked in the switcher lets
 * each one act there. Every organisation is offered every extension the
 * server approves; one never decided on is New. Approving (enabling) lets
 * its service get tokens for the organisation, read its directory and
 * notify its people, and lets groups switch it on; revoking stops all of
 * that at once. An older server without the endpoint answers 404, and the
 * page says so calmly.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { useOrg } from '../auth/useOrg'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { OrganisationExtension, OrganisationExtensionList, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { CardGrid } from '../ui/CardGrid'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatExact, formatRelative } from '../ui/dates'
import { HeaderTabs } from '../ui/HeaderTabs'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { StatusChip } from '../ui/StatusChip'
import { useTabParam } from '../ui/useTabParam'

type Decision = 'approve' | 'revoke'

const TABS = ['all', 'enabled', 'not-enabled'] as const
type Tab = (typeof TABS)[number]

/** Offered here and never decided on; an older server without the flag says so by `decided_at`. */
function isNew(extension: OrganisationExtension): boolean {
  return extension.new ?? (!extension.approved && extension.decided_at === null)
}

const GRANT_WORDS: Record<string, string> = {
  messages: 'post messages in its own chats with your people’s agents',
  attachments: 'send files with what it sends them',
  chats: 'open and act on chats with your people’s agents',
}

/** What approving lets it reach, in the organisation's words. */
function reachOf(extension: OrganisationExtension, orgName: string): string[] {
  return [
    `get tokens to act in ${orgName}`,
    `read ${orgName}’s member directory: names, addresses and roles`,
    `send notifications to people in ${orgName}`,
    `sign people in to its own pages at ${extension.service_url}`,
    'reach the machines of the groups and apps you switch it on for',
    ...extension.service_grants.map((grant) => GRANT_WORDS[grant] ?? `use its “${grant}” permission`),
  ]
}

function ExtensionCard({
  extension,
  busy,
  onDecide,
}: {
  extension: OrganisationExtension
  busy: boolean
  onDecide: (decision: Decision) => void
}) {
  const name = extension.extension?.name ?? extension.name
  return (
    <Card
      name={name}
      tile={<Icon name="puzzle" />}
      description={extension.extension?.description || `From ${extension.name}.`}
      chips={
        <>
          {extension.approved ? (
            <StatusChip status="ok">Enabled here</StatusChip>
          ) : (
            <StatusChip status="off">Not enabled here</StatusChip>
          )}
          {isNew(extension) && <Chip>New</Chip>}
        </>
      }
      meta={[
        extension.extension?.version,
        extension.decided_at ? (
          <span key="when" title={formatExact(extension.decided_at)}>
            {extension.approved ? 'Enabled' : 'Revoked'} {formatRelative(extension.decided_at)}
          </span>
        ) : undefined,
        <a key="url" className="text-link" href={extension.service_url} target="_blank" rel="noopener noreferrer">
          {extension.service_url}
        </a>,
      ]}
      actions={
        extension.approved ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onDecide('revoke')}>
            Revoke
          </Button>
        ) : (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => onDecide('approve')}>
            Enable
          </Button>
        )
      }
    />
  )
}

export function OrgExtensionsPage() {
  useDocumentTitle('Allowed extensions')
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState<{ extension: OrganisationExtension; decision: Decision } | null>(null)
  const [tab, setTab] = useTabParam<Tab>(TABS, 'all')
  const { activeOrg } = useOrg()
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const orgId = activeOrg?.id ?? me.data?.org_id ?? ''
  const orgName = activeOrg?.display_name || me.data?.org_display_name || 'this organisation'
  const role = activeOrg ? activeOrg.role : me.data?.role
  const allowed = role === 'admin' || me.data?.is_super_admin === true
  const listing = useQuery({
    queryKey: ['org-extensions', orgId],
    queryFn: () => client.get<OrganisationExtensionList>(`/portal/orgs/${orgId}/extensions`).then((r) => r.data),
    enabled: allowed && orgId !== '',
    retry: (count, err) => !(isAxiosError(err) && err.response?.status === 404) && count < 2,
  })
  const decide = useMutation({
    mutationFn: ({ extension, decision }: { extension: OrganisationExtension; decision: Decision }) => {
      const id = encodeURIComponent(extension.client_id)
      return decision === 'approve'
        ? client.post<OrganisationExtension>(`/portal/orgs/${orgId}/extensions/${id}/approve`)
        : client.post<OrganisationExtension>(`/portal/orgs/${orgId}/extensions/${id}/revoke`)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['org-extensions', orgId] })
      void queryClient.invalidateQueries({ queryKey: ['group-extensions'] })
      void queryClient.invalidateQueries({ queryKey: ['app-extensions'] })
    },
  })

  if (me.data && !allowed) {
    return (
      <PageShell title="Allowed extensions">
        <PageEmpty icon="lock" title="Admins only" hint="An organisation admin decides which extensions act here." />
      </PageShell>
    )
  }

  const absent = listing.isError && isAxiosError(listing.error) && listing.error.response?.status === 404
  const offered = listing.data?.extensions ?? []
  const enabledCount = offered.filter((e) => e.approved).length
  const extensions = offered.filter((e) => (tab === 'all' ? true : tab === 'enabled' ? e.approved : !e.approved))
  const fresh = offered.filter(isNew)

  return (
    <PageShell
      title="Allowed extensions"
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
      {decide.isError && <Banner title="Not changed">{refusalOf(decide.error)}</Banner>}
      {absent && (
        <Banner title="Approved for the whole server">
          This server approves extensions for every organisation at once, so there is nothing to decide here. Upgrade it to
          approve each one for {orgName} yourself.
        </Banner>
      )}
      {listing.isError && !absent && <Banner title="Could not load the extensions">{refusalOf(listing.error)}</Banner>}
      {listing.isPending && allowed && orgId !== '' && <PageLoading />}
      {listing.isSuccess && offered.length === 0 && (
        <PageEmpty
          icon="puzzle"
          title="No extensions on this server yet"
          hint="An extension appears here once a super admin approves it for the server."
        />
      )}
      {listing.isSuccess && offered.length > 0 && extensions.length === 0 && (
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
      {extensions.length > 0 && (
        <>
          <CardGrid label="Extensions">
            {extensions.map((extension) => (
              <ExtensionCard
                key={extension.client_id}
                extension={extension}
                busy={decide.isPending}
                onDecide={(decision) => {
                  decide.reset()
                  setConfirming({ extension, decision })
                }}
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
      {confirming && (
        <ConfirmDialog
          title={`${confirming.decision === 'approve' ? 'Enable' : 'Revoke'} ${confirming.extension.extension?.name ?? confirming.extension.name} for ${orgName}?`}
          confirmLabel={confirming.decision === 'approve' ? 'Enable' : 'Revoke'}
          danger={confirming.decision === 'revoke'}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const chosen = confirming
            setConfirming(null)
            decide.mutate(chosen)
          }}
          consequence={
            confirming.decision === 'approve' ? (
              <>
                <p>{confirming.extension.name} will be able to:</p>
                <ul>
                  {reachOf(confirming.extension, orgName).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p>
                {confirming.extension.name} stops acting in {orgName} at once: tokens it holds for {orgName} are refused,
                and people’s machines here remove its extension the next time they look for updates. Its group and app
                switches are kept for if you enable it again. It is still asked to erase people’s data on request.
              </p>
            )
          }
        />
      )}
    </PageShell>
  )
}
