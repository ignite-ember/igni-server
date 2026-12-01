/**
 * Compliance › Retention: how long a former member's workspace is kept,
 * and what is scheduled for deletion, with holds and "delete now".
 *
 * A former member's workspace is kept for the organisation's retention
 * period, then deleted; a discarded app's at once, in the background. A
 * legal hold keeps either until it is released. A current member's
 * workspace is never here.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { Erasure, ErasureList, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatDay } from '../ui/dates'
import { DetailSection } from '../ui/DetailSection'
import { Dialog } from '../ui/Dialog'
import { Field } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { Textarea, TextInput } from '../ui/inputs'
import { Menu, type MenuEntry } from '../ui/Menu'
import { PageEmpty } from '../ui/PageEmpty'
import { SavedTick } from '../ui/SavedTick'
import { Table, type Column } from '../ui/Table'
import { useSavedFlash } from '../ui/useSavedFlash'
import { useToast } from '../ui/useToast'

/** How often the list is read again while something is being deleted. */
const POLL_MS = 3000

interface Retention {
  org_id: string
  removed_member_retention_days: number
  max_removed_member_retention_days: number
  updated_at: string | null
}

const KINDS: Record<Erasure['producer']['kind'], string> = {
  person: 'Former member',
  app: 'Discarded app',
  space: "An app's space",
}

function nameOf(row: Erasure): string {
  return row.name ?? row.producer.id
}

function DeletedOn({ row }: { row: Erasure }) {
  switch (row.state) {
    case 'held':
      return <span className="hero-chip hero-chip--attention">On hold</span>
    case 'erasing':
      return <span className="muted">Deleting…</span>
    case 'erased':
      return <span className="faint">Deleted {formatDay(row.erased_at)}</span>
    default:
      return <strong>{formatDay(row.erase_at)}</strong>
  }
}

function RetentionPeriod({ orgId }: { orgId: string }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const retention = useQuery({
    queryKey: ['retention', orgId],
    queryFn: () => client.get<Retention>(`/portal/orgs/${orgId}/retention`).then((r) => r.data),
  })
  const save = useMutation({
    mutationFn: (days: number) =>
      client.put<Retention>(`/portal/orgs/${orgId}/retention`, { removed_member_retention_days: days }).then((r) => r.data),
    onSuccess: (data) => {
      queryClient.setQueryData(['retention', orgId], data)
      setDraft(null)
      flash()
    },
    onError: (err) => setError(refusalOf(err, 'Not saved. Try again.')),
  })
  if (!retention.data) return null
  const cap = retention.data.max_removed_member_retention_days
  const value = draft ?? String(retention.data.removed_member_retention_days)
  const dirty = draft !== null && draft !== String(retention.data.removed_member_retention_days)

  const submit = () => {
    const days = Number(value)
    if (!Number.isInteger(days) || days < 0) return setError('Enter a whole number of days.')
    if (days > cap) return setError(`This server allows at most ${cap} days.`)
    setError(null)
    save.mutate(days)
  }

  return (
    <DetailSection
      title="Keep former members' workspaces"
      footer={
        <>
          <SavedTick shown={saved} />
          {dirty && (
            <Button variant="primary" size="sm" busy={save.isPending} onClick={submit}>
              Save
            </Button>
          )}
        </>
      }
    >
      <Field label="Days to keep a workspace after someone leaves" hint={`Your server allows up to ${cap} days.`} error={error}>
        <TextInput
          type="number"
          min={0}
          max={cap}
          inputMode="numeric"
          value={value}
          style={{ maxWidth: 140 }}
          onChange={(e) => {
            setDraft(e.target.value)
            setError(null)
          }}
        />
      </Field>
    </DetailSection>
  )
}

type Pending =
  | { kind: 'hold'; row: Erasure }
  | { kind: 'release'; row: Erasure }
  | { kind: 'delete'; row: Erasure }

export function ErasuresPage() {
  useDocumentTitle('Compliance')
  const queryClient = useQueryClient()
  const toast = useToast()
  const [params] = useSearchParams()
  const [pending, setPending] = useState<Pending | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const orgId = params.get('org') ?? me.data?.org_id ?? ''
  const list = useQuery({
    queryKey: ['erasures', orgId],
    queryFn: () => client.get<ErasureList>(`/portal/orgs/${orgId}/erasures`).then((r) => r.data),
    enabled: !!orgId,
    refetchInterval: (query) => ((query.state.data?.erasures ?? []).some((e) => e.state === 'erasing') ? POLL_MS : false),
  })
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['erasures', orgId] })
    queryClient.invalidateQueries({ queryKey: ['legal-holds', orgId] })
  }
  const holdPath = (row: Erasure) =>
    row.producer.kind === 'person'
      ? `/portal/orgs/${orgId}/legal-holds/${row.producer.id}`
      : `/portal/orgs/${orgId}/legal-holds/apps/${row.producer.id}`

  const discard = useMutation({
    mutationFn: (row: Erasure) => client.post(`/portal/orgs/${orgId}/members/${row.producer.id}/discard`, { incarnation: row.incarnation }),
    onSuccess: () => {
      refresh()
      setPending(null)
      toast({ title: 'Deleting now', body: 'Their workspace is being deleted in the background.' })
    },
  })
  const hold = useMutation({
    mutationFn: ({ row, why }: { row: Erasure; why: string }) => client.put(holdPath(row), { reason: why }),
    onSuccess: () => {
      refresh()
      setPending(null)
      toast({ title: 'On hold', body: 'Nothing is deleted while the hold stands.' })
    },
  })
  const release = useMutation({
    mutationFn: (row: Erasure) => client.delete(holdPath(row)),
    onSuccess: () => {
      refresh()
      setPending(null)
      toast({ title: 'Hold released' })
    },
  })

  if (list.isError) {
    return <PageEmpty title="Organisation admins only" hint={refusalOf(list.error, 'This page is not available to you.')} />
  }

  const rows = list.data?.erasures ?? []
  const menuFor = (row: Erasure): MenuEntry[] => {
    const items: MenuEntry[] = []
    if (row.producer.kind !== 'space' && row.state === 'held') {
      items.push({ label: 'Release hold', icon: 'lock', onSelect: () => setPending({ kind: 'release', row }) })
    }
    if (row.producer.kind !== 'space' && row.state === 'scheduled') {
      items.push({ label: 'Hold', icon: 'lock', onSelect: () => setPending({ kind: 'hold', row }) })
    }
    if (row.producer.kind === 'person' && row.state === 'scheduled') {
      items.push({ kind: 'divider' }, { label: 'Delete now', icon: 'trash', danger: true, onSelect: () => setPending({ kind: 'delete', row }) })
    }
    return items
  }

  const columns: Column<Erasure>[] = [
    {
      key: 'who',
      header: 'Who or what',
      render: (row) => (
        <>
          <span className="cell-truncate">{nameOf(row)}</span>
          <span className="cell-sub">{KINDS[row.producer.kind]}</span>
        </>
      ),
    },
    { key: 'left', header: 'Left on', width: '20%', render: (row) => formatDay(row.removed_at) },
    { key: 'deleted', header: 'Deleted on', width: '22%', render: (row) => <DeletedOn row={row} /> },
    {
      key: 'actions',
      header: <span className="ui-visually-hidden">Actions</span>,
      width: '48px',
      actions: true,
      render: (row) => (
        <Menu
          label={`Actions for ${nameOf(row)}`}
          items={menuFor(row)}
          trigger={(props) => <Button {...props} variant="icon" size="sm" label={`Actions for ${nameOf(row)}`} icon={<Icon name="more" />} />}
        />
      ),
    },
  ]

  return (
    <div className="form-stack">
      {orgId && <RetentionPeriod orgId={orgId} />}

      {rows.length === 0 ? (
        list.data && (
          <PageEmpty
            title="Nothing is scheduled for deletion"
            hint="When someone leaves or an app is discarded, it appears here with the date it will be deleted."
          />
        )
      ) : (
        <Table label="Scheduled for deletion" columns={columns} rows={rows} rowKey={(e) => `${e.producer.kind}:${e.producer.id}:${e.incarnation}`} />
      )}

      <details className="disclosure">
        <summary>What exactly is deleted?</summary>
        <p className="small muted" style={{ margin: 0 }}>
          Everything in their cloud workspace: files, memory and saved states, its storage and its keys. Their account and
          what they did in the audit trail stay. A hold keeps the workspace until it is released.
        </p>
      </details>

      {pending?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete ${nameOf(pending.row)}'s workspace now?`}
          consequence={
            <>
              <p>
                Instead of on {formatDay(pending.row.erase_at)}. Everything in their workspace (files, memory and saved
                states) is deleted in the background and cannot be recovered.
              </p>
              {pending.row.exports > 0 && (
                <p>
                  <strong>An export of this person's data is pending or ready; deleting now ends the chance to take another.</strong>
                </p>
              )}
            </>
          }
          confirmLabel="Delete now"
          danger
          busy={discard.isPending}
          error={discard.isError ? refusalOf(discard.error) : undefined}
          onCancel={() => setPending(null)}
          onConfirm={() => discard.mutate(pending.row)}
        />
      )}

      {pending?.kind === 'release' && (
        <ConfirmDialog
          title={`Release the hold on ${nameOf(pending.row)}?`}
          consequence="Their workspace goes back on the schedule and is deleted on its date, or at once if that date has passed."
          confirmLabel="Release hold"
          busy={release.isPending}
          error={release.isError ? refusalOf(release.error) : undefined}
          onCancel={() => setPending(null)}
          onConfirm={() => release.mutate(pending.row)}
        />
      )}

      {pending?.kind === 'hold' && (
        <Dialog
          title={`Hold ${nameOf(pending.row)}?`}
          onClose={() => setPending(null)}
          busy={hold.isPending}
          onSubmit={() => {
            const why = reason.trim()
            if (!why) return setReasonError('Say why, for the record.')
            hold.mutate({ row: pending.row, why })
          }}
          footer={
            <>
              <Button onClick={() => setPending(null)} disabled={hold.isPending}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" busy={hold.isPending}>
                Hold
              </Button>
            </>
          }
        >
          <p>Nothing of theirs is deleted while the hold stands. Use it for litigation or an investigation.</p>
          <Field label="Why" hint="Kept with the hold, e.g. a case number." error={reasonError}>
            <Textarea
              value={reason}
              maxLength={2000}
              onChange={(e) => {
                setReason(e.target.value)
                setReasonError(null)
              }}
            />
          </Field>
          {hold.isError && <Banner title="Not held">{refusalOf(hold.error)}</Banner>}
        </Dialog>
      )}
    </div>
  )
}
