/**
 * API keys: your access, handed to a program.
 *
 * A program exchanges a key for a 15-minute session as its owner — igni
 * server's API, and the owner's cloud workspace through igni-client —
 * that cannot make further keys. Yours, or for an org admin everybody's
 * in the organisation; revoking one asks first.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { NEW_API_KEY } from '../components/account/newApiKey'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useHandedOff } from '../lib/handoff'
import type { ApiKey, CreatedApiKey, TeamMemberList, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Callout } from '../ui/Callout'
import { Chip } from '../ui/Chip'
import { CodeBlock } from '../ui/CodeBlock'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatDay, formatExact, formatRelative } from '../ui/dates'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell, type PageFrame } from '../ui/PageShell'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { useToast } from '../ui/useToast'

const WEEK_MS = 7 * 86_400_000

/** The key just made, shown once: igni server keeps only a hash of it. */
function NewKey({ created, onDismiss }: { created: CreatedApiKey; onDismiss: () => void }) {
  return (
    <Banner tone="live" title={`Copy “${created.name}” now`} onDismiss={onDismiss}>
      <div className="form-stack" style={{ gap: 'var(--space-4)', marginTop: 'var(--space-3)' }}>
        <span className="small muted">
          This is the only time the key is shown. Give it to the program that needs it; anyone holding it can act as you
          until it expires or you revoke it.
        </span>
        <input className="ui-visually-hidden" readOnly value={created.api_key} aria-label="Your new API key" />
        <CodeBlock code={created.api_key} label="Copy key" />
      </div>
    </Banner>
  )
}

/** Within a week of expiring. */
function expiresSoon(iso: string): boolean {
  return new Date(iso).getTime() - Date.now() < WEEK_MS
}

function Expiry({ apiKey }: { apiKey: ApiKey }) {
  if (apiKey.expired) return <Chip tone="danger">Expired</Chip>
  const text = <span title={formatExact(apiKey.expires_at)}>Expires {formatRelative(apiKey.expires_at)}</span>
  return <Chip tone={expiresSoon(apiKey.expires_at) ? 'attention' : 'neutral'}>{text}</Chip>
}

/** The API keys tabs of Your account: your own keys, or (for an admin) everyone's. */
export function ApiKeysPage({ frame, whose = 'mine' }: { frame?: PageFrame; whose?: 'mine' | 'everyone' }) {
  useDocumentTitle(frame?.title ?? 'API keys')
  const queryClient = useQueryClient()
  const toast = useToast()
  // The key Create key just made, shown once: igni server keeps only a hash of it.
  const handed = useHandedOff<CreatedApiKey>(NEW_API_KEY)
  const [created, setCreated] = useState<CreatedApiKey | null>(handed ?? null)
  const [revoking, setRevoking] = useState<ApiKey | null>(null)

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const isAdmin = me.data?.role === 'admin'
  const keys = useQuery({
    queryKey: ['api-keys'],
    queryFn: () => client.get<{ keys: ApiKey[] }>('/portal/api-keys').then((r) => r.data.keys),
  })
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
    enabled: isAdmin,
  })
  const revoke = useMutation({
    mutationFn: (keyId: string) => client.delete(`/portal/api-keys/${keyId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['api-keys'] })
      setRevoking(null)
      toast({ title: 'Key revoked', body: 'The program holding it gets no new sessions.' })
    },
  })

  const ownerOf = (key: ApiKey): string => {
    if (key.user_id === me.data?.user_id) return 'You'
    const person = team.data?.members.find((m) => m.user_id === key.user_id)
    return person?.full_name || person?.email || key.user_id
  }

  const all = keys.data ?? []
  const everyone = whose === 'everyone' && isAdmin
  const list = everyone ? all : all.filter((k) => k.user_id === me.data?.user_id)

  const keyCard = (k: ApiKey) => (
    <Card
      key={k.key_id}
      name={k.name}
      tile={<Icon name="key" />}
      description={everyone ? `Owner: ${ownerOf(k)}` : undefined}
      actions={
        <Button variant="icon" size="sm" label={`Revoke the key “${k.name}”`} icon={<Icon name="trash" />} onClick={() => setRevoking(k)} />
      }
      chips={<Expiry apiKey={k} />}
      meta={[`Created ${formatDay(k.created_at)}`, k.last_used_at ? `Used ${formatRelative(k.last_used_at)}` : 'Not used yet']}
    />
  )

  return (
    <PageShell
      title={frame?.title ?? 'API keys'}
      tabs={frame?.tabs}
      subtitle={
        everyone
          ? 'Every key in the organisation, with its owner. Revoke one that should no longer work.'
          : 'Give a script or a CI job your access, without your password.'
      }
      actions={
        !everyone && (
          <Link className="button button--primary button--md" to="/settings/keys/new">
            <Icon name="plus" />
            Create key
          </Link>
        )
      }
    >
      <Callout>
        A key acts as its owner, with the same access, except it can't create more keys. Treat it like a password. Keys
        expire, and stop when their owner signs out everywhere or leaves the organisation.
      </Callout>

      {created && <NewKey created={created} onDismiss={() => setCreated(null)} />}
      {keys.isError && <Banner title="Could not load keys">{refusalOf(keys.error)}</Banner>}

      {list.length === 0 && !keys.isLoading ? (
        <PageEmpty
          icon="key"
          title={everyone ? 'Nobody has an API key' : 'No API keys'}
          hint={
            everyone
              ? 'Keys people in the organisation create appear here.'
              : 'Create one for a script, a CI job or anything else that should act as you.'
          }
        />
      ) : (
        <CardGrid label="API keys">{list.map(keyCard)}</CardGrid>
      )}

      {revoking && (
        <ConfirmDialog
          title={`Revoke “${revoking.name}”?`}
          consequence="Anything using it stops working within minutes. This can't be undone."
          confirmLabel="Revoke key"
          danger
          busy={revoke.isPending}
          error={revoke.isError ? refusalOf(revoke.error) : undefined}
          onCancel={() => setRevoking(null)}
          onConfirm={() => revoke.mutate(revoking.key_id)}
        />
      )}
    </PageShell>
  )
}
