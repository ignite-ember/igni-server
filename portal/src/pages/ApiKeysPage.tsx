/**
 * API keys: your access, handed to a program.
 *
 * A program exchanges a key for a 15-minute session as its owner — igni
 * server's API, and the owner's cloud workspace through igni-client —
 * that cannot make further keys. Yours, or for an org admin everybody's
 * in the organisation; revoking one asks first.
 */

import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { ApiKey, ApiKeyLifetime, CreatedApiKey, TeamMemberList, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Callout } from '../ui/Callout'
import { Chip } from '../ui/Chip'
import { CodeBlock } from '../ui/CodeBlock'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatDay, formatExact, formatRelative } from '../ui/dates'
import { Dialog } from '../ui/Dialog'
import { Field } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { Select, TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { Table, type Column } from '../ui/Table'
import { useToast } from '../ui/useToast'

const LIFETIMES: ApiKeyLifetime[] = [30, 90, 365]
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

function NewKeyDialog({
  onCreated,
  onClose,
  returnFocusRef,
}: {
  onCreated: (key: CreatedApiKey) => void
  onClose: () => void
  returnFocusRef: React.RefObject<HTMLButtonElement | null>
}) {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [days, setDays] = useState<ApiKeyLifetime>(90)
  const [nameError, setNameError] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: (body: { name: string; expires_in_days: ApiKeyLifetime }) =>
      client.post<CreatedApiKey>('/portal/api-keys', body).then((r) => r.data),
    onSuccess: (key) => {
      queryClient.invalidateQueries({ queryKey: ['api-keys'] })
      onCreated(key)
    },
  })

  return (
    <Dialog
      title="Create key"
      onClose={onClose}
      busy={create.isPending}
      returnFocusRef={returnFocusRef}
      onSubmit={() => {
        if (!name.trim()) {
          setNameError('Say which program it is for, so you can tell keys apart.')
          return
        }
        create.mutate({ name: name.trim(), expires_in_days: days })
      }}
      footer={
        <>
          <Button onClick={onClose} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            Create key
          </Button>
        </>
      }
    >
      <p>You'll see the key once, right after it is created.</p>
      <Field label="What it is for" hint="What will use it? e.g. CI runner" error={nameError}>
        <TextInput
          value={name}
          maxLength={100}
          placeholder="Nightly review job"
          onChange={(e) => {
            setName(e.target.value)
            if (nameError) setNameError(null)
          }}
        />
      </Field>
      <Field label="Expires after">
        <Select value={days} onChange={(e) => setDays(Number(e.target.value) as ApiKeyLifetime)}>
          {LIFETIMES.map((lifetime) => (
            <option key={lifetime} value={lifetime}>
              {lifetime} days
            </option>
          ))}
        </Select>
      </Field>
      {create.isError && (
        <p className="ui-error" role="alert">
          {refusalOf(create.error)}
        </p>
      )}
    </Dialog>
  )
}

/** Within a week of expiring. */
function expiresSoon(iso: string): boolean {
  return new Date(iso).getTime() - Date.now() < WEEK_MS
}

function Expiry({ apiKey }: { apiKey: ApiKey }) {
  if (apiKey.expired) return <Chip tone="danger">Expired</Chip>
  const soon = expiresSoon(apiKey.expires_at)
  const text = <span title={formatExact(apiKey.expires_at)}>{formatRelative(apiKey.expires_at)}</span>
  return soon ? <Chip tone="attention">{text}</Chip> : text
}

export function ApiKeysPage() {
  useDocumentTitle('API keys')
  const queryClient = useQueryClient()
  const toast = useToast()
  const createRef = useRef<HTMLButtonElement>(null)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<CreatedApiKey | null>(null)
  const [revoking, setRevoking] = useState<ApiKey | null>(null)
  const [whose, setWhose] = useState<'mine' | 'everyone'>('mine')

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
  const showWhose = isAdmin && all.some((k) => k.user_id !== me.data?.user_id)
  const list = showWhose && whose === 'mine' ? all.filter((k) => k.user_id === me.data?.user_id) : all

  const columns: Column<ApiKey>[] = [
    { key: 'name', header: 'Name', width: showWhose && whose === 'everyone' ? '26%' : '34%', render: (k) => <span className="cell-truncate" title={k.name}>{k.name}</span> },
    ...(showWhose && whose === 'everyone'
      ? [{ key: 'owner', header: 'Owner', width: '20%', render: (k: ApiKey) => <span className="cell-truncate">{ownerOf(k)}</span> }]
      : []),
    { key: 'created', header: 'Created', width: '16%', render: (k) => formatDay(k.created_at) },
    { key: 'used', header: 'Last used', width: '16%', render: (k) => <span title={formatExact(k.last_used_at)}>{formatRelative(k.last_used_at)}</span> },
    { key: 'expires', header: 'Expires', width: '16%', render: (k) => <Expiry apiKey={k} /> },
    {
      key: 'actions',
      header: <span className="ui-visually-hidden">Actions</span>,
      width: '90px',
      actions: true,
      render: (k) => (
        <Button size="sm" variant="danger" onClick={() => setRevoking(k)} aria-label={`Revoke the key “${k.name}”`}>
          Revoke
        </Button>
      ),
    },
  ]

  return (
    <PageShell
      title="API keys"
      subtitle="Give a script or a CI job your access, without your password."
      actions={
        <Button ref={createRef} variant="primary" icon={<Icon name="plus" />} onClick={() => setCreating(true)}>
          Create key
        </Button>
      }
    >
      <Callout>
        A key acts as its owner, with the same access, except it can't create more keys. Treat it like a password. Keys
        expire, and stop when their owner signs out everywhere or leaves the organisation.
      </Callout>

      {created && <NewKey created={created} onDismiss={() => setCreated(null)} />}
      {keys.isError && <Banner title="Could not load keys">{refusalOf(keys.error)}</Banner>}

      {showWhose && (
        <div className="segmented" role="group" aria-label="Whose keys">
          <button type="button" aria-pressed={whose === 'mine'} onClick={() => setWhose('mine')}>
            Mine
          </button>
          <button type="button" aria-pressed={whose === 'everyone'} onClick={() => setWhose('everyone')}>
            Everyone
          </button>
        </div>
      )}

      {list.length === 0 && !keys.isLoading ? (
        <PageEmpty
          icon="key"
          title="No API keys"
          hint="Create one for a script, a CI job or anything else that should act as you."
        />
      ) : (
        <Table label="API keys" columns={columns} rows={list} rowKey={(k) => k.key_id} />
      )}

      {creating && (
        <NewKeyDialog
          returnFocusRef={createRef}
          onClose={() => setCreating(false)}
          onCreated={(key) => {
            setCreating(false)
            setCreated(key)
          }}
        />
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
