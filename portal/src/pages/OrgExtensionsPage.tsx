/**
 * Extensions, for an organisation's admin: what the super admin made
 * available on this server, and whether this organisation lets each one
 * act here. Approving lets its service get tokens for the organisation,
 * read its directory and notify its people, and lets groups switch it on;
 * revoking stops all of that at once. An older server without the endpoint
 * answers 404, and the page says so calmly.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { OrganisationExtension, OrganisationExtensionList, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatExact, formatRelative } from '../ui/dates'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { StatusChip } from '../ui/StatusChip'

type Decision = 'approve' | 'revoke'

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
        extension.approved ? (
          <StatusChip status="ok">Approved here</StatusChip>
        ) : (
          <StatusChip status="off">Not approved here</StatusChip>
        )
      }
      meta={[
        extension.extension?.version,
        extension.decided_at ? (
          <span key="when" title={formatExact(extension.decided_at)}>
            {extension.approved ? 'Approved' : 'Revoked'} {formatRelative(extension.decided_at)}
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
            Approve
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
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const orgId = me.data?.org_id ?? ''
  const orgName = me.data?.org_display_name || 'this organisation'
  const allowed = me.data?.role === 'admin' || me.data?.is_super_admin === true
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
  const extensions = listing.data?.extensions ?? []
  const awaiting = listing.data?.awaiting ?? 0

  return (
    <PageShell
      title="Allowed extensions"
      subtitle={`The extensions this server offers. Each acts in ${orgName} only once you approve it here.`}
    >
      {decide.isError && <Banner title="Not changed">{refusalOf(decide.error)}</Banner>}
      {absent && (
        <Banner title="Approved for the whole server">
          This server approves extensions for every organisation at once, so there is nothing to decide here. Upgrade it to
          approve each one for {orgName} yourself.
        </Banner>
      )}
      {listing.isError && !absent && <Banner title="Could not load the extensions">{refusalOf(listing.error)}</Banner>}
      {listing.isPending && allowed && orgId !== '' && <PageLoading />}
      {listing.isSuccess && extensions.length === 0 && (
        <PageEmpty
          icon="puzzle"
          title="No extensions on this server yet"
          hint="An extension appears here once a super admin approves it for the server."
        />
      )}
      {awaiting > 0 && (
        <Banner tone="live" title={awaiting === 1 ? '1 extension is not approved here' : `${awaiting} extensions are not approved here`}>
          Read what each one would reach before you approve it. Nothing reaches {orgName} until you do.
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
            Approved here, an extension still reaches nobody until you switch it on for a group, on the group’s{' '}
            <Link className="text-link" to="/groups">
              Extensions tab
            </Link>
            , or for an app.
          </p>
        </>
      )}
      {confirming && (
        <ConfirmDialog
          title={`${confirming.decision === 'approve' ? 'Approve' : 'Revoke'} ${confirming.extension.extension?.name ?? confirming.extension.name} for ${orgName}?`}
          confirmLabel={confirming.decision === 'approve' ? 'Approve' : 'Revoke'}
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
                switches are kept for if you approve it again. It is still asked to erase people’s data on request.
              </p>
            )
          }
        />
      )}
    </PageShell>
  )
}
